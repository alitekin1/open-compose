import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Api, TelegramClient, helpers, utils } from "teleproto";
import { createMcp } from "../lib/mcp";
import { addConnection, issueKey, removeConnection, revokeKey } from "../lib/storage";

test("Telegram history pages preserve the cursor across API chunks and the MCP response limit", async t => {
  const chat = "@reading_group";
  const chatId = helpers.returnBigInt(42);
  const entity = new Api.InputPeerChat({ chatId });
  const peerId = new Api.PeerChat({ chatId });
  const replyToPeerId = new Api.PeerChat({ chatId: helpers.returnBigInt(72) });
  const date = 1_798_000_000;
  const message = (id: number, text: string, replyTo?: Api.MessageReplyHeader) =>
    new Api.Message({ id, date, message: text, peerId, fromId: peerId, replyTo });
  const older = Array.from({ length: 205 }, (_, i) => message((205 - i) * 2, "نمونهٔ ساختگی"));
  const long = Array.from({ length: 60 }, (_, i) => message(560 - i, "\n".repeat(4096)));
  const history = [
    message(600, "ممنون، یادداشت رو خوندم.", new Api.MessageReplyHeader({ replyToMsgId: 560 })),
    message(599, "ادامهٔ بحث", new Api.MessageReplyHeader({ replyToMsgId: 28, replyToPeerId })),
    ...long,
    ...older,
    message(1, "\u0000".repeat(21_000)),
  ];
  t.mock.method(TelegramClient.prototype, "connect", async () => true);
  t.mock.getter(TelegramClient.prototype, "connected", () => true);
  t.mock.method(TelegramClient.prototype, "destroy", async () => {});
  t.mock.method(TelegramClient.prototype, "getInputEntity", async (input: unknown) => {
    assert(input === chat || input === entity);
    return entity;
  });
  const invoke = t.mock.method(TelegramClient.prototype, "invoke", async (request: unknown) => {
    assert(request instanceof Api.messages.GetHistory);
    assert.equal(request.peer, entity);
    assert(request.limit <= 100);
    assert(Number.isInteger(request.offsetId));
    return new Api.messages.Messages({
      messages: history.filter(item => !request.offsetId || item.id < request.offsetId).slice(0, request.limit),
      chats: [], users: [], topics: [],
    });
  });

  const connectionId = randomUUID();
  await addConnection({ id: connectionId, label: "Telegram fixture", account: "fixture", providers: ["telegram"] },
    { session: "", apiId: 1, apiHash: "a".repeat(32) });
  t.after(() => removeConnection(connectionId));
  const { key } = await issueKey("Telegram fixture", ["telegram"], false, []);
  t.after(() => revokeKey(key.id));
  const agent = new Client({ name: "telegram-fixture", version: "1" });
  const server = await createMcp(key, "http://127.0.0.1:3000");
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await agent.connect(clientTransport);
  t.after(() => Promise.all([agent.close(), server.close()]));

  const catalog = (await agent.listTools()).tools;
  const readTool = catalog.find(tool => tool.name === "telegram_read_messages");
  assert(readTool?.annotations?.readOnlyHint);
  assert.deepEqual(readTool.inputSchema.required, ["chat"]);
  assert(!catalog.some(tool => tool.name === "telegram_send_message"));
  const call = (args: Record<string, unknown> = {}) =>
    agent.callTool({ name: "telegram_read_messages", arguments: { chat, connectionId, ...args } });
  async function read(args?: Record<string, unknown>) {
    const result = await call(args);
    assert.equal(result.isError, false);
    const [content] = result.content as { type: "text"; text: string }[];
    assert(content.text.length <= 120_000);
    const page = JSON.parse(content.text);
    assert(Array.isArray(page));
    return page;
  }

  const first = await read();
  assert.equal(first.length, 10);
  assert.deepEqual(first[0], {
    id: 600, text: history[0].message, sender: utils.getPeerId(peerId),
    date: new Date(date * 1000).toISOString(), replyToMessageId: 560,
  });
  assert.equal(first[1].replyToMessageId, 28);
  assert.equal(first[1].replyToChatId, utils.getPeerId(replyToPeerId));
  assert.equal(first[2].replyToMessageId, undefined);

  const shortened = await read({ limit: 200 });
  assert(shortened.length < 60);
  const resumed = await read({ limit: 2, before_message_id: shortened.at(-1).id });
  assert.deepEqual(resumed.map(item => item.id), history.slice(shortened.length, shortened.length + 2).map(item => item.id));
  assert.equal(resumed[0].text, long[0].message);

  invoke.mock.resetCalls();
  const full = await read({ limit: 200, before_message_id: 501 });
  assert.equal(invoke.mock.callCount(), 2);
  assert.deepEqual(full.map(item => item.id), older.slice(0, 200).map(item => item.id));
  const end = await read({ limit: 200, before_message_id: full.at(-1).id });
  assert.deepEqual(end.map(item => item.id), older.slice(200).map(item => item.id));
  const [oversized] = await read({ before_message_id: end.at(-1).id });
  assert.equal(oversized.id, 1);
  assert.equal(oversized.textTruncated, true);
  assert(oversized.text.length > 0);
  assert.deepEqual(await read({ before_message_id: oversized.id }), []);

  invoke.mock.resetCalls();
  for (const args of [{ limit: 201 }, { before_message_id: 0 }, { before_message_id: 2_147_483_648 }]) {
    assert.equal((await call(args)).isError, true);
  }
  assert.equal(invoke.mock.callCount(), 0);
});

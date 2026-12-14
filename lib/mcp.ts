import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema, ToolSchema, type CallToolResult, type Tool } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { providerIds, tools, type AgentKey, type BuiltInProvider } from "./catalog";
import { challengeFor, oauthScope } from "./oauth";
import { PublicError } from "./errors";
import { runGoogle } from "./google";
import { listMail, readMail, sendMail, type MailSettings } from "./mail";
import { getConnection, listConnections, record } from "./storage";
import { callCustomTool, publicTool, type CustomServerSecret } from "./upstream-mcp";
import { telegramChats, telegramMessages, telegramSend, type TelegramSession } from "./telegram";

type ToolName = (typeof tools)[number]["name"];
const account = { connectionId: z.uuid().optional().describe("Account ID from list_connections. Required when more than one eligible account is connected.") };
const limit = z.number().int().min(1).max(25).default(10);
const recipient = { to: z.email(), subject: z.string().min(1).max(300).regex(/^[^\r\n]+$/), text: z.string().min(1).max(30_000) };
const dates = { from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }) };
const chatRef = z.string().regex(/^(-?\d+|@[A-Za-z0-9_]{3,})$/).max(100).describe("Chat ID from telegram_list_chats or a public @username.");

const responseTextLimit = 120_000;

function reply(data: unknown, failed = false) {
  const body = JSON.stringify(data ?? null);
  const text = body.length <= responseTextLimit ? body : JSON.stringify({ truncated: true, preview: body.slice(0, 115_000) });
  return { content: [{ type: "text" as const, text }], isError: failed };
}

export async function createMcp(credential: AgentKey | null, origin: string) {
  const key: AgentKey = credential ?? {
    id: "", name: "", prefix: "", providers: [...providerIds], write: true, createdAt: "", lastUsed: null,
  };
  const server = new Server({ name: "open-compose", version: "0.1.0" }, { capabilities: { tools: {} } });
  const commands = new Map<string, {
    tool: Tool;
    run: (input: Record<string, unknown>, signal: AbortSignal) => Promise<CallToolResult> | CallToolResult;
  }>();
  const connections = credential ? await listConnections() : [];
  const customIds = new Set(key.customServerIds ?? []);
  commands.set("list_connections", {
    tool: {
      name: "list_connections", description: "List the accounts and account IDs this agent key can use.",
      inputSchema: { type: "object" }, annotations: { readOnlyHint: true },
    },
    run: () => reply(connections.flatMap(({ id, account, label, providers }) => {
      const allowed = providers.filter(provider => provider === "mcp" ? customIds.has(id) : key.providers.includes(provider));
      return allowed.length ? [{ id, account, label, providers: allowed }] : [];
    })),
  });

  function register<S extends z.ZodRawShape, Secret>(
    name: ToolName, schema: S, run: (input: z.output<z.ZodObject<S>>, credentials: {
      id: string; email: string; secret: Secret;
    }) => Promise<unknown>,
  ) {
    const meta = tools.find(tool => tool.name === name)!;
    if (!key.providers.includes(meta.provider) || (meta.write && !key.write)) return;
    const inputSchema = z.object({ ...schema, ...account });
    const jsonSchema = z.toJSONSchema(inputSchema, { target: "draft-7", io: "input" });
    commands.set(name, {
      tool: {
        name, description: meta.description,
        inputSchema: ToolSchema.shape.inputSchema.parse(jsonSchema),
        annotations: { readOnlyHint: !meta.write, destructiveHint: false, idempotentHint: !meta.write, openWorldHint: true },
      },
      run: async input => {
        const parsed = inputSchema.safeParse(input);
        if (!parsed.success) throw new PublicError("Invalid tool arguments. " + z.prettifyError(parsed.error));
        const args = parsed.data as z.output<z.ZodObject<S>> & { connectionId?: string };
        const selected = await selectConnection(meta.provider, args.connectionId);
        const accountData = await getConnection<Secret>(selected.id);
        if (!accountData) throw new PublicError("The selected account has been disconnected.");
        return reply(await run(args, { id: selected.id, email: selected.account, secret: accountData.secret }));
      },
    });
  }

  register("gmail_search", { query: z.string().min(1).max(500), limit }, (args, { id, email }) =>
    runGoogle(id, email, ["gmail", "messages", "search", "--max=" + args.limit, "--", args.query]));
  register("gmail_read", { messageId: z.string().regex(/^[a-z0-9_-]{1,128}$/i) }, (args, { id, email }) =>
    runGoogle(id, email, ["--wrap-untrusted", "gmail", "get", "--format=full", "--", args.messageId]));
  register("gmail_send", recipient, (args, { id, email }) =>
    runGoogle(id, email, ["gmail", "send", "--to=" + args.to, "--subject=" + args.subject, "--body-file=-"], args.text));
  const gmailLabels = z.array(z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)).max(100).default([]);
  register("gmail_list_labels", {}, (_args, { id, email }) =>
    runGoogle(id, email, ["gmail", "labels", "list"]));
  register("gmail_create_label", { name: z.string().trim().min(1).max(225) }, (args, { id, email }) =>
    runGoogle(id, email, ["gmail", "labels", "create", "--", args.name]));
  register("gmail_modify_labels", {
    messageId: z.string().regex(/^[a-z0-9_-]{1,128}$/i),
    addLabelIds: gmailLabels.describe("Label IDs to add. Use gmail_list_labels to find IDs."),
    removeLabelIds: gmailLabels.describe("Label IDs to remove. Use gmail_list_labels to find IDs."),
  }, (args, { id, email }) => {
    if (!args.addLabelIds.length && !args.removeLabelIds.length) throw new PublicError("Choose at least one label to add or remove.");
    return runGoogle(id, email, ["gmail", "batch", "modify",
      ...(args.addLabelIds.length ? ["--add=" + args.addLabelIds.join(",")] : []),
      ...(args.removeLabelIds.length ? ["--remove=" + args.removeLabelIds.join(",")] : []),
      "--", args.messageId]);
  });
  register("calendar_list_events", { ...dates, limit }, (args, { id, email }) =>
    runGoogle(id, email, ["calendar", "events", "primary", "--from=" + args.from, "--to=" + args.to, "--max=" + args.limit]));
  register("calendar_create_event", { ...dates, summary: z.string().min(1).max(300), description: z.string().max(4000).optional() }, (args, { id, email }) => {
    if (Date.parse(args.from) >= Date.parse(args.to)) throw new PublicError("Event end must be after its start.");
    return runGoogle(id, email, ["calendar", "create", "primary", "--from=" + args.from, "--to=" + args.to,
      "--summary=" + args.summary, "--description=" + (args.description ?? "")]);
  });
  register("drive_list_files", { limit, query: z.string().max(500).optional() }, (args, { id, email }) =>
    runGoogle(id, email, ["drive", "ls", "--max=" + args.limit, ...(args.query ? ["--query=" + args.query] : [])]));
  const resourceId = z.string().regex(/^[A-Za-z0-9_-]{1,256}$/);
  const title = z.string().min(1).max(300);
  const a1Range = z.string().min(1).max(240);
  const spaceName = z.string().regex(/^spaces\/[\w-]{1,200}$/).describe("Use a spaces/… resource name from chat_list_spaces.");
  const dayRange = { from: z.iso.date(), to: z.iso.date(), limit };
  const page = z.string().min(1).max(1024).optional();

  register("docs_read", { documentId: resourceId }, (args, { id, email }) =>
    runGoogle(id, email, ["--wrap-untrusted", "docs", "cat", "--max-bytes=100000", "--", args.documentId]));
  register("docs_create", { title }, (args, { id, email }) =>
    runGoogle(id, email, ["docs", "create", "--", args.title]));
  register("sheets_read", { spreadsheetId: resourceId, range: a1Range }, (args, { id, email }) =>
    runGoogle(id, email, ["--wrap-untrusted", "sheets", "get", "--", args.spreadsheetId, args.range]));
  register("sheets_update", {
    spreadsheetId: resourceId, range: a1Range,
    values: z.array(z.array(z.union([z.string().max(8000), z.number(), z.boolean()])).min(1).max(50)).min(1).max(100)
      .refine(rows => rows.every(row => row.length === rows[0].length), "Each row must contain the same number of columns."),
  }, (args, { id, email }) => runGoogle(id, email, ["sheets", "update", "--input=RAW", "--values-json=@-", "--", args.spreadsheetId, args.range],
    JSON.stringify(args.values)));
  register("slides_list", { presentationId: resourceId }, (args, { id, email }) =>
    runGoogle(id, email, ["--wrap-untrusted", "slides", "list-slides", "--", args.presentationId]));
  register("forms_get", { formId: resourceId }, (args, { id, email }) =>
    runGoogle(id, email, ["--wrap-untrusted", "forms", "get", "--", args.formId]));
  register("forms_list_responses", { formId: resourceId, limit, page }, (args, { id, email }) =>
    runGoogle(id, email, ["--wrap-untrusted", "forms", "responses", "list", ...pageFlags(args), "--", args.formId]));
  register("contacts_list", { limit, page }, (args, { id, email }) =>
    runGoogle(id, email, ["--wrap-untrusted", "contacts", "list", ...pageFlags(args)]));
  register("tasks_list_tasklists", { limit, page }, (args, { id, email }) =>
    runGoogle(id, email, ["--wrap-untrusted", "tasks", "lists", "list", ...pageFlags(args)]));
  register("tasks_list", { tasklistId: resourceId, limit, page }, (args, { id, email }) =>
    runGoogle(id, email, ["--wrap-untrusted", "tasks", "list", ...pageFlags(args), "--", args.tasklistId]));
  register("tasks_create", { tasklistId: resourceId, title, notes: z.string().max(4000).optional(), due: z.iso.date().optional() }, (args, { id, email }) =>
    runGoogle(id, email, ["tasks", "add", "--title=" + args.title, ...(args.notes ? ["--notes=" + args.notes] : []),
      ...(args.due ? ["--due=" + args.due] : []), "--", args.tasklistId]));
  register("chat_list_spaces", { limit, page }, (args, { id, email }) =>
    runGoogle(id, email, ["--wrap-untrusted", "chat", "spaces", "list", ...pageFlags(args)]));
  register("chat_read_messages", { space: spaceName, limit, page }, (args, { id, email }) =>
    runGoogle(id, email, ["--wrap-untrusted", "chat", "messages", "list", ...pageFlags(args), "--", args.space]));
  register("chat_send_message", { space: spaceName, text: z.string().min(1).max(16000) }, (args, { id, email }) =>
    runGoogle(id, email, ["chat", "messages", "send", "--text=" + args.text, "--", args.space]));
  register("meet_get_space", { meetingCode: z.string().regex(/^[a-z]{3}-[a-z]{4}-[a-z]{3}$/i) }, (args, { id, email }) =>
    runGoogle(id, email, ["meet", "get", "--", args.meetingCode]));
  register("meet_create_space", {}, (_args, { id, email }) =>
    runGoogle(id, email, ["meet", "create"]));
  register("classroom_list_courses", { limit, page }, (args, { id, email }) =>
    runGoogle(id, email, ["--wrap-untrusted", "classroom", "courses", "list", ...pageFlags(args)]));
  register("sites_list", { limit, page, query: z.string().max(500).optional() }, (args, { id, email }) =>
    runGoogle(id, email, ["--wrap-untrusted", "sites", "list", ...pageFlags(args), ...(args.query ? ["--query=" + args.query] : [])]));
  register("youtube_search", { query: z.string().min(1).max(500), limit, page }, (args, { id, email }) =>
    runGoogle(id, email, ["--wrap-untrusted", "youtube", "search", "list", "--type=video", ...pageFlags(args), "--", args.query]));
  register("photos_list_media", { limit, page }, (args, { id, email }) =>
    runGoogle(id, email, ["--wrap-untrusted", "photos", "list", ...pageFlags(args)]));
  register("analytics_list_accounts", { limit, page }, (args, { id, email }) =>
    runGoogle(id, email, ["analytics", "accounts", ...pageFlags(args)]));
  register("analytics_daily_active_users", { property: z.string().regex(/^(?:properties\/)?[0-9]{1,24}$/), ...dayRange }, (args, { id, email }) =>
    runGoogle(id, email, ["analytics", "report", "--metrics=activeUsers", "--dimensions=date", ...dateFlags(args), "--", args.property]));
  register("searchconsole_list_properties", {}, (_args, { id, email }) =>
    runGoogle(id, email, ["searchconsole", "sites", "list"]));
  register("searchconsole_query", { property: z.string().regex(/^(?:sc-domain:[a-z0-9.-]+|https?:\/\/[^\s]+)$/i).max(500), ...dayRange }, (args, { id, email }) =>
    runGoogle(id, email, ["--wrap-untrusted", "searchconsole", "query", "--dimensions=QUERY", ...dateFlags(args), "--", args.property]));
  register("appscript_get_project", { scriptId: resourceId }, (args, { id, email }) =>
    runGoogle(id, email, ["--wrap-untrusted", "appscript", "get", "--", args.scriptId]));
  register("adsense_list_accounts", { limit, page }, (args, { id, email }) =>
    runGoogle(id, email, ["adsense", "accounts", "list", ...pageFlags(args)]));
  register("mail_list_messages", { limit }, (args, { secret }: { secret: MailSettings }) => listMail(secret, args.limit));
  register("mail_read_message", { uid: z.number().int().min(1).max(4_294_967_295) }, (args, { secret }: { secret: MailSettings }) =>
    readMail(secret, args.uid));
  register("mail_send", recipient, (args, { secret }: { secret: MailSettings }) =>
    sendMail(secret, args.to, args.subject, args.text));
  register("telegram_list_chats", { limit }, (args, { secret }: { secret: TelegramSession }) => telegramChats(secret, args.limit));
  register("telegram_read_messages", {
    chat: chatRef,
    limit: z.number().int().min(1).max(200).default(10)
      .describe("Maximum messages per page. Long messages can make the page shorter."),
    before_message_id: z.int32().positive().optional()
      .describe("Exclusive cursor. Use the last returned message ID with the same chat and account to read older messages."),
  }, (args, { secret }: { secret: TelegramSession }) => telegramMessages(secret, args.chat, {
    limit: args.limit, beforeMessageId: args.before_message_id, maxResponseChars: responseTextLimit,
  }));
  register("telegram_send_message", { chat: chatRef, text: z.string().min(1).max(4096) }, (args, { secret }: { secret: TelegramSession }) =>
    telegramSend(secret, args.chat, args.text));

  for (const connection of connections) {
    if (!customIds.has(connection.id) || !connection.providers.includes("mcp")) continue;
    const stored = await getConnection<CustomServerSecret>(connection.id);
    if (!stored) continue;
    for (const tool of stored.secret.tools) {
      if (!key.write && tool.annotations?.readOnlyHint !== true) continue;
      const name = publicTool(connection, tool);
      commands.set(name, {
        tool: {
          name, title: tool.title,
          description: `[${connection.label}] ${tool.description ?? tool.name}`,
          inputSchema: tool.inputSchema, outputSchema: tool.outputSchema, annotations: tool.annotations,
        },
        run: (input, signal) => callCustomTool(stored.secret.settings, tool.name, input, signal),
      });
    }
  }

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: Array.from(commands.values(), ({ tool }) => ({
      ...tool,
      securitySchemes: [{ type: "oauth2", scopes: [oauthScope] }],
      _meta: { securitySchemes: [{ type: "oauth2", scopes: [oauthScope] }] },
    })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) => {
    if (!credential) return {
      ...reply({ error: "Connect ChatGPT to authorize this tool." }, true),
      _meta: { "mcp/www_authenticate": [challengeFor(origin)] },
    };
    const command = commands.get(params.name);
    if (!command) return reply({ error: "This tool is unavailable for the current agent key." }, true);
    try {
      const result = await command.run(params.arguments ?? {}, signal);
      if (params.name !== "list_connections") await record(params.name, key.name, result.isError ? "error" : "success");
      return result;
    } catch (error) {
      await record(params.name, key.name, "error");
      return reply({ error: error instanceof PublicError ? error.message : "The provider could not complete this request. Check the connection and try again." }, true);
    }
  });
  return server;
}

function pageFlags({ limit, page }: { limit: number; page?: string }) {
  return ["--max=" + limit, ...(page ? ["--page=" + page] : [])];
}

function dateFlags({ from, to, limit }: { from: string; to: string; limit: number }) {
  if (from > to) throw new PublicError("The end date must be on or after the start date.");
  return ["--from=" + from, "--to=" + to, "--max=" + limit];
}

async function selectConnection(provider: BuiltInProvider, id?: string) {
  const available = (await listConnections()).filter(connection => connection.providers.includes(provider));
  if (id) {
    const selected = available.find(item => item.id === id);
    if (selected) return selected;
    throw new PublicError("This connectionId is not available for the requested tool.");
  }
  if (!available.length) throw new PublicError("Connect this service in the Open Compose dashboard.");
  if (available.length > 1) throw new PublicError("Multiple accounts are connected. Use list_connections and specify a connectionId.");
  return available[0];
}

import { createHash, randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Connection, CustomToolSummary } from "./catalog";
import { PublicError } from "./errors";
import { addConnection, getConnection, updateMcpConnection } from "./storage";

const endpoint = z.url({ protocol: /^https?$/ }).max(2048);
const base = z.object({ name: z.string().trim().min(1).max(80), url: endpoint });
const token = z.string().trim().min(1).max(8192).regex(/^[\x21-\x7e]+$/, "Paste a single-line token or API key.");
export const customServerSchema = z.discriminatedUnion("auth", [
  base.extend({ auth: z.literal("none") }),
  base.extend({ auth: z.literal("bearer"), token }),
  base.extend({
    auth: z.literal("api-key"), token,
    header: z.string().trim().max(80).regex(/^[a-zA-Z][a-zA-Z0-9-]*$/).refine(
      name => !/^(?:authorization|host|cookie|connection|content-.+|transfer-encoding|accept|origin|mcp-.+|proxy-.+|sec-.+|set-cookie)$/i.test(name),
      "Choose the API key header supplied by the MCP server, such as X-API-Key.",
    ),
  }),
]);

type Settings = z.infer<typeof customServerSchema>;
export type CustomServerSecret = { settings: Settings; tools: Tool[] };

function safeEndpoint(raw: string, workspace?: URL) {
  const url = new URL(raw);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash) {
    throw new PublicError("Enter a Streamable HTTP endpoint without embedded login credentials or a fragment.");
  }
  if (workspace) {
    const loopback = ["localhost", "127.0.0.1", "[::1]"];
    const sameLocalPort = loopback.includes(url.hostname) && loopback.includes(workspace.hostname) &&
      url.protocol === workspace.protocol && url.port === workspace.port;
    if (url.origin === workspace.origin || sameLocalPort) throw new PublicError("Enter a different server’s MCP endpoint.");
  }
  return url;
}

function requestHeaders(settings: Settings): Record<string, string> {
  if (settings.auth === "bearer") return { Authorization: "Bearer " + settings.token };
  if (settings.auth === "api-key") return { [settings.header]: settings.token };
  return {};
}

async function withUpstream<T>(
  settings: Settings,
  timeout: number,
  run: (client: Client, signal: AbortSignal) => Promise<T>,
  incomingSignal?: AbortSignal,
) {
  const timer = AbortSignal.timeout(timeout);
  const signal = incomingSignal ? AbortSignal.any([timer, incomingSignal]) : timer;
  const url = safeEndpoint(settings.url);
  const client = new Client({ name: "open-compose", version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { headers: requestHeaders(settings), redirect: "error" },
    fetch: async (target, options) => {
      const requestUrl = new URL(target instanceof Request ? target.url : target);
      if (requestUrl.href !== url.href) throw new PublicError("The upstream server tried to change its MCP endpoint.");
      return fetch(target, { ...options, redirect: "error",
        signal: options?.signal ? AbortSignal.any([options.signal, signal]) : signal });
    },
  });
  try {
    await client.connect(transport, { signal });
    return await run(client, signal);
  } catch (error) {
    if (signal.aborted) throw new PublicError("The upstream MCP request timed out or was cancelled.", 504);
    const status = (error as { code?: number } | null)?.code;
    if (status === 401 || status === 403) throw new PublicError("The MCP server rejected authentication. Check its access token or API key.", 400);
    if (error instanceof PublicError) throw error;
    if (status === 404) throw new PublicError("The MCP endpoint was not found. Check the URL and include its MCP path.", 400);
    throw new PublicError("Could not reach a Streamable HTTP MCP server at this URL. Check its address and authentication.", 502);
  } finally {
    if (transport.sessionId && !signal.aborted) await transport.terminateSession().catch(() => {});
    await client.close().catch(() => {});
  }
}

function discoverTools(settings: Settings) {
  return withUpstream(settings, 15_000, async (client, signal) => {
    const tools: Tool[] = [];
    const names = new Set<string>();
    const cursors = new Set<string>();
    let cursor: string | undefined;
    do {
      const result = await client.listTools({ cursor }, { signal });
      for (const tool of result.tools) {
        if (names.has(tool.name)) throw new PublicError("The upstream server returned duplicate tool names.");
        names.add(tool.name);
        tools.push(tool);
      }
      cursor = result.nextCursor;
      if (tools.length > 250 || cursors.size >= 24 || (cursor && cursors.has(cursor))) {
        throw new PublicError("This MCP server returned too many tools or invalid pagination.");
      }
      if (cursor) cursors.add(cursor);
    } while (cursor);
    if (!tools.length) throw new PublicError("The MCP server connected successfully and currently lists zero tools.");
    return tools;
  });
}

export function publicTool(connection: Pick<Connection, "id">, tool: Tool) {
  const safeName = tool.name.replace(/[^\w-]/g, "_").slice(0, 32) || "tool";
  const nameHash = createHash("sha256").update(tool.name).digest("hex").slice(0, 10);
  return `mcp_${connection.id.replaceAll("-", "").slice(0, 12)}_${safeName}_${nameHash}`;
}

function describe(connection: Pick<Connection, "id">, tools: Tool[]): CustomToolSummary[] {
  return tools.map(tool => ({
    name: publicTool(connection, tool),
    description: tool.description?.slice(0, 1600) || tool.name,
    write: tool.annotations?.readOnlyHint !== true,
  }));
}

export async function connectCustomServer(settings: Settings, workspace: URL) {
  const url = safeEndpoint(settings.url, workspace);
  const tools = await discoverTools(settings);
  const connection = { id: randomUUID(), label: settings.name, account: url.origin, providers: ["mcp"] as const };
  await addConnection({ ...connection, providers: [...connection.providers], mcpTools: describe(connection, tools) },
    { settings, tools } satisfies CustomServerSecret);
}

export async function refreshCustomServer(id: string) {
  const stored = await getConnection<CustomServerSecret>(id);
  if (!stored?.connection.providers.includes("mcp")) throw new PublicError("This MCP server is no longer connected.", 404);
  const tools = await discoverTools(stored.secret.settings);
  const changed = await updateMcpConnection({ ...stored.connection, mcpTools: describe(stored.connection, tools) }, { ...stored.secret, tools });
  if (!changed) throw new PublicError("This MCP server was disconnected during discovery.", 404);
}

export function callCustomTool(settings: Settings, name: string, args: Record<string, unknown>, signal: AbortSignal) {
  return withUpstream(settings, 45_000, async (client, deadline) => {
    const result = await client.callTool({ name, arguments: args }, undefined, { signal: deadline });
    return result as CallToolResult;
  }, signal);
}

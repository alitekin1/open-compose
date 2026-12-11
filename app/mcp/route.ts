import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { PublicError } from "@/lib/errors";
import { json, readJson, verifyHost } from "@/lib/http";
import { challengeFor, oauthAgent } from "@/lib/oauth";
import { createMcp } from "@/lib/mcp";
import { authorizeKey } from "@/lib/storage";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const origin = verifyHost(request).url.origin;
    const header = request.headers.get("authorization");
    const apiKey = request.headers.get("x-api-key");
    const bearer = header?.trim().match(/^Bearer[ \t]+(?:Bearer[ \t]+)?(oc_[\w-]{43})$/i)?.[1];
    const token = header === null ? apiKey?.trim().match(/^oc_[\w-]{43}$/)?.[0] : bearer;
    const oauthToken = header?.trim().match(/^Bearer[ \t]+(oca_[\w.-]+)$/i)?.[1];
    const key = token ? await authorizeKey(token) : oauthToken ? await oauthAgent(oauthToken, origin) : null;
    if (!key && (header !== null || apiKey !== null)) {
      const error = token ? "This Open Compose agent key is unknown or has been revoked. Create a fresh key in MCP access."
        : header || apiKey ? "Paste the Open Compose agent key starting with oc_. In Nod, paste the key by itself as an Access token."
          : "This endpoint requires an Open Compose agent key. In Nod, select Access token and paste a key from MCP access.";
      return Response.json({ error }, {
        status: 401, headers: { "WWW-Authenticate": challengeFor(origin, true), "Cache-Control": "no-store" },
      });
    }
    const parsedBody = await readJson(request);
    const server = await createMcp(key, origin);
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
    await server.connect(transport);
    try {
      const response = await transport.handleRequest(request, { parsedBody });
      response.headers.set("Cache-Control", "no-store");
      return response;
    } finally {
      await server.close();
    }
  } catch (error) {
    const status = error instanceof PublicError ? error.status : 500;
    return json({ jsonrpc: "2.0", error: { code: -32600, message: error instanceof PublicError ? error.message : "Server error." }, id: null }, status);
  }
}

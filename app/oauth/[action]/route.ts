import { PublicError } from "@/lib/errors";
import { deployment, json, readJson, verifyHost } from "@/lib/http";
import { exchangeCode, issueCode, knownClient, mintTokens, parseAuthorization, refreshGrant, registerOauthClient, verifyClientDocument, type Authorization } from "@/lib/oauth";
import { authorizeKey } from "@/lib/storage";

export const runtime = "nodejs";

const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function consent(authorization: Authorization, error = "") {
  const fields = {
    client_id: authorization.client, redirect_uri: authorization.redirect, resource: authorization.resource,
    state: authorization.state, code_challenge: authorization.challenge, response_type: "code", code_challenge_method: "S256",
  };
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Connect ChatGPT to Open Compose</title>
  <style>body{background:#f6f7f9;color:#171923;font:16px system-ui;margin:0;padding:24px}main{max-width:440px;margin:9vh auto;padding:24px;border:1px solid #d5d9e2;border-radius:12px;background:white}h1{font-size:23px;margin-top:0}label{display:block;font-weight:600}input{box-sizing:border-box;width:100%;margin:8px 0 16px;padding:10px;font:inherit;border:1px solid #9fa6b4;border-radius:6px}button{padding:9px 14px;font:inherit;cursor:pointer}a{color:#284b8c}[role=alert]{color:#a32121}</style>
  <main><h1>Connect ChatGPT to Open Compose</h1><p>ChatGPT will be able to use the tools allowed by the key you choose, including write tools if enabled. Revoking the key also disconnects ChatGPT.</p><p>Create a dedicated key in <a href="/mcp-access" target="_blank" rel="noopener noreferrer">MCP access</a>, then paste it below.</p>
  ${error ? `<p role="alert">${escape(error)}</p>` : ""}
  <form method="post" action="/oauth/authorize">${Object.entries(fields).map(([name,value]) => `<input type="hidden" name="${name}" value="${escape(value)}">`).join("")}
  <label for="key">Open Compose agent key</label><input id="key" name="key" type="password" maxlength="46" autocomplete="off" required>
  <button name="decision" value="allow">Authorize ChatGPT</button> <button name="decision" value="deny" formnovalidate>Cancel</button></form></main></html>`, {
    status: error ? 400 : 200,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
      "Referrer-Policy": "same-origin",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'" },
  });
}

function callback(auth: Authorization, origin: string, data: Record<string, string>) {
  const url = new URL(auth.redirect);
  for (const [name, value] of Object.entries({ ...data, ...(auth.state ? { state: auth.state } : {}), iss: origin })) {
    url.searchParams.set(name, value);
  }
  return new Response(null, { status: 303, headers: { Location: url.href, "Cache-Control": "no-store" } });
}

async function form(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > 16_384) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
}

type Context = { params: Promise<{ action: string }> };

function oauthError(error: unknown) {
  if (error instanceof PublicError) return json({ error: "invalid_request", error_description: error.message }, error.status);
  console.error("Open Compose OAuth request failed", error instanceof Error ? error.name : "UnknownError");
  return json({ error: "server_error" }, 500);
}

export async function GET(request: Request, context: Context) {
  try { return await authorizationPage(request, context); }
  catch (error) { return oauthError(error); }
}

export async function POST(request: Request, context: Context) {
  try { return await submitOauth(request, context); }
  catch (error) { return oauthError(error); }
}

async function authorizationPage(request: Request, { params }: Context) {
  const { url } = verifyHost(request);
  if ((await params).action !== "authorize") return json({ error: "Not found" }, 404);
  const auth = parseAuthorization(new URL(request.url).searchParams, url.origin);
  return auth && await verifyClientDocument(auth.client) ? consent(auth) : json({ error: "invalid_request" }, 400);
}

function verifyConsentOrigin(request: Request) {
  const config = deployment();
  if (request.headers.get("host") !== config.url.host) throw new PublicError("Invalid OAuth host.", 403);
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  // Browser form navigations can send an opaque Origin when referrer policy suppresses it.
  const sameOrigin = origin === config.url.origin ||
    ((origin === null || origin === "null") && site === "same-origin");
  if (!sameOrigin || site === "cross-site" || site === "same-site") {
    throw new PublicError("Open the authorization page directly and try again.", 403);
  }
  return config;
}

async function submitOauth(request: Request, { params }: Context) {
  const { action } = await params;
  const { url } = action === "authorize" ? verifyConsentOrigin(request) : verifyHost(request);
  const origin = url.origin;
  if (action === "register") {
    const input = await readJson(request, 16384) as { redirect_uris?: unknown; token_endpoint_auth_method?: unknown } | null;
    const clientId = registerOauthClient(origin, input?.redirect_uris);
    if (!clientId) return json({ error: "invalid_redirect_uri" }, 400);
    if (input?.token_endpoint_auth_method && input.token_endpoint_auth_method !== "none") return json({ error: "invalid_client_metadata" }, 400);
    return json({ client_id: clientId, redirect_uris: input?.redirect_uris, token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }, 201);
  }
  if (action !== "authorize" && action !== "token") return json({ error: "Not found" }, 404);
  const fields = await form(request);
  if (!fields) return json({ error: "invalid_request" }, 400);
  if (action === "authorize") {
    const auth = parseAuthorization(fields, origin);
    if (!auth || !await verifyClientDocument(auth.client)) return json({ error: "invalid_request" }, 400);
    if (fields.get("decision") !== "allow") return callback(auth, origin, { error: "access_denied" });
    const key = fields.get("key")?.trim() ?? "";
    if (!/^oc_[\w-]{43}$/.test(key) || !await authorizeKey(key)) return consent(auth, "This agent key is invalid or revoked.");
    return callback(auth, origin, { code: await issueCode(auth, key) });
  }
  if (!knownClient(origin, fields.get("client_id") ?? "")) return json({ error: "invalid_client" }, 400);
  const type = fields.get("grant_type");
  if (type !== "authorization_code" && type !== "refresh_token") return json({ error: "unsupported_grant_type" }, 400);
  const grant = type === "authorization_code" ? await exchangeCode(fields, origin) : refreshGrant(fields, origin);
  const tokens = grant && await mintTokens(grant);
  return tokens ? json(tokens) : json({ error: "invalid_grant" }, 400);
}

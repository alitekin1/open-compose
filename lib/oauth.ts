import { createHash, randomBytes } from "node:crypto";
import { equal } from "./http";
import { authorizeKeyDigest, readFlow, saveFlow, sign, takeFlow } from "./storage";

export const oauthScope = "mcp:tools";
const chatgptClient = "https://chatgpt.com/oauth/client.json";
const chatgptCallback = "https://chatgpt.com/connector_platform_oauth_redirect";
const digest = (value: string) => createHash("sha256").update(value).digest("base64url");
const random = () => randomBytes(32).toString("base64url");
export const resourceFor = (origin: string) => origin + "/mcp";

export function challengeFor(origin: string, invalid = false) {
  return `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="${oauthScope}"` +
    (invalid ? ', error="invalid_token"' : "");
}

function seal(kind: string, value: object) {
  const payload = Buffer.from(JSON.stringify(value)).toString("base64url");
  return payload + "." + sign("oauth:" + kind + ":" + payload);
}

function unseal<T>(kind: string, token: string): T | null {
  if (token.length > 4096) return null;
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra !== undefined || !equal(signature, sign("oauth:" + kind + ":" + payload))) return null;
  try { return JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as T; }
  catch { return null; }
}

export function registerOauthClient(origin: string, redirectUris: unknown) {
  if (!Array.isArray(redirectUris) || redirectUris.length !== 1 || redirectUris[0] !== chatgptCallback) return null;
  return seal("client", { origin, nonce: random() });
}

export function knownClient(origin: string, client: string) {
  return client === chatgptClient || unseal<{ origin: string }>("client", client)?.origin === origin;
}

export type Authorization = { client: string; redirect: string; challenge: string; resource: string; state: string };

export function parseAuthorization(params: URLSearchParams, origin: string): Authorization | null {
  const client = params.get("client_id") ?? "";
  const redirect = params.get("redirect_uri") ?? "";
  const challenge = params.get("code_challenge") ?? "";
  const state = params.get("state") ?? "";
  const resource = params.get("resource") ?? resourceFor(origin);
  const scope = params.get("scope") || oauthScope;
  if (!knownClient(origin, client) || redirect !== chatgptCallback || resource !== resourceFor(origin) ||
      scope !== oauthScope || params.get("response_type") !== "code" || params.get("code_challenge_method") !== "S256" ||
      !/^[\w-]{43}$/.test(challenge) || state.length > 2048) return null;
  return { client, redirect, challenge, resource, state };
}

export async function verifyClientDocument(client: string) {
  if (client !== chatgptClient) return true;
  try {
    const response = await fetch(chatgptClient, { redirect: "error", signal: AbortSignal.timeout(5000), next: { revalidate: 3600 } });
    if (!response.ok) return false;
    const metadata = await response.json();
    return metadata.client_id === chatgptClient && metadata.redirect_uris?.includes(chatgptCallback) &&
      (metadata.token_endpoint_auth_method === "none" || metadata.token_endpoint_auth_methods_supported?.includes("none"));
  } catch { return false; }
}

export async function issueCode(authorization: Authorization, key: string) {
  const code = random();
  await saveFlow("mcp-oauth:" + digest(code), { ...authorization, keyDigest: createHash("sha256").update(key).digest("hex") });
  return code;
}

type Grant = { client: string; resource: string; keyDigest: string };
export async function exchangeCode(params: URLSearchParams, origin: string): Promise<Grant | null> {
  const verifier = params.get("code_verifier") ?? "";
  const code = params.get("code") ?? "";
  if (!/^[\w.~\-]{43,128}$/.test(verifier) || !/^[\w-]{43}$/.test(code)) return null;
  const id = "mcp-oauth:" + digest(code);
  const stored = await readFlow<Authorization & Grant>(id);
  if (!stored || stored.client !== params.get("client_id") || stored.redirect !== params.get("redirect_uri") ||
      stored.resource !== (params.get("resource") ?? resourceFor(origin)) || stored.resource !== resourceFor(origin) ||
      !equal(digest(verifier), stored.challenge)) return null;
  return await takeFlow<Grant>(id);
}

export async function mintTokens(grant: Grant) {
  if (!await authorizeKeyDigest(grant.keyDigest)) return null;
  const claims = { client: grant.client, resource: grant.resource, keyDigest: grant.keyDigest };
  const now = Math.floor(Date.now() / 1000);
  return {
    access_token: "oca_" + seal("access", { ...claims, exp: now + 3600 }),
    refresh_token: "ocr_" + seal("refresh", { ...claims, exp: now + 30 * 86400 }),
    token_type: "Bearer", expires_in: 3600, scope: oauthScope,
  };
}

function tokenGrant(token: string, type: "access" | "refresh", origin: string) {
  const prefix = type === "access" ? "oca_" : "ocr_";
  const claims = token.startsWith(prefix) ? unseal<Grant & { exp: number }>(type, token.slice(prefix.length)) : null;
  if (!claims || claims.exp <= Date.now() / 1000 || claims.resource !== resourceFor(origin)) return null;
  return claims;
}

export function refreshGrant(params: URLSearchParams, origin: string) {
  const claims = tokenGrant(params.get("refresh_token") ?? "", "refresh", origin);
  return claims && claims.client === params.get("client_id") &&
    (params.get("resource") ?? claims.resource) === claims.resource ? claims : null;
}

export async function oauthAgent(token: string, origin: string) {
  const claims = tokenGrant(token, "access", origin);
  return claims ? authorizeKeyDigest(claims.keyDigest) : null;
}

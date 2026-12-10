import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { PublicError } from "./errors";
import { sign } from "./storage";

const cookieName = "open_compose_session";
const sessionDuration = 8 * 60 * 60;
const hash = (value: string) => createHash("sha256").update(value).digest();
export const equal = (left: string, right: string) => timingSafeEqual(hash(left), hash(right));

export function deployment() {
  const hosted = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const url = new URL(process.env.OPEN_COMPOSE_URL || (hosted ? "https://" + hosted : "http://127.0.0.1:3000"));
  if (process.env.VERCEL && (!process.env.OPEN_COMPOSE_CONVEX_URL || !process.env.OPEN_COMPOSE_KEY)) {
    throw new PublicError("Configure Convex and the workspace encryption key.", 503);
  }
  if (url.pathname !== "/" || url.username || url.password || url.search || url.hash) {
    throw new PublicError("OPEN_COMPOSE_URL must be an origin.", 503);
  }
  const password = process.env.OPEN_COMPOSE_ADMIN_PASSWORD;
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (!local && (url.protocol !== "https:" || !password || password.length < 16)) {
    throw new PublicError("Remote access requires an HTTPS URL and an admin password of at least 16 characters.", 503);
  }
  return { url, password, local };
}

export function verifyHost(request: Request, mutating = false) {
  const config = deployment();
  if (request.headers.get("host") !== config.url.host) throw new PublicError("Open the workspace at " + config.url.origin + ".", 403);
  const origin = request.headers.get("origin");
  if ((origin || mutating) && origin !== config.url.origin) throw new PublicError("This origin is not allowed.", 403);
  return config;
}

export function isAdmin(request: Request, password?: string) {
  if (!password) return true;
  const match = request.headers.get("cookie")?.match(new RegExp("(?:^|;\\s*)" + cookieName + "=([^;]+)"));
  const [expires, signature] = match?.[1]?.split(".") ?? [];
  return Number(expires) > Date.now() && Boolean(signature && equal(signature, sign("admin:" + expires + ":" + password)));
}

export function sessionResponse(config: ReturnType<typeof deployment>, logout = false) {
  const expires = Date.now() + sessionDuration * 1000;
  const response = json({ ok: true });
  response.cookies.set(cookieName, logout ? "" : expires + "." + sign("admin:" + expires + ":" + config.password), {
    path: "/", httpOnly: true, secure: config.url.protocol === "https:", sameSite: "lax", maxAge: logout ? 0 : sessionDuration,
  });
  return response;
}

export const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function readJson(request: Request, maxBytes = 128 * 1024): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new PublicError("A JSON request body is required.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new PublicError("Request body is too large.", 413);
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new PublicError("Invalid JSON request.");
  }
}

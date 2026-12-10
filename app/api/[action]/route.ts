import { randomUUID } from "node:crypto";
import { z } from "zod";
import { googleIds, isGoogleProvider, providerIds, type Workspace } from "@/lib/catalog";
import { PublicError } from "@/lib/errors";
import { beginGoogle, cancelGoogleSignIn, finishGoogle, finishGoogleCallback, googleCanLaunchBrowser, googleConfigured, GoogleSignInError, googleSignInStatus, importGoogleClient, openGoogleInSystemBrowser, removeGoogleData } from "@/lib/google";
import { equal, isAdmin, json, readJson, sessionResponse, verifyHost } from "@/lib/http";
import { mailSchema, verifyMail } from "@/lib/mail";
import { addConnection, issueKey, listActivity, listConnections, listKeys, removeConnection, revokeKey, setSetting, takeFlow, updateKey } from "@/lib/storage";
import { connectCustomServer, customServerSchema, refreshCustomServer } from "@/lib/upstream-mcp";
import { beginTelegram, finishTelegram, telegramCredentials } from "@/lib/telegram";

export const runtime = "nodejs";
type ActionContext = { params: Promise<{ action: string }> };
const identifier = z.object({ id: z.uuid() });
const keyPermissions = z.object({
  name: z.string().trim().min(1).max(80),
  providers: z.array(z.enum(providerIds)).max(providerIds.length),
  customServerIds: z.array(z.uuid()).max(250).default([]),
  write: z.boolean(),
});
const passwordSchema = z.object({ password: z.string().max(512) });
let attempts = { start: 0, count: 0 };

function errorResponse(error: unknown) {
  if (error instanceof PublicError) return json({ error: error.message }, error.status);
  if (error instanceof z.ZodError) {
    const issue = error.issues[0];
    const label = issue.path.length ? String(issue.path[0]) + ": " : "";
    return json({ error: label + issue.message }, 400);
  }
  return json({ error: "Open Compose could not complete this request. Try again or check the server configuration." }, 500);
}

export async function GET(request: Request, context: ActionContext) {
  try {
    const config = verifyHost(request);
    const { action } = await context.params;
    // The callback may arrive in the system browser. Its single-use OAuth state authenticates the flow.
    if (action === "google-callback") {
      const redirect = new URL("/api/google-callback", config.url);
      redirect.search = new URL(request.url).search;
      const response = new URL("/", config.url);
      try {
        response.searchParams.set("google", await finishGoogleCallback(redirect.href));
      } catch (error) {
        response.searchParams.set("google", error instanceof GoogleSignInError ? error.outcome : "failed");
      }
      return new Response(null, { status: 303, headers: { Location: response.href, "Cache-Control": "no-store" } });
    }
    if (!isAdmin(request, config.password)) return json({ error: "Sign in to your workspace." }, 401);
    if (action !== "workspace") return json({ error: "Unknown route." }, 404);
    const [connections, keys, activity, googleReady, telegram] = await Promise.all([
      listConnections(), listKeys(), listActivity(), googleConfigured(), telegramCredentials(),
    ]);
    return json({
      connections, keys, activity,
      endpoint: new URL("/mcp", config.url).href, googleReady, telegramReady: Boolean(telegram),
      requiresLogin: Boolean(config.password),
    } satisfies Workspace & { requiresLogin: boolean });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request, context: ActionContext) {
  try {
    const config = verifyHost(request, true);
    const { action } = await context.params;
    if (action === "login") {
      const { password } = passwordSchema.parse(await readJson(request));
      if (!config.password) return json({ ok: true });
      if (Date.now() - attempts.start > 60_000) attempts = { start: Date.now(), count: 0 };
      if (attempts.count >= 10) throw new PublicError("Too many sign-in attempts. Try again in a minute.", 429);
      attempts.count += 1;
      if (!equal(password, config.password)) throw new PublicError("Incorrect workspace password.", 401);
      attempts.count = 0;
      return sessionResponse(config);
    }
    if (!isAdmin(request, config.password)) return json({ error: "Sign in to your workspace." }, 401);
    const input = await readJson(request);
    switch (action) {
      case "logout":
        return sessionResponse(config, true);
      case "mail-connect": {
        const settings = mailSchema.parse(input);
        await verifyMail(settings);
        await addConnection({ id: randomUUID(), label: settings.label, account: settings.email, providers: ["mail"] }, settings);
        break;
      }
      case "google-client": {
        await importGoogleClient(z.object({ file: z.string().max(64 * 1024) }).parse(input).file);
        break;
      }
      case "google-start": {
        const data = z.object({ email: z.email(), selected: z.array(z.enum(googleIds)).min(1).max(googleIds.length) }).parse(input);
        const flow = await beginGoogle(data.email, [...new Set(data.selected)], new URL("/api/google-callback", config.url).href);
        return json({ ...flow, systemBrowser: googleCanLaunchBrowser(config.local) });
      }
      case "google-status":
        return json({ status: await googleSignInStatus(identifier.parse(input).id) });
      case "google-launch":
        await openGoogleInSystemBrowser(identifier.parse(input).id, config.local);
        break;
      case "google-finish": {
        const data = identifier.extend({ redirect: z.url().max(8192) }).parse(input);
        await finishGoogle(data.id, data.redirect);
        break;
      }
      case "telegram-client": {
        const data = z.object({ apiId: z.number().int().positive().max(2_147_483_647), apiHash: z.string().trim().regex(/^[a-f0-9]{32}$/i, "Enter the 32-character API hash from my.telegram.org.") }).parse(input);
        await setSetting("telegram-client", data);
        break;
      }
      case "telegram-start": {
        const { phone } = z.object({ phone: z.string().regex(/^\+[1-9]\d{6,14}$/, "Enter an international number such as +12025550123.") }).parse(input);
        return json(await beginTelegram(phone));
      }
      case "telegram-finish": {
        const data = identifier.extend({
          code: z.string().regex(/^\d{4,8}$/).optional(), password: z.string().min(1).max(2048).optional(),
        }).parse(input);
        return json(await finishTelegram(data.id, data));
      }
      case "cancel-sign-in": {
        const { id, service } = identifier.extend({ service: z.enum(["google", "telegram"]) }).parse(input);
        if (service === "google") await cancelGoogleSignIn(id);
        else await takeFlow("telegram:" + id);
        break;
      }
      case "connection-remove": {
        const connection = await removeConnection(identifier.parse(input).id);
        if (connection?.providers.some(isGoogleProvider)) {
          await removeGoogleData(connection.id);
        }
        break;
      }
      case "mcp-connect":
        await connectCustomServer(customServerSchema.parse(input), config.url);
        break;
      case "mcp-refresh":
        await refreshCustomServer(identifier.parse(input).id);
        break;
      case "key-create":
      case "key-update": {
        const { name, providers, customServerIds, write } = keyPermissions.parse(input);
        if (!providers.length && !customServerIds.length) throw new PublicError("Choose at least one service or custom MCP server.");
        const connected = new Set((await listConnections()).filter(connection => connection.providers.includes("mcp")).map(connection => connection.id));
        if (customServerIds.some(id => !connected.has(id))) throw new PublicError("A selected MCP server was disconnected. Refresh the workspace and try again.");
        const selected = [...new Set(providers)];
        const servers = [...new Set(customServerIds)];
        if (action === "key-create") return json(await issueKey(name, selected, write, servers), 201);
        if (!await updateKey(identifier.parse(input).id, { name, providers: selected, customServerIds: servers, write })) {
          throw new PublicError("This agent key has been revoked.", 404);
        }
        break;
      }
      case "key-revoke":
        await revokeKey(identifier.parse(input).id);
        break;
      default:
        return json({ error: "Unknown route." }, 404);
    }
    return json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}

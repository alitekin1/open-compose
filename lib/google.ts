import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { tmpdir } from "node:os";
import { AsyncLocalStorage } from "node:async_hooks";
import { gzipSync, gunzipSync } from "node:zlib";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";
import type { GoogleProvider } from "./catalog";
import { PublicError } from "./errors";
import { googleSignInErrors, type GoogleSignInErrorCode, type GoogleSignInResult } from "./google-sign-in";
import { addConnection, cloudStorage, dataDir, deleteCloudSetting, getSetting, readFlow, saveFlow, setSetting, sign, takeFlow } from "./storage";

const exec = promisify(execFile);
const oauthClient = z.object({
  client_id: z.string().regex(/^[\w.-]+\.apps\.googleusercontent\.com$/),
  client_secret: z.string().min(1).max(2048),
  redirect_uris: z.array(z.string()).optional(),
});
const credentials = z.union([z.object({ installed: oauthClient }), z.object({ web: oauthClient })]);
const isolatedHome = new AsyncLocalStorage<string>();
const home = (id: string) => isolatedHome.getStore() ?? join(dataDir, "google", id);
const archiveKey = (id: string) => "google-home:" + id;

async function inGoogleHome<T>(id: string, restore: boolean, action: () => Promise<T>) {
  if (!cloudStorage) return action();
  const directory = await mkdtemp(join(tmpdir(), "open-compose-gog-"));
  try {
    if (restore) {
      const saved = await getSetting<string>(archiveKey(id)) ?? await readFlow<string>(archiveKey(id));
      if (!saved) throw new GoogleSignInError("expired");
      const entries = JSON.parse(gunzipSync(Buffer.from(saved, "base64"), { maxOutputLength: 2_000_000 }).toString("utf8")) as [string, string][];
      for (const [name, value] of entries) {
        const target = resolve(directory, name);
        if (!target.startsWith(directory + "/")) throw new Error("Invalid Google credential archive entry.");
        await mkdir(dirname(target), { recursive: true, mode: 0o700 });
        await writeFile(target, Buffer.from(value, "base64"), { mode: 0o600 });
      }
    }
    return await isolatedHome.run(directory, action);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function persistGoogleHome(id: string, pending = false) {
  if (!cloudStorage) return;
  const root = home(id);
  const files = await readdir(/* turbopackIgnore: true */ root, { recursive: true, withFileTypes: true });
  const entries = await Promise.all(files.filter(file => file.isFile() && file.name !== "client-import.json").map(async file => {
    const path = join(file.parentPath, file.name);
    return [relative(root, path), (await readFile(path)).toString("base64")];
  }));
  const archive = gzipSync(JSON.stringify(entries)).toString("base64");
  if (archive.length > 600_000) throw new PublicError("The Google account archive exceeded the workspace storage limit.", 502);
  if (pending) await saveFlow(archiveKey(id), archive);
  else {
    await setSetting(archiveKey(id), archive);
    await takeFlow(archiveKey(id));
  }
}
const flowKey = (id: string) => "google:" + id;
const resultKey = (id: string) => "google-result:" + id;
const stateKey = (state: string) => "google-state:" + state;

type GoogleFlow = { email: string; selected: GoogleProvider[]; callback: string; state: string; authorizationUrl: string; redirectOverride?: string };

export class GoogleSignInError extends PublicError {
  constructor(public readonly outcome: GoogleSignInErrorCode) {
    super(googleSignInErrors[outcome]);
  }
}

function consentFlags(selected: GoogleProvider[], redirectOverride?: string) {
  const args = ["--services=" + selected.join(","), "--force-consent"];
  if (selected.some(service => ["drive", "docs", "sheets", "slides", "sites"].includes(service))) args.push("--drive-scope=readonly");
  if (selected.includes("gmail")) args.push("--gmail-scope=full");
  // gogcli creates Docs through Drive's files.create API.
  if (selected.includes("docs")) args.push("--extra-scopes=https://www.googleapis.com/auth/drive.file");
  if (redirectOverride) args.push("--redirect-uri=" + redirectOverride);
  return args;
}

export async function googleConfigured() {
  const file = process.env.GOOGLE_OAUTH_CLIENT_FILE;
  return Boolean((file && statSync(file, { throwIfNoEntry: false })?.isFile()) || await getSetting("google-client"));
}

export async function importGoogleClient(json: string) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new PublicError("Choose a valid Google OAuth client JSON file.");
  }
  const client = credentials.safeParse(parsed);
  if (!client.success) throw new PublicError("Create a Web application or Desktop app OAuth client in Google Cloud, then upload its JSON file.");
  await setSetting("google-client", client.data);
}

async function gog(id: string, args: string[], input?: string) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GOG_")));
  const options = {
    env: { ...env, NODE_ENV: process.env.NODE_ENV, GOG_KEYRING_BACKEND: "file", GOG_KEYRING_PASSWORD: sign("gog:" + id) },
    timeout: 40_000,
    maxBuffer: 8 * 1024 * 1024,
  };
  const child = exec(process.env.GOG_BIN || (process.env.VERCEL ? join(process.cwd(), "vendor", "gog") : "gog"), ["--home=" + home(id), "--json", "--no-input", ...args], options);
  child.child?.stdin?.on("error", () => {});
  child.child?.stdin?.end(input);
  try {
    return (await child).stdout;
  } catch (error) {
    const failure = error as NodeJS.ErrnoException & { stderr?: string };
    if (failure.code === "ENOENT") throw new PublicError("Install gogcli and restart Open Compose, or set GOG_BIN in .env.local.");
    if (/unknown flag.*--home|unexpected argument.*--home/i.test(failure.stderr ?? "")) {
      throw new PublicError("Upgrade gogcli to v0.48.3 or later to use an isolated account store.");
    }
    if (args[0] === "auth" && args[1] === "add") {
      const stderr = failure.stderr ?? "";
      if (/state mismatch|state not found|invalid_grant|expired/i.test(stderr)) throw new GoogleSignInError("expired");
      if (/invalid_client|unauthorized_client|client credentials/i.test(stderr)) throw new GoogleSignInError("credentials");
      if (/email mismatch|authorized.*different account|authorized as .*expected|requested.*but received|does not match.*email|email.*does not match/i.test(stderr)) {
        throw new GoogleSignInError("account");
      }
      if (/invalid_scope|insufficient.*scope|access_denied|admin_policy/i.test(stderr)) throw new GoogleSignInError("permissions");
      throw new GoogleSignInError("failed");
    }
    throw new PublicError("Google did not complete the request. Check the account, consent, and enabled Google APIs.", 502);
  }
}

export async function beginGoogle(email: string, selected: GoogleProvider[], callbackUrl: string) {
  const file = process.env.GOOGLE_OAUTH_CLIENT_FILE;
  let source: unknown;
  try {
    source = file ? JSON.parse(await readFile(file, "utf8")) : await getSetting("google-client");
  } catch {
    throw new PublicError("The configured Google OAuth client file could not be read.");
  }
  const parsed = credentials.safeParse(source);
  if (!parsed.success) throw new PublicError("Import a Google OAuth client in Settings before connecting.");
  const webClient = "web" in parsed.data ? parsed.data.web : undefined;
  const automatic = Boolean(webClient);
  if (webClient && !webClient.redirect_uris?.includes(callbackUrl)) {
    throw new PublicError("Register " + callbackUrl + " as a redirect URI in Google Cloud and download the updated OAuth client JSON.");
  }
  const id = randomUUID();
  return inGoogleHome(id, false, async () => {
    await mkdir(home(id), { recursive: true, mode: 0o700 });
    const tempFile = join(home(id), "client-import.json");
    try {
      await writeFile(tempFile, JSON.stringify(parsed.data), { mode: 0o600 });
      await gog(id, ["auth", "credentials", "set", tempFile]);
      const redirectOverride = automatic ? callbackUrl : undefined;
      const result = JSON.parse(await gog(id, [
        "auth", "add", "--remote", "--step=1", ...consentFlags(selected, redirectOverride), "--", email,
      ])) as { auth_url: string };
      const url = new URL(result.auth_url);
      const callback = url.searchParams.get("redirect_uri");
      const state = url.searchParams.get("state");
      if (url.origin !== "https://accounts.google.com" || !callback || !state) throw new PublicError("gogcli returned an invalid Google authorization link.");
      url.searchParams.set("login_hint", email);
      await persistGoogleHome(id, true);
      await saveFlow(flowKey(id), { email, selected, callback, state, redirectOverride, authorizationUrl: url.href } satisfies GoogleFlow);
      await saveFlow(resultKey(id), "pending" satisfies GoogleSignInResult);
      if (automatic) await saveFlow(stateKey(state), id);
      return { id, url: url.href, automatic };
    } catch (error) {
      await removeGoogleData(id);
      throw error;
    } finally {
      await rm(tempFile, { force: true });
    }
  });
}

export async function finishGoogle(id: string, redirect: string) {
  const flow = await takeFlow<GoogleFlow>(flowKey(id));
  if (!flow) throw new GoogleSignInError("expired");
  const callback = new URL(flow.callback);
  const url = new URL(redirect);
  if (url.origin !== callback.origin || url.pathname !== callback.pathname ||
    url.searchParams.get("state") !== flow.state || !url.searchParams.get("code")) {
    await saveFlow(flowKey(id), flow);
    throw new PublicError("Paste the full callback URL from this Google sign-in attempt.");
  }
  try {
    await inGoogleHome(id, true, async () => {
      await gog(id, [
        "auth", "add", "--remote", "--step=2", ...consentFlags(flow.selected, flow.redirectOverride),
        "--auth-url=" + url.href, "--", flow.email,
      ]);
      await persistGoogleHome(id);
    });
    await addConnection({ id, label: "Google account", account: flow.email, providers: flow.selected }, {});
  } catch (error) {
    await removeGoogleData(id);
    throw error;
  }
}

export async function googleSignInStatus(id: string): Promise<GoogleSignInResult> {
  return await readFlow<GoogleSignInResult>(resultKey(id)) ?? "expired";
}

function systemBrowserPath() {
  const file = process.platform === "darwin" ? "/usr/bin/open" : process.platform === "linux" ? "/usr/bin/xdg-open" : undefined;
  return file && statSync(file, { throwIfNoEntry: false })?.isFile() ? file : undefined;
}

export function googleCanLaunchBrowser(local: boolean) {
  return local && Boolean(systemBrowserPath());
}

export async function openGoogleInSystemBrowser(id: string, local: boolean) {
  const opener = local ? systemBrowserPath() : undefined;
  if (!opener) throw new PublicError("Copy the Google sign-in link and open it in a regular browser.");
  const flow = await readFlow<GoogleFlow>(flowKey(id));
  if (!flow?.authorizationUrl) throw new GoogleSignInError("expired");
  const url = new URL(flow.authorizationUrl);
  if (url.origin !== "https://accounts.google.com") throw new GoogleSignInError("failed");
  try {
    await exec(opener, [url.href], { timeout: 5000 });
  } catch {
    throw new PublicError("The default browser could not be opened. Copy the sign-in link and open it in a regular browser.");
  }
}

export async function cancelGoogleSignIn(id: string, outcome: GoogleSignInResult = "cancelled") {
  const flow = await takeFlow<GoogleFlow>(flowKey(id));
  if (!flow) return;
  await takeFlow(stateKey(flow.state));
  await saveFlow(resultKey(id), outcome);
  await removeGoogleData(id);
}

export async function finishGoogleCallback(redirect: string): Promise<GoogleSignInResult> {
  const url = new URL(redirect);
  const state = url.searchParams.get("state");
  if (!state || !/^[\w-]{25,256}$/.test(state)) throw new GoogleSignInError("expired");
  const id = await takeFlow<string>(stateKey(state));
  if (!id) throw new GoogleSignInError("expired");
  const error = url.searchParams.get("error");
  if (error) {
    const hint = url.searchParams.get("error_description") ?? "";
    const outcome = error === "disallowed_useragent" ? "browser"
      : error === "access_denied" && /test user|testing/i.test(hint) ? "tester"
      : error === "access_denied" ? "cancelled" : "permissions";
    await cancelGoogleSignIn(id, outcome);
    return outcome;
  }
  try {
    await finishGoogle(id, redirect);
    await saveFlow(resultKey(id), "connected" satisfies GoogleSignInResult);
    return "connected";
  } catch (failure) {
    const outcome = failure instanceof GoogleSignInError ? failure.outcome : "failed";
    await saveFlow(resultKey(id), outcome);
    return outcome;
  }
}

export async function removeGoogleData(id: string) {
  if (cloudStorage) {
    await Promise.all([deleteCloudSetting(archiveKey(id)), takeFlow(archiveKey(id))]);
    return;
  }
  return rm(home(id), { recursive: true, force: true });
}

export async function runGoogle(id: string, account: string, args: string[], input?: string) {
  return inGoogleHome(id, true, async () => {
    const result = await gog(id, ["--account=" + account, ...args], input);
    return result.trim() ? JSON.parse(result) : { ok: true };
  });
}

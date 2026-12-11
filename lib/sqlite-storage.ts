import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Activity, AgentKey, BuiltInProvider, Connection } from "./catalog";

export const dataDir = resolve(/* turbopackIgnore: true */ process.env.OPEN_COMPOSE_DATA_DIR || ".open-compose");
let database: DatabaseSync | undefined;
let encryptionKey: Buffer | undefined;

export function masterKey() {
  if (encryptionKey) return encryptionKey;
  const configured = process.env.OPEN_COMPOSE_KEY;
  if (configured !== undefined) {
    if (!/^[a-f0-9]{64}$/i.test(configured)) throw new Error("OPEN_COMPOSE_KEY must contain 64 hex digits.");
    return (encryptionKey = Buffer.from(configured, "hex"));
  }
  if (process.env.OPEN_COMPOSE_CONVEX_URL || process.env.VERCEL) throw new Error("Set OPEN_COMPOSE_KEY for cloud deployments.");
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const file = join(dataDir, "master.key");
  try {
    writeFileSync(file, randomBytes(32), { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  encryptionKey = readFileSync(file);
  if (encryptionKey.length !== 32) throw new Error("The workspace key must be 32 bytes.");
  return encryptionKey;
}

export function sign(value: string) {
  return createHmac("sha256", masterKey()).update(value).digest("base64url");
}

export function encrypt(value: unknown, context: string) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", masterKey(), nonce);
  cipher.setAAD(Buffer.from(context));
  const body = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), body]);
}

export function decrypt<T>(value: Buffer, context: string): T {
  const cipher = createDecipheriv("aes-256-gcm", masterKey(), value.subarray(0, 12));
  cipher.setAAD(Buffer.from(context));
  cipher.setAuthTag(value.subarray(12, 28));
  return JSON.parse(Buffer.concat([cipher.update(value.subarray(28)), cipher.final()]).toString("utf8"));
}

function db() {
  if (database) return database;
  masterKey();
  const file = join(dataDir, "workspace.sqlite");
  try {
    writeFileSync(file, "", { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
  const instance = new DatabaseSync(file);
  instance.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS connections (id TEXT PRIMARY KEY, summary TEXT NOT NULL, secret BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS agent_keys (id TEXT PRIMARY KEY, digest TEXT NOT NULL UNIQUE, summary TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS flows (id TEXT PRIMARY KEY, expires INTEGER NOT NULL, value BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value BLOB NOT NULL);
  `);
  database = instance;
  return instance;
}

const now = () => new Date().toISOString();
const digest = (token: string) => createHash("sha256").update(token).digest("hex");

export function listConnections(): Connection[] {
  return db().prepare("SELECT summary FROM connections ORDER BY rowid DESC").all().map(row => JSON.parse(row.summary as string));
}

export function addConnection(connection: Omit<Connection, "createdAt">, secret: unknown) {
  db().prepare("INSERT INTO connections VALUES (?, ?, ?)").run(
    connection.id, JSON.stringify({ ...connection, createdAt: now() }), encrypt(secret, connection.id),
  );
  record("Connection added", connection.label);
}

export function getConnection<T>(id: string) {
  const row = db().prepare("SELECT summary, secret FROM connections WHERE id = ?").get(id);
  return row ? { connection: JSON.parse(row.summary as string) as Connection, secret: decrypt<T>(Buffer.from(row.secret as Uint8Array), id) } : null;
}

export function updateMcpConnection(connection: Connection, secret: unknown) {
  const result = db().prepare("UPDATE connections SET summary = ?, secret = ? WHERE id = ?").run(
    JSON.stringify(connection), encrypt(secret, connection.id), connection.id,
  );
  if (result.changes) record("MCP tools refreshed", connection.label);
  return Boolean(result.changes);
}

export function removeConnection(id: string) {
  const row = db().prepare("DELETE FROM connections WHERE id = ? RETURNING summary").get(id);
  if (!row) return null;
  const connection = JSON.parse(row.summary as string) as Connection;
  record("Connection removed", connection.label);
  return connection;
}

export function listKeys(): AgentKey[] {
  return db().prepare("SELECT summary FROM agent_keys ORDER BY rowid DESC").all().map(row => JSON.parse(row.summary as string));
}

export function issueKey(name: string, providers: BuiltInProvider[], write: boolean, customServerIds: string[]) {
  const id = randomUUID();
  const token = "oc_" + randomBytes(32).toString("base64url");
  const key: AgentKey = { id, name, prefix: token.slice(0, 11), providers, customServerIds, write, createdAt: now(), lastUsed: null };
  db().prepare("INSERT INTO agent_keys VALUES (?, ?, ?)").run(id, digest(token), JSON.stringify(key));
  record("Agent key created", key.name);
  return { key, token };
}

export function updateKey(id: string, permissions: Pick<AgentKey, "name" | "providers" | "customServerIds" | "write">) {
  const change = db().prepare("UPDATE agent_keys SET summary = json_patch(summary, ?) WHERE id = ?")
    .run(JSON.stringify(permissions), id);
  if (change.changes) record("Agent key permissions updated", permissions.name);
  return Boolean(change.changes);
}

export function authorizeKey(token: string) {
  return authorizeKeyDigest(digest(token));
}

export function authorizeKeyDigest(fingerprint: string) {
  const row = db().prepare("UPDATE agent_keys SET summary = json_set(summary, '$.lastUsed', ?) WHERE digest = ? RETURNING summary")
    .get(now(), fingerprint);
  return row ? JSON.parse(row.summary as string) as AgentKey : null;
}

export function revokeKey(id: string) {
  const row = db().prepare("DELETE FROM agent_keys WHERE id = ? RETURNING summary").get(id);
  if (row) record("Agent key revoked", (JSON.parse(row.summary as string) as AgentKey).name);
}

export function record(action: string, subject: string, status: Activity["status"] = "success") {
  db().prepare("INSERT INTO activity (data) VALUES (?)").run(JSON.stringify({ action, subject, status, createdAt: now() }));
  db().exec("DELETE FROM activity WHERE id < (SELECT max(id) - 499 FROM activity)");
}

export function listActivity(): Activity[] {
  return db().prepare("SELECT id, data FROM activity ORDER BY id DESC LIMIT 100").all().map(row => ({ id: row.id, ...JSON.parse(row.data as string) }));
}

export function saveFlow(id: string, value: unknown) {
  db().prepare("DELETE FROM flows WHERE expires <= ?").run(Date.now());
  db().prepare("INSERT OR REPLACE INTO flows VALUES (?, ?, ?)").run(id, Date.now() + 10 * 60_000, encrypt(value, id));
}

export function readFlow<T>(id: string) {
  const row = db().prepare("SELECT value FROM flows WHERE id = ? AND expires > ?").get(id, Date.now());
  return row ? decrypt<T>(Buffer.from(row.value as Uint8Array), id) : null;
}

export function takeFlow<T>(id: string) {
  const row = db().prepare("DELETE FROM flows WHERE id = ? AND expires > ? RETURNING value").get(id, Date.now());
  return row ? decrypt<T>(Buffer.from(row.value as Uint8Array), id) : null;
}

export function setSetting(key: string, value: unknown) {
  db().prepare("INSERT OR REPLACE INTO settings VALUES (?, ?)").run(key, encrypt(value, key));
}

export function getSetting<T>(key: string) {
  const row = db().prepare("SELECT value FROM settings WHERE key = ?").get(key);
  return row ? decrypt<T>(Buffer.from(row.value as Uint8Array), key) : null;
}

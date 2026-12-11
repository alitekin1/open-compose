import { createHash, randomBytes, randomUUID } from "node:crypto";
import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import type { Activity, AgentKey, BuiltInProvider, Connection } from "./catalog";
import * as local from "./sqlite-storage";

export { dataDir, sign } from "./sqlite-storage";
export const cloudStorage = Boolean(process.env.OPEN_COMPOSE_CONVEX_URL);
type Row = { key: string; value: string; summary?: string };
type WriteOptions = { value?: string; summary?: string; tag?: string; byTag?: boolean; expires?: number };
let client: ConvexHttpClient | undefined;

function cloud() {
  const url = process.env.OPEN_COMPOSE_CONVEX_URL;
  const secret = process.env.OPEN_COMPOSE_CONVEX_SECRET;
  if (!url || !secret || secret.length < 32) throw new Error("Configure Convex storage.");
  client ??= new ConvexHttpClient(url, { logger: false });
  return { client, secret };
}

function get(kind: string, key: string): Promise<Row | null> {
  const { client, secret } = cloud();
  return client.query(makeFunctionReference<"query">("store:read"), { kind, key, secret });
}

function list(kind: string, limit?: number): Promise<Row[]> {
  const { client, secret } = cloud();
  return client.query(makeFunctionReference<"query">("store:read"), { secret, kind, ...(limit === undefined ? {} : { limit }) });
}

function write(kind: string, action: string, key: string, options: WriteOptions = {}): Promise<Row | null> {
  const { client, secret } = cloud();
  return client.mutation(makeFunctionReference<"mutation">("store:write"), { secret, kind, action, key, ...options });
}

const encode = (key: string, value: unknown) => local.encrypt(value, key).toString("base64");
const decode = <T>(key: string, value: string) => local.decrypt<T>(Buffer.from(value, "base64"), key);
const now = () => new Date().toISOString();
const digest = (token: string) => createHash("sha256").update(token).digest("hex");

export async function listConnections(): Promise<Connection[]> {
  return cloudStorage ? (await list("connection")).map(row => JSON.parse(row.summary!)) : local.listConnections();
}

export async function addConnection(connection: Omit<Connection, "createdAt">, secret: unknown) {
  if (!cloudStorage) return local.addConnection(connection, secret);
  await write("connection", "put", connection.id, { value: encode(connection.id, secret), summary: JSON.stringify({ ...connection, createdAt: now() }) });
  await record("Connection added", connection.label);
}

export async function getConnection<T>(id: string) {
  if (!cloudStorage) return local.getConnection<T>(id);
  const row = await get("connection", id);
  return row ? { connection: JSON.parse(row.summary!) as Connection, secret: decode<T>(id, row.value) } : null;
}

export async function updateMcpConnection(connection: Connection, secret: unknown) {
  if (!cloudStorage) return local.updateMcpConnection(connection, secret);
  if (!await write("connection", "replace", connection.id, { value: encode(connection.id, secret), summary: JSON.stringify(connection) })) return false;
  await record("MCP tools refreshed", connection.label);
  return true;
}

export async function removeConnection(id: string) {
  if (!cloudStorage) return local.removeConnection(id);
  const row = await write("connection", "take", id);
  if (!row) return null;
  const connection = JSON.parse(row.summary!) as Connection;
  await record("Connection removed", connection.label);
  return connection;
}

export async function listKeys(): Promise<AgentKey[]> {
  return cloudStorage ? (await list("key")).map(row => JSON.parse(row.value)) : local.listKeys();
}

export async function issueKey(name: string, providers: BuiltInProvider[], writeAccess: boolean, customServerIds: string[]) {
  if (!cloudStorage) return local.issueKey(name, providers, writeAccess, customServerIds);
  const token = "oc_" + randomBytes(32).toString("base64url");
  const key: AgentKey = { id: randomUUID(), name, prefix: token.slice(0, 11), providers, customServerIds, write: writeAccess, createdAt: now(), lastUsed: null };
  await write("key", "put", key.id, { tag: digest(token), value: JSON.stringify(key) });
  await record("Agent key created", key.name);
  return { key, token };
}

export async function updateKey(id: string, permissions: Pick<AgentKey, "name" | "providers" | "customServerIds" | "write">) {
  if (!cloudStorage) return local.updateKey(id, permissions);
  if (!await write("key", "patch", id, { value: JSON.stringify(permissions) })) return false;
  await record("Agent key permissions updated", permissions.name);
  return true;
}

export async function authorizeKey(token: string) {
  return authorizeKeyDigest(digest(token));
}

export async function authorizeKeyDigest(fingerprint: string) {
  if (!cloudStorage) return local.authorizeKeyDigest(fingerprint);
  const row = await write("key", "patch", fingerprint, { byTag: true, value: JSON.stringify({ lastUsed: now() }) });
  return row ? JSON.parse(row.value) as AgentKey : null;
}

export async function revokeKey(id: string) {
  if (!cloudStorage) return local.revokeKey(id);
  const row = await write("key", "take", id);
  if (row) await record("Agent key revoked", (JSON.parse(row.value) as AgentKey).name);
}

export async function record(action: string, subject: string, status: Activity["status"] = "success") {
  if (!cloudStorage) return local.record(action, subject, status);
  const id = randomUUID();
  await write("activity", "put", id, { value: JSON.stringify({ id, action, subject, status, createdAt: now() }) });
}

export async function listActivity(): Promise<Activity[]> {
  return cloudStorage ? (await list("activity", 100)).map(row => JSON.parse(row.value)) : local.listActivity();
}

export async function saveFlow(id: string, value: unknown) {
  if (!cloudStorage) return local.saveFlow(id, value);
  await write("flow", "put", id, { value: encode(id, value), expires: Date.now() + 10 * 60_000 });
}

export async function readFlow<T>(id: string) {
  if (!cloudStorage) return local.readFlow<T>(id);
  const row = await get("flow", id);
  return row ? decode<T>(id, row.value) : null;
}

export async function takeFlow<T>(id: string) {
  if (!cloudStorage) return local.takeFlow<T>(id);
  const row = await write("flow", "take", id);
  return row ? decode<T>(id, row.value) : null;
}

export async function setSetting(key: string, value: unknown) {
  if (!cloudStorage) return local.setSetting(key, value);
  await write("setting", "put", key, { value: encode(key, value) });
}

export async function getSetting<T>(key: string) {
  if (!cloudStorage) return local.getSetting<T>(key);
  const row = await get("setting", key);
  return row ? decode<T>(key, row.value) : null;
}

export async function deleteCloudSetting(key: string) {
  if (cloudStorage) await write("setting", "take", key);
}

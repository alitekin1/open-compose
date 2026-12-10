import { mutationGeneric, queryGeneric, type QueryBuilder, type MutationBuilder, type DataModelFromSchemaDefinition } from "convex/server";
import { v } from "convex/values";
import type schema from "./schema";

type Model = DataModelFromSchemaDefinition<typeof schema>;
const query: QueryBuilder<Model, "public"> = queryGeneric;
const mutation: MutationBuilder<Model, "public"> = mutationGeneric;

function authorize(given: string) {
  const expected = process.env.OPEN_COMPOSE_CONVEX_SECRET;
  if (!expected || expected.length < 32 || given.length !== expected.length) throw new Error("Unauthorized");
  let difference = 0;
  for (let i = 0; i < expected.length; i++) difference |= expected.charCodeAt(i) ^ given.charCodeAt(i);
  if (difference) throw new Error("Unauthorized");
}

export const read = query({
  args: { secret: v.string(), kind: v.string(), key: v.optional(v.string()), limit: v.optional(v.number()) },
  handler: async ({ db }, { secret, kind, key, limit }) => {
    authorize(secret);
    const rows = db.query("records").withIndex("by_kind_key", q =>
      key === undefined ? q.eq("kind", kind) : q.eq("kind", kind).eq("key", key));
    if (key !== undefined) {
      const row = await rows.unique();
      return row && (row.expires === undefined || row.expires > Date.now()) ? row : null;
    }
    // An index on kind alone retains insertion order through Convex's creation time suffix.
    return db.query("records").withIndex("by_kind_expiry", q => q.eq("kind", kind).eq("expires", undefined))
      .order("desc").take(Math.max(1, Math.min(1000, limit ?? 1000)));
  },
});

export const write = mutation({
  args: {
    secret: v.string(), kind: v.string(), action: v.string(), key: v.string(),
    value: v.optional(v.string()), tag: v.optional(v.string()), expires: v.optional(v.number()),
    summary: v.optional(v.string()), byTag: v.optional(v.boolean()),
  },
  handler: async ({ db }, { secret, kind, action, key, value, tag, expires, summary, byTag }) => {
    authorize(secret);
    const row = byTag
      ? await db.query("records").withIndex("by_kind_tag", q => q.eq("kind", kind).eq("tag", key)).unique()
      : await db.query("records").withIndex("by_kind_key", q => q.eq("kind", kind).eq("key", key)).unique();
    if (action === "take") {
      if (!row) return null;
      await db.delete(row._id);
      return row.expires === undefined || row.expires > Date.now() ? row : null;
    }
    if (action === "patch") {
      if (!row) return null;
      const updated = JSON.stringify({ ...JSON.parse(row.value), ...JSON.parse(value ?? "{}") });
      await db.patch(row._id, { value: updated });
      return { ...row, value: updated };
    }
    if (action === "replace" && !row) return null;
    if (value === undefined || !["put", "replace"].includes(action)) throw new Error("Invalid write");
    const fields = { kind, key, value, tag, expires, summary };
    if (row) await db.replace(row._id, fields);
    else await db.insert("records", fields);
    if (kind === "flow") {
      const expired = await db.query("records").withIndex("by_kind_expiry", q => q.eq("kind", kind).gt("expires", undefined).lte("expires", Date.now())).take(25);
      for (const entry of expired) await db.delete(entry._id);
    }
    if (kind === "activity") {
      const recent = await db.query("records").withIndex("by_kind_expiry", q => q.eq("kind", kind).eq("expires", undefined)).order("desc").take(501);
      if (recent.length > 500) await db.delete(recent[500]._id);
    }
    return fields;
  },
});

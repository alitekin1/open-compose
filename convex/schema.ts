import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  records: defineTable({
    kind: v.string(), key: v.string(), value: v.string(),
    tag: v.optional(v.string()), expires: v.optional(v.number()), summary: v.optional(v.string()),
  }).index("by_kind_key", ["kind", "key"])
    .index("by_kind_tag", ["kind", "tag"])
    .index("by_kind_expiry", ["kind", "expires"]),
});

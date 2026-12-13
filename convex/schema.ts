import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const role = v.union(v.literal("admin"), v.literal("operator"));
export const status = v.union(v.literal("active"), v.literal("inactive"));

// Tables are added per phase; see docs/PLAN.md §3.
export default defineSchema({
  // Synced from the AUTH_PINS env var on each login. PINs are never stored.
  users: defineTable({
    externalId: v.string(),
    name: v.string(),
    role,
    outletCode: v.optional(v.string()),
    lastLoginAt: v.number(),
  }).index("by_externalId", ["externalId"]),

  sessions: defineTable({
    token: v.string(),
    userId: v.id("users"),
    expiresAt: v.number(),
  }).index("by_token", ["token"]),

  outlets: defineTable({
    code: v.string(), // immutable; operators are linked by this code in AUTH_PINS
    name: v.string(),
    status,
  }).index("by_code", ["code"]),

  suppliers: defineTable({
    code: v.string(), // SUP-0001, system generated
    name: v.string(),
    normalizedName: v.string(),
    phone: v.optional(v.string()),
    phoneDigits: v.optional(v.string()),
    contactPerson: v.optional(v.string()),
    address: v.optional(v.string()),
    status,
    createdBy: v.id("users"),
    createdByOutletId: v.optional(v.id("outlets")),
    searchText: v.string(),
  })
    .index("by_code", ["code"])
    .index("by_normalizedName", ["normalizedName"])
    .index("by_phoneDigits", ["phoneDigits"])
    .searchIndex("search", { searchField: "searchText", filterFields: ["status"] }),

  articles: defineTable({
    code: v.string(), // user entered, unique, uppercase (e.g. HF-001)
    name: v.string(),
    fabricType: v.optional(v.string()),
    color: v.optional(v.string()),
    design: v.optional(v.string()),
    description: v.optional(v.string()),
    status,
    createdBy: v.id("users"),
    createdByOutletId: v.optional(v.id("outlets")),
    searchText: v.string(),
  })
    .index("by_code", ["code"])
    .searchIndex("search", { searchField: "searchText", filterFields: ["status"] }),

  auditLogs: defineTable({
    actorId: v.id("users"),
    outletId: v.optional(v.id("outlets")),
    action: v.string(), // e.g. "supplier.create"
    entity: v.string(),
    entityId: v.string(),
    before: v.optional(v.any()),
    after: v.optional(v.any()),
    reason: v.optional(v.string()),
  }).index("by_entity", ["entity", "entityId"]),

  counters: defineTable({ name: v.string(), value: v.number() }).index("by_name", ["name"]),

  loginFailures: defineTable({
    deviceId: v.string(),
    at: v.number(),
  })
    .index("by_at", ["at"])
    .index("by_device_at", ["deviceId", "at"]),
});

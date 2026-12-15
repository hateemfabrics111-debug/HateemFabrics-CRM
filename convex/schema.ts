import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const role = v.union(v.literal("admin"), v.literal("operator"));
export const status = v.union(v.literal("active"), v.literal("inactive"));
export const postStatus = v.union(v.literal("posted"), v.literal("reversed"));
export const lotStatus = v.union(v.literal("active"), v.literal("depleted"), v.literal("reversed"));
export const sourceKind = v.union(v.literal("lot"), v.literal("piece"));
export const movementType = v.union(
  v.literal("purchase"),
  v.literal("purchase_reversal"),
  v.literal("sale"),
  v.literal("sale_reversal"),
  v.literal("cut_out"),
  v.literal("cut_in"),
);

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

  // ---- Phase 2: inventory. Meters = integer mm, money = integer paisa. ----
  purchases: defineTable({
    outletId: v.id("outlets"),
    code: v.string(), // PUR-000001
    businessDate: v.string(), // YYYY-MM-DD Asia/Karachi
    supplierId: v.id("suppliers"),
    supplierInvoiceRef: v.optional(v.string()),
    notes: v.optional(v.string()),
    kind: v.union(v.literal("purchase"), v.literal("opening")),
    status: postStatus,
    totalMm: v.number(),
    totalPaisa: v.number(),
    lineCount: v.number(),
    createdBy: v.id("users"),
    idempotencyKey: v.string(),
    reversal: v.optional(v.object({ by: v.id("users"), at: v.number(), reason: v.string() })),
  })
    .index("by_outlet_date", ["outletId", "businessDate"])
    .index("by_date", ["businessDate"])
    .index("by_idempotency", ["idempotencyKey"]),

  purchaseLines: defineTable({
    purchaseId: v.id("purchases"),
    outletId: v.id("outlets"),
    articleId: v.id("articles"),
    supplierId: v.id("suppliers"),
    mm: v.number(),
    amountPaisa: v.number(),
    lotId: v.id("stockLots"),
    supplierRollRef: v.optional(v.string()),
  }).index("by_purchase", ["purchaseId"]),

  /** One incoming roll/lot. remaining* = regular (non cut-piece) stock still on hand. */
  stockLots: defineTable({
    outletId: v.id("outlets"),
    code: v.string(), // R-0001
    articleId: v.id("articles"),
    supplierId: v.id("suppliers"),
    purchaseLineId: v.optional(v.id("purchaseLines")),
    parentLotId: v.optional(v.id("stockLots")), // transfers (phase 3)
    receivedDate: v.string(),
    receivedMm: v.number(),
    receivedCostPaisa: v.number(),
    remainingMm: v.number(),
    remainingCostPaisa: v.number(),
    status: lotStatus,
  })
    .index("by_outlet_status", ["outletId", "status"])
    .index("by_outlet_article", ["outletId", "articleId", "status"])
    .index("by_status", ["status"])
    .index("by_code", ["code"]),

  cutConversions: defineTable({
    outletId: v.id("outlets"),
    code: v.string(), // CUT-00001
    lotId: v.id("stockLots"),
    businessDate: v.string(),
    totalMm: v.number(),
    totalCostPaisa: v.number(),
    reason: v.optional(v.string()),
    createdBy: v.id("users"),
    idempotencyKey: v.string(),
  })
    .index("by_lot", ["lotId"])
    .index("by_idempotency", ["idempotencyKey"]),

  cutPieces: defineTable({
    outletId: v.id("outlets"),
    code: v.string(), // CP-0001
    conversionId: v.id("cutConversions"),
    lotId: v.id("stockLots"), // original roll
    articleId: v.id("articles"),
    supplierId: v.id("suppliers"),
    conversionDate: v.string(),
    originalMm: v.number(),
    remainingMm: v.number(),
    remainingCostPaisa: v.number(),
    status: v.union(v.literal("active"), v.literal("depleted")),
  })
    .index("by_outlet_status", ["outletId", "status"])
    .index("by_outlet_article", ["outletId", "articleId", "status"])
    .index("by_status", ["status"])
    .index("by_lot", ["lotId"]),

  sales: defineTable({
    outletId: v.id("outlets"),
    code: v.string(), // SAL-000001
    businessDate: v.string(),
    externalRef: v.optional(v.string()),
    notes: v.optional(v.string()),
    status: postStatus,
    totalMm: v.number(),
    totalPaisa: v.number(),
    totalCogsPaisa: v.number(),
    lineCount: v.number(),
    createdBy: v.id("users"),
    idempotencyKey: v.string(),
    reversal: v.optional(v.object({ by: v.id("users"), at: v.number(), reason: v.string() })),
  })
    .index("by_outlet_date", ["outletId", "businessDate"])
    .index("by_date", ["businessDate"])
    .index("by_outlet_externalRef", ["outletId", "externalRef"])
    .index("by_idempotency", ["idempotencyKey"]),

  saleLines: defineTable({
    saleId: v.id("sales"),
    outletId: v.id("outlets"),
    sourceKind,
    lotId: v.id("stockLots"), // original roll (also set for pieces)
    pieceId: v.optional(v.id("cutPieces")),
    articleId: v.id("articles"),
    supplierId: v.id("suppliers"),
    mm: v.number(),
    amountPaisa: v.number(),
    cogsPaisa: v.number(),
  })
    .index("by_sale", ["saleId"])
    .index("by_lot", ["lotId"]),

  /** Append-only ledger. Signed mm/cost per lot or piece. */
  stockMovements: defineTable({
    outletId: v.id("outlets"),
    kind: sourceKind,
    lotId: v.id("stockLots"),
    pieceId: v.optional(v.id("cutPieces")),
    articleId: v.id("articles"),
    supplierId: v.id("suppliers"),
    type: movementType,
    mm: v.number(),
    costPaisa: v.number(),
    businessDate: v.string(),
    sourceTable: v.string(),
    sourceId: v.string(),
    actorId: v.id("users"),
  })
    .index("by_lot", ["lotId"])
    .index("by_outlet_date", ["outletId", "businessDate"]),

  counters: defineTable({ name: v.string(), value: v.number() }).index("by_name", ["name"]),

  loginFailures: defineTable({
    deviceId: v.string(),
    at: v.number(),
  })
    .index("by_at", ["at"])
    .index("by_device_at", ["deviceId", "at"]),
});

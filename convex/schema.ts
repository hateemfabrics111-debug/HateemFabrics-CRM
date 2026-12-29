import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const role = v.union(v.literal("admin"), v.literal("operator"));
export const status = v.union(v.literal("active"), v.literal("inactive"));
export const postStatus = v.union(v.literal("posted"), v.literal("reversed"));
export const lotStatus = v.union(v.literal("active"), v.literal("depleted"), v.literal("reversed"));
export const sourceKind = v.union(v.literal("lot"), v.literal("piece"));
export const stitchStatus = v.union(
  v.literal("booked"),
  v.literal("assigned"),
  v.literal("with_tailor"),
  v.literal("ready"),
  v.literal("delivered"),
  v.literal("cancelled"),
);
export const paymentDirection = v.union(
  v.literal("customer_receipt"),
  v.literal("customer_refund"),
  v.literal("tailor_payout"),
  v.literal("tailor_payout_reversal"),
);
export const paymentMethod = v.union(v.literal("cash"), v.literal("bank"), v.literal("other"));

export const movementType = v.union(
  v.literal("purchase"),
  v.literal("purchase_reversal"),
  v.literal("sale"),
  v.literal("sale_reversal"),
  v.literal("cut_out"),
  v.literal("cut_in"),
  v.literal("transfer_out"),
  v.literal("transfer_in"),
  v.literal("transfer_return"),
);
export const transferStatus = v.union(
  v.literal("draft"),
  v.literal("in_transit"),
  v.literal("discrepancy"),
  v.literal("completed"),
  v.literal("cancelled"),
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
  importBatches: defineTable({
    outletId: v.id("outlets"),
    code: v.string(), // IMP-0001
    kind: v.union(v.literal("purchases"), v.literal("opening"), v.literal("sales")),
    fileName: v.string(),
    fileHash: v.string(), // SHA-256 hex of the uploaded file
    rowCount: v.number(),
    recordCount: v.number(), // purchases or sales created
    totalMm: v.number(),
    totalPaisa: v.number(),
    recordCodes: v.array(v.string()),
    createdBy: v.id("users"),
    idempotencyKey: v.string(),
  })
    .index("by_outlet", ["outletId"])
    .index("by_hash", ["fileHash"])
    .index("by_idempotency", ["idempotencyKey"]),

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
    importBatchId: v.optional(v.id("importBatches")),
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
    supplierRollRef: v.optional(v.string()), // retired: no longer entered or shown; kept so older rows stay valid
  }).index("by_purchase", ["purchaseId"]),

  /** One incoming roll/lot. remaining* = regular (non cut-piece) stock still on hand. */
  stockLots: defineTable({
    outletId: v.id("outlets"),
    code: v.string(), // R-0001
    articleId: v.id("articles"),
    supplierId: v.id("suppliers"),
    purchaseLineId: v.optional(v.id("purchaseLines")),
    parentLotId: v.optional(v.id("stockLots")), // set on transfer child lots
    transferLineId: v.optional(v.id("transferLines")),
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
    conversionId: v.optional(v.id("cutConversions")), // unset for pieces received by transfer
    parentPieceId: v.optional(v.id("cutPieces")),
    transferLineId: v.optional(v.id("transferLines")),
    lotId: v.id("stockLots"), // original roll (or its child lot at this outlet)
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
    importBatchId: v.optional(v.id("importBatches")),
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

  // ---- Phase 3: transfers between outlets ----
  transfers: defineTable({
    code: v.string(), // TRF-00001
    sourceOutletId: v.id("outlets"),
    destOutletId: v.id("outlets"),
    status: transferStatus,
    dispatchDate: v.optional(v.string()),
    lastReceiptDate: v.optional(v.string()),
    notes: v.optional(v.string()),
    totalMm: v.number(),
    outstandingMm: v.number(),
    createdBy: v.id("users"),
    dispatchedBy: v.optional(v.id("users")),
    idempotencyKey: v.string(),
  })
    .index("by_source_status", ["sourceOutletId", "status"])
    .index("by_dest_status", ["destOutletId", "status"])
    .index("by_status", ["status"])
    .index("by_idempotency", ["idempotencyKey"]),

  /** mm = dispatched; outstanding = mm - receivedMm - returnedMm - writtenOffMm (same for cost). */
  transferLines: defineTable({
    transferId: v.id("transfers"),
    sourceKind,
    sourceLotId: v.id("stockLots"),
    sourcePieceId: v.optional(v.id("cutPieces")),
    articleId: v.id("articles"),
    supplierId: v.id("suppliers"),
    mm: v.number(),
    costPaisa: v.number(),
    receivedMm: v.number(),
    receivedCostPaisa: v.number(),
    returnedMm: v.number(),
    returnedCostPaisa: v.number(),
    writtenOffMm: v.number(),
    writtenOffCostPaisa: v.number(),
    destLotId: v.optional(v.id("stockLots")),
    destPieceId: v.optional(v.id("cutPieces")),
  }).index("by_transfer", ["transferId"]),

  transferEvents: defineTable({
    transferId: v.id("transfers"),
    type: v.string(), // created, dispatched, received, discrepancy, returned, written_off, cancelled
    businessDate: v.optional(v.string()),
    note: v.optional(v.string()),
    mm: v.optional(v.number()),
    actorId: v.id("users"),
    outletId: v.optional(v.id("outlets")),
    idempotencyKey: v.optional(v.string()),
  })
    .index("by_transfer", ["transferId"])
    .index("by_idempotency", ["idempotencyKey"]),

  // ---- Phase 2b: stitching (PLAN §6). Never touches stock. ----
  tailors: defineTable({
    code: v.string(), // TLR-0001
    name: v.string(),
    normalizedName: v.string(),
    phone: v.string(),
    phoneDigits: v.optional(v.string()),
    address: v.optional(v.string()),
    specialty: v.optional(v.string()),
    defaultRatePaisa: v.optional(v.number()),
    notes: v.optional(v.string()),
    status,
    createdBy: v.id("users"),
    createdByOutletId: v.optional(v.id("outlets")),
    searchText: v.string(),
  })
    .index("by_code", ["code"])
    .index("by_normalizedName", ["normalizedName"])
    .index("by_phoneDigits", ["phoneDigits"])
    .searchIndex("search", { searchField: "searchText", filterFields: ["status"] }),

  garments: defineTable({
    code: v.string(), // GRM-001
    name: v.string(),
    normalizedName: v.string(),
    status,
    createdBy: v.id("users"),
    createdByOutletId: v.optional(v.id("outlets")),
  }).index("by_normalizedName", ["normalizedName"]),

  stitchingOrders: defineTable({
    outletId: v.id("outlets"),
    code: v.string(), // STC-000001
    bookingDate: v.string(),
    customerName: v.string(),
    customerPhone: v.string(),
    customerPhoneDigits: v.optional(v.string()),
    // Retired fields (fabric source, return target, notes): only on orders booked before the garment-list form.
    sourceType: v.optional(v.union(v.literal("our_sale"), v.literal("own_fabric"))),
    ownFabric: v.optional(v.object({
      description: v.string(),
      mm: v.optional(v.number()),
      pieces: v.optional(v.number()),
      condition: v.optional(v.string()),
    })),
    promisedDate: v.string(),
    tailorReturnTarget: v.optional(v.string()),
    status: stitchStatus,
    customerChargePaisa: v.number(),
    currentAssignmentId: v.optional(v.id("stitchingAssignments")),
    deliveredDate: v.optional(v.string()),
    notes: v.optional(v.string()),
    createdBy: v.id("users"),
    idempotencyKey: v.string(),
  })
    .index("by_outlet_status", ["outletId", "status"])
    .index("by_outlet_booking", ["outletId", "bookingDate"])
    .index("by_booking", ["bookingDate"])
    .index("by_outlet_phone", ["outletId", "customerPhoneDigits"])
    .index("by_idempotency", ["idempotencyKey"]),

  stitchingItems: defineTable({
    orderId: v.id("stitchingOrders"),
    garmentId: v.optional(v.id("garments")), // missing on older orders
    garmentType: v.string(), // garment name at booking time
    qty: v.number(),
    measurements: v.optional(v.array(v.object({ name: v.string(), value: v.string() }))), // retired
    design: v.optional(v.string()),
    instructions: v.optional(v.string()),
  }).index("by_order", ["orderId"]),

  /** Meters of a posted sale line given to a stitching order. Released on cancel. */
  stitchingAllocations: defineTable({
    orderId: v.id("stitchingOrders"),
    outletId: v.id("outlets"),
    saleId: v.id("sales"),
    saleLineId: v.id("saleLines"),
    mm: v.number(),
    released: v.boolean(),
  })
    .index("by_order", ["orderId"])
    .index("by_saleLine", ["saleLineId"])
    .index("by_sale", ["saleId"]),

  stitchingAssignments: defineTable({
    orderId: v.id("stitchingOrders"),
    outletId: v.id("outlets"),
    tailorId: v.id("tailors"),
    feePaisa: v.number(),
    assignedDate: v.string(),
    handover: v.optional(v.object({ date: v.string(), qty: v.number(), condition: v.optional(v.string()) })),
    returned: v.optional(v.object({ date: v.string(), qty: v.number(), quality: v.optional(v.string()) })),
    status: v.union(v.literal("active"), v.literal("closed")),
    closeReason: v.optional(v.string()),
  })
    .index("by_order", ["orderId"])
    .index("by_tailor_status", ["tailorId", "status"])
    .index("by_tailor", ["tailorId"]),

  stitchingEvents: defineTable({
    orderId: v.id("stitchingOrders"),
    type: v.string(), // booked, assigned, reassigned, handover, ready, delivered, rework, cancelled, charges, dates, payment
    fromStatus: v.optional(stitchStatus),
    toStatus: v.optional(stitchStatus),
    note: v.optional(v.string()),
    actorId: v.id("users"),
  }).index("by_order", ["orderId"]),

  stitchingPayments: defineTable({
    orderId: v.id("stitchingOrders"),
    outletId: v.id("outlets"),
    direction: paymentDirection,
    assignmentId: v.optional(v.id("stitchingAssignments")), // tailor payments
    tailorId: v.optional(v.id("tailors")),
    amountPaisa: v.number(),
    businessDate: v.string(),
    method: paymentMethod,
    reference: v.optional(v.string()),
    actorId: v.id("users"),
    idempotencyKey: v.string(),
  })
    .index("by_order", ["orderId"])
    .index("by_assignment", ["assignmentId"])
    .index("by_outlet_date", ["outletId", "businessDate"])
    .index("by_idempotency", ["idempotencyKey"]),

  counters: defineTable({ name: v.string(), value: v.number() }).index("by_name", ["name"]),

  loginFailures: defineTable({
    deviceId: v.string(),
    at: v.number(),
  })
    .index("by_at", ["at"])
    .index("by_device_at", ["deviceId", "at"]),
});

import { ConvexError, v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { type MutationCtx, mutation, query } from "./_generated/server";
import { audit } from "./lib/audit";
import { nextCode } from "./lib/counters";
import { addMovement, assertBusinessDate, assertMm, assertPaisa, requireIdempotencyKey } from "./lib/ledger";
import { makeLookup } from "./lib/lookup";
import { type Scope, requireScope, scopeArgs } from "./lib/scope";
import { clean, required } from "./lib/text";

const MAX_LINES = 100;

/** Posts a multi-line purchase atomically: one lot + one movement per line. Idempotent by key. */
export const create = mutation({
  args: {
    ...scopeArgs,
    idempotencyKey: v.string(),
    businessDate: v.string(),
    supplierId: v.id("suppliers"),
    supplierInvoiceRef: v.optional(v.string()),
    notes: v.optional(v.string()),
    opening: v.optional(v.boolean()),
    lines: v.array(v.object({ articleId: v.id("articles"), mm: v.number(), amountPaisa: v.number(), supplierRollRef: v.optional(v.string()) })),
  },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "write");
    requireIdempotencyKey(args.idempotencyKey);
    const existing = await ctx.db.query("purchases").withIndex("by_idempotency", (q) => q.eq("idempotencyKey", args.idempotencyKey)).unique();
    if (existing) return { id: existing._id, code: existing.code };

    return postPurchase(ctx, scope, args);
  },
});


export const list = query({
  args: { ...scopeArgs, from: v.optional(v.string()), to: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "read");
    const from = args.from ?? "0000-00-00";
    const to = args.to ?? "9999-99-99";
    const rows = scope.outlet
      ? await ctx.db.query("purchases").withIndex("by_outlet_date", (q) => q.eq("outletId", scope.outlet!._id).gte("businessDate", from).lte("businessDate", to)).order("desc").take(300)
      : await ctx.db.query("purchases").withIndex("by_date", (q) => q.gte("businessDate", from).lte("businessDate", to)).order("desc").take(300);
    const get = makeLookup(ctx);
    return Promise.all(rows.map(async (p) => ({
      ...p,
      supplier: (await get(p.supplierId))?.name ?? "?",
      outlet: (await get(p.outletId))?.code ?? "?",
    })));
  },
});

export const get = query({
  args: { ...scopeArgs, id: v.id("purchases") },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "read");
    const p = await ctx.db.get(args.id);
    if (!p || (scope.outlet && p.outletId !== scope.outlet._id)) throw new ConvexError("NOT_FOUND");
    const get = makeLookup(ctx);
    const lines = await ctx.db.query("purchaseLines").withIndex("by_purchase", (q) => q.eq("purchaseId", p._id)).collect();
    return {
      ...p,
      supplier: await get(p.supplierId),
      outlet: await get(p.outletId),
      createdByName: (await get(p.createdBy))?.name ?? "?",
      lines: await Promise.all(lines.map(async (l) => {
        const lot = await get(l.lotId);
        const article = await get(l.articleId);
        return { ...l, lotCode: lot?.code, lotRemainingMm: lot?.remainingMm, lotStatus: lot?.status, articleCode: article?.code, articleName: article?.name };
      })),
    };
  },
});

/** Admin correction: reverses a purchase only if none of its stock has been sold, cut or moved. */
export const reverse = mutation({
  args: { ...scopeArgs, id: v.id("purchases"), reason: v.string() },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "write");
    if (scope.user.role !== "admin") throw new ConvexError("FORBIDDEN");
    const reason = required(args.reason, "Reason", 300);
    const p = await ctx.db.get(args.id);
    if (!p || p.outletId !== scope.outlet!._id) throw new ConvexError("NOT_FOUND");
    if (p.status === "reversed") throw new ConvexError("This purchase is already reversed.");

    const lines = await ctx.db.query("purchaseLines").withIndex("by_purchase", (q) => q.eq("purchaseId", p._id)).collect();
    const lots = await Promise.all(lines.map((l) => ctx.db.get(l.lotId)));
    for (const lot of lots) {
      if (!lot || lot.status !== "active" || lot.remainingMm !== lot.receivedMm) {
        throw new ConvexError(`Can't reverse: roll ${lot?.code ?? "?"} has already been sold, cut or moved. Reverse those first.`);
      }
    }
    for (const lot of lots as NonNullable<(typeof lots)[number]>[]) {
      await ctx.db.patch(lot._id, { remainingMm: 0, remainingCostPaisa: 0, status: "reversed" });
      await addMovement(ctx, {
        outletId: p.outletId, lot, type: "purchase_reversal", mm: -lot.remainingMm, costPaisa: -lot.remainingCostPaisa,
        businessDate: p.businessDate, sourceTable: "purchases", sourceId: p._id, actorId: scope.user._id,
      });
    }
    await ctx.db.patch(p._id, { status: "reversed", reversal: { by: scope.user._id, at: Date.now(), reason } });
    await audit(ctx, scope, { action: "purchase.reverse", entity: "purchases", entityId: p._id, before: { status: "posted" }, after: { status: "reversed" }, reason });
  },
});

type PostPurchaseInput = {
  idempotencyKey: string; businessDate: string; supplierId: Id<"suppliers">; supplierInvoiceRef?: string; notes?: string; opening?: boolean;
  lines: { articleId: Id<"articles">; mm: number; amountPaisa: number; supplierRollRef?: string }[];
  importBatchId?: Id<"importBatches">;
};
export async function postPurchase(ctx: MutationCtx, scope: Scope, args: PostPurchaseInput) {
  const outlet = scope.outlet!;
  assertBusinessDate(args.businessDate, "Purchase date");
  if (args.opening && scope.user.role !== "admin") throw new ConvexError("Only an admin can enter opening stock.");
  const supplier = await ctx.db.get(args.supplierId);
  if (!supplier) throw new ConvexError("Supplier not found.");
  if (supplier.status !== "active") throw new ConvexError(`Supplier ${supplier.code} is inactive.`);
  if (args.lines.length === 0) throw new ConvexError("Add at least one line.");
  if (args.lines.length > MAX_LINES) throw new ConvexError(`At most ${MAX_LINES} lines per purchase.`);

  let totalMm = 0;
  let totalPaisa = 0;
  for (const [i, l] of args.lines.entries()) {
    assertMm(l.mm, `Line ${i + 1} meters`);
    assertPaisa(l.amountPaisa, `Line ${i + 1} amount`);
    const article = await ctx.db.get(l.articleId);
    if (!article) throw new ConvexError(`Line ${i + 1}: article not found.`);
    if (article.status !== "active") throw new ConvexError(`Line ${i + 1}: article ${article.code} is inactive.`);
    totalMm += l.mm;
    totalPaisa += l.amountPaisa;
  }

  const code = await nextCode(ctx, "purchase", "PUR-", 6);
  const purchaseId = await ctx.db.insert("purchases", {
    outletId: outlet._id,
    code,
    businessDate: args.businessDate,
    supplierId: supplier._id,
    supplierInvoiceRef: clean(args.supplierInvoiceRef, 60),
    notes: clean(args.notes, 500),
    kind: args.opening ? "opening" : "purchase",
    status: "posted",
    totalMm,
    totalPaisa,
    lineCount: args.lines.length,
    createdBy: scope.user._id,
    idempotencyKey: args.idempotencyKey, importBatchId: args.importBatchId,
  });

  for (const l of args.lines) {
    const lotCode = await nextCode(ctx, "lot", "R-", 4);
    const lotId = await ctx.db.insert("stockLots", {
      outletId: outlet._id,
      code: lotCode,
      articleId: l.articleId,
      supplierId: supplier._id,
      receivedDate: args.businessDate,
      receivedMm: l.mm,
      receivedCostPaisa: l.amountPaisa,
      remainingMm: l.mm,
      remainingCostPaisa: l.amountPaisa,
      status: "active",
    });
    const lineId = await ctx.db.insert("purchaseLines", {
      purchaseId, outletId: outlet._id, articleId: l.articleId, supplierId: supplier._id,
      mm: l.mm, amountPaisa: l.amountPaisa, lotId, supplierRollRef: clean(l.supplierRollRef, 60),
    });
    await ctx.db.patch(lotId, { purchaseLineId: lineId });
    const lot = (await ctx.db.get(lotId))!;
    await addMovement(ctx, {
      outletId: outlet._id, lot, type: "purchase", mm: l.mm, costPaisa: l.amountPaisa,
      businessDate: args.businessDate, sourceTable: "purchases", sourceId: purchaseId, actorId: scope.user._id,
    });
  }

  await audit(ctx, scope, { action: "purchase.create", entity: "purchases", entityId: purchaseId, after: { code, totalMm, totalPaisa, lines: args.lines.length } });
  return { id: purchaseId, code };
}

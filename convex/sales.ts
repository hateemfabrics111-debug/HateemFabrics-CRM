import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { type MutationCtx, mutation, query } from "./_generated/server";
import { audit } from "./lib/audit";
import { nextCode } from "./lib/counters";
import { addMovement, assertBusinessDate, assertMm, assertPaisa, prorate, requireIdempotencyKey } from "./lib/ledger";
import { makeLookup } from "./lib/lookup";
import { type Scope, requireScope, scopeArgs } from "./lib/scope";
import { clean, required } from "./lib/text";
import { sourceKind } from "./schema";

const MAX_LINES = 100;

/**
 * Posts a sale atomically. Each line draws from one roll (regular) or one cut piece.
 * Convex mutations are serializable, so concurrent sales can never oversell a source.
 */
export const create = mutation({
  args: {
    ...scopeArgs,
    idempotencyKey: v.string(),
    businessDate: v.string(),
    externalRef: v.optional(v.string()),
    notes: v.optional(v.string()),
    lines: v.array(v.object({
      sourceKind,
      lotId: v.optional(v.id("stockLots")),
      pieceId: v.optional(v.id("cutPieces")),
      mm: v.number(),
      amountPaisa: v.number(),
    })),
  },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "write");
    requireIdempotencyKey(args.idempotencyKey);
    const existing = await ctx.db.query("sales").withIndex("by_idempotency", (q) => q.eq("idempotencyKey", args.idempotencyKey)).unique();
    if (existing) return { id: existing._id, code: existing.code };

    return postSale(ctx, scope, args);
  },
});


export const list = query({
  args: { ...scopeArgs, from: v.optional(v.string()), to: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "read");
    const from = args.from ?? "0000-00-00";
    const to = args.to ?? "9999-99-99";
    const rows = scope.outlet
      ? await ctx.db.query("sales").withIndex("by_outlet_date", (q) => q.eq("outletId", scope.outlet!._id).gte("businessDate", from).lte("businessDate", to)).order("desc").take(300)
      : await ctx.db.query("sales").withIndex("by_date", (q) => q.gte("businessDate", from).lte("businessDate", to)).order("desc").take(300);
    const get = makeLookup(ctx);
    return Promise.all(rows.map(async (s) => ({ ...s, outlet: (await get(s.outletId))?.code ?? "?" })));
  },
});

export const get = query({
  args: { ...scopeArgs, id: v.id("sales") },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "read");
    const s = await ctx.db.get(args.id);
    if (!s || (scope.outlet && s.outletId !== scope.outlet._id)) throw new ConvexError("NOT_FOUND");
    const get = makeLookup(ctx);
    const lines = await ctx.db.query("saleLines").withIndex("by_sale", (q) => q.eq("saleId", s._id)).collect();
    return {
      ...s,
      outlet: await get(s.outletId),
      createdByName: (await get(s.createdBy))?.name ?? "?",
      lines: await Promise.all(lines.map(async (l) => ({
        ...l,
        articleCode: (await get(l.articleId))?.code,
        articleName: (await get(l.articleId))?.name,
        supplierName: (await get(l.supplierId))?.name,
        lotCode: (await get(l.lotId))?.code,
        pieceCode: l.pieceId ? (await get(l.pieceId))?.code : undefined,
      }))),
    };
  },
});

/** Admin correction: puts the meters and their cost back on the original roll / piece. */
export const reverse = mutation({
  args: { ...scopeArgs, id: v.id("sales"), reason: v.string() },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "write");
    if (scope.user.role !== "admin") throw new ConvexError("FORBIDDEN");
    const reason = required(args.reason, "Reason", 300);
    const s = await ctx.db.get(args.id);
    if (!s || s.outletId !== scope.outlet!._id) throw new ConvexError("NOT_FOUND");
    if (s.status === "reversed") throw new ConvexError("This sale is already reversed.");
    const stitching = (await ctx.db.query("stitchingAllocations").withIndex("by_sale", (q) => q.eq("saleId", s._id)).collect()).filter((a) => !a.released);
    if (stitching.length) {
      const order = await ctx.db.get(stitching[0].orderId);
      throw new ConvexError(`Can't reverse: fabric from this sale is on stitching order ${order?.code ?? "?"}. Cancel that order first.`);
    }

    const lines = await ctx.db.query("saleLines").withIndex("by_sale", (q) => q.eq("saleId", s._id)).collect();
    for (const l of lines) {
      const lot = (await ctx.db.get(l.lotId))!;
      if (l.pieceId) {
        const piece = (await ctx.db.get(l.pieceId))!;
        await ctx.db.patch(piece._id, { remainingMm: piece.remainingMm + l.mm, remainingCostPaisa: piece.remainingCostPaisa + l.cogsPaisa, status: "active" });
      } else {
        const fresh = (await ctx.db.get(lot._id))!;
        await ctx.db.patch(lot._id, { remainingMm: fresh.remainingMm + l.mm, remainingCostPaisa: fresh.remainingCostPaisa + l.cogsPaisa, status: "active" });
      }
      await addMovement(ctx, {
        outletId: s.outletId, lot, pieceId: l.pieceId, type: "sale_reversal", mm: l.mm, costPaisa: l.cogsPaisa,
        businessDate: s.businessDate, sourceTable: "sales", sourceId: s._id, actorId: scope.user._id,
      });
    }
    await ctx.db.patch(s._id, { status: "reversed", reversal: { by: scope.user._id, at: Date.now(), reason } });
    await audit(ctx, scope, { action: "sale.reverse", entity: "sales", entityId: s._id, before: { status: "posted" }, after: { status: "reversed" }, reason });
  },
});

type PostSaleInput = {
  idempotencyKey: string; businessDate: string; externalRef?: string; notes?: string;
  lines: { sourceKind: "lot" | "piece"; lotId?: Id<"stockLots">; pieceId?: Id<"cutPieces">; mm: number; amountPaisa: number }[];
  importBatchId?: Id<"importBatches">;
};
export async function postSale(ctx: MutationCtx, scope: Scope, args: PostSaleInput) {
  const outlet = scope.outlet!;
  assertBusinessDate(args.businessDate, "Sale date");
  if (args.lines.length === 0) throw new ConvexError("Add at least one line.");
  if (args.lines.length > MAX_LINES) throw new ConvexError(`At most ${MAX_LINES} lines per sale.`);
  const externalRef = clean(args.externalRef, 60);
  if (externalRef) {
    const dup = await ctx.db.query("sales").withIndex("by_outlet_externalRef", (q) => q.eq("outletId", outlet._id).eq("externalRef", externalRef)).first();
    if (dup) throw new ConvexError(`Reference ${externalRef} is already used by ${dup.code}.`);
  }

  // Working copies so several lines can draw from the same source.
  type Src = { kind: "lot"; doc: Doc<"stockLots"> } | { kind: "piece"; doc: Doc<"cutPieces">; lot: Doc<"stockLots"> };
  const sources = new Map<string, Src>();
  const planned: { src: Src; mm: number; amountPaisa: number; cogsPaisa: number }[] = [];

  for (const [i, l] of args.lines.entries()) {
    const n = `Line ${i + 1}`;
    assertMm(l.mm, `${n} meters`);
    assertPaisa(l.amountPaisa, `${n} amount`);
    const id = l.sourceKind === "lot" ? l.lotId : l.pieceId;
    if (!id) throw new ConvexError(`${n}: choose a roll or cut piece.`);
    let src = sources.get(id);
    if (!src) {
      if (l.sourceKind === "lot") {
        const doc = await ctx.db.get(l.lotId!);
        if (!doc || doc.outletId !== outlet._id) throw new ConvexError(`${n}: roll not found in this outlet.`);
        src = { kind: "lot", doc: { ...doc } };
      } else {
        const doc = await ctx.db.get(l.pieceId!);
        if (!doc || doc.outletId !== outlet._id) throw new ConvexError(`${n}: cut piece not found in this outlet.`);
        src = { kind: "piece", doc: { ...doc }, lot: (await ctx.db.get(doc.lotId))! };
      }
      sources.set(id, src);
    }
    const d = src.doc;
    if (d.status !== "active" || d.remainingMm < l.mm) {
      throw new ConvexError(`${n}: only ${(d.remainingMm / 1000).toFixed(3)} m available in ${d.code}.`);
    }
    const cogsPaisa = prorate(d.remainingCostPaisa, l.mm, d.remainingMm);
    d.remainingMm -= l.mm;
    d.remainingCostPaisa -= cogsPaisa;
    if (d.remainingMm === 0) d.status = "depleted";
    planned.push({ src, mm: l.mm, amountPaisa: l.amountPaisa, cogsPaisa });
  }

  const totals = planned.reduce((t, p) => ({ mm: t.mm + p.mm, paisa: t.paisa + p.amountPaisa, cogs: t.cogs + p.cogsPaisa }), { mm: 0, paisa: 0, cogs: 0 });
  const code = await nextCode(ctx, "sale", "SAL-", 6);
  const saleId = await ctx.db.insert("sales", {
    outletId: outlet._id, code, businessDate: args.businessDate, externalRef, notes: clean(args.notes, 500),
    status: "posted", totalMm: totals.mm, totalPaisa: totals.paisa, totalCogsPaisa: totals.cogs,
    lineCount: planned.length, createdBy: scope.user._id, idempotencyKey: args.idempotencyKey, importBatchId: args.importBatchId,
  });

  for (const p of planned) {
    const lot = p.src.kind === "lot" ? p.src.doc : p.src.lot;
    const pieceId = p.src.kind === "piece" ? p.src.doc._id : undefined;
    await ctx.db.insert("saleLines", {
      saleId, outletId: outlet._id, sourceKind: p.src.kind, lotId: lot._id, pieceId,
      articleId: lot.articleId, supplierId: lot.supplierId, mm: p.mm, amountPaisa: p.amountPaisa, cogsPaisa: p.cogsPaisa,
    });
    await addMovement(ctx, {
      outletId: outlet._id, lot, pieceId, type: "sale", mm: -p.mm, costPaisa: -p.cogsPaisa,
      businessDate: args.businessDate, sourceTable: "sales", sourceId: saleId, actorId: scope.user._id,
    });
  }
  for (const src of sources.values()) {
    const { remainingMm, remainingCostPaisa, status } = src.doc;
    await ctx.db.patch(src.doc._id as Id<"stockLots"> & Id<"cutPieces">, { remainingMm, remainingCostPaisa, status });
  }

  await audit(ctx, scope, { action: "sale.create", entity: "sales", entityId: saleId, after: { code, ...totals } });
  return { id: saleId, code };
}

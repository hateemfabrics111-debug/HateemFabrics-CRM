import { ConvexError, v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { audit } from "./lib/audit";
import { nextCode } from "./lib/counters";
import { addMovement, assertBusinessDate, assertMm, prorate, requireIdempotencyKey } from "./lib/ledger";
import { makeLookup } from "./lib/lookup";
import { requireScope, scopeArgs, type Scope } from "./lib/scope";
import { clean } from "./lib/text";

async function activePieces(ctx: QueryCtx, scope: Scope) {
  return scope.outlet
    ? ctx.db.query("cutPieces").withIndex("by_outlet_status", (q) => q.eq("outletId", scope.outlet!._id).eq("status", "active")).collect()
    : ctx.db.query("cutPieces").withIndex("by_status", (q) => q.eq("status", "active")).collect();
}

/** Roll-level stock: rolls with regular meters left or with active cut pieces. */
export const lots = query({
  args: { ...scopeArgs, includeEmpty: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "read");
    const byStatus = (status: Doc<"stockLots">["status"]) =>
      scope.outlet
        ? ctx.db.query("stockLots").withIndex("by_outlet_status", (q) => q.eq("outletId", scope.outlet!._id).eq("status", status)).collect()
        : ctx.db.query("stockLots").withIndex("by_status", (q) => q.eq("status", status)).collect();

    const pieces = await activePieces(ctx, scope);
    const cut = new Map<string, { mm: number; cost: number; count: number }>();
    for (const p of pieces) {
      const c = cut.get(p.lotId) ?? { mm: 0, cost: 0, count: 0 };
      cut.set(p.lotId, { mm: c.mm + p.remainingMm, cost: c.cost + p.remainingCostPaisa, count: c.count + 1 });
    }
    const lots = new Map((await byStatus("active")).map((l) => [l._id as string, l]));
    const depleted = await byStatus("depleted");
    for (const l of depleted) if (args.includeEmpty || cut.has(l._id)) lots.set(l._id, l);

    const get = makeLookup(ctx);
    return Promise.all([...lots.values()].map(async (l) => {
      const article = await get(l.articleId);
      const supplier = await get(l.supplierId);
      const c = cut.get(l._id) ?? { mm: 0, cost: 0, count: 0 };
      return {
        _id: l._id, code: l.code, receivedDate: l.receivedDate, status: l.status,
        outletCode: (await get(l.outletId))?.code ?? "?",
        articleId: l.articleId, articleCode: article?.code ?? "?", articleName: article?.name ?? "?", fabricType: article?.fabricType,
        supplierId: l.supplierId, supplierCode: supplier?.code ?? "?", supplierName: supplier?.name ?? "?",
        receivedMm: l.receivedMm, regularMm: l.remainingMm, regularCostPaisa: l.remainingCostPaisa,
        cutMm: c.mm, cutCostPaisa: c.cost, cutCount: c.count,
      };
    })).then((rows) => rows.sort((a, b) => a.articleCode.localeCompare(b.articleCode) || a.code.localeCompare(b.code)));
  },
});

/** Ledger history for one roll and its cut pieces. */
export const movements = query({
  args: { ...scopeArgs, lotId: v.id("stockLots") },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "read");
    const lot = await ctx.db.get(args.lotId);
    if (!lot || (scope.outlet && lot.outletId !== scope.outlet._id)) throw new ConvexError("NOT_FOUND");
    const rows = await ctx.db.query("stockMovements").withIndex("by_lot", (q) => q.eq("lotId", lot._id)).collect();
    const get = makeLookup(ctx);
    return Promise.all(rows.map(async (m) => {
      const src = await ctx.db.get(m.sourceId as Doc<"stockMovements">["lotId"]).catch(() => null);
      return {
        _id: m._id, _creationTime: m._creationTime, type: m.type, kind: m.kind, mm: m.mm, costPaisa: m.costPaisa,
        businessDate: m.businessDate, actor: (await get(m.actorId))?.name ?? "?",
        pieceCode: m.pieceId ? (await get(m.pieceId))?.code : undefined,
        sourceCode: (src as { code?: string } | null)?.code,
      };
    }));
  },
});

/** Sellable sources for one article in the selected outlet. */
export const sources = query({
  args: { ...scopeArgs, articleId: v.id("articles") },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "read");
    if (!scope.outlet) return { lots: [], pieces: [] };
    const outletId = scope.outlet._id;
    const get = makeLookup(ctx);
    const lots = await ctx.db.query("stockLots").withIndex("by_outlet_article", (q) => q.eq("outletId", outletId).eq("articleId", args.articleId).eq("status", "active")).collect();
    const pieces = await ctx.db.query("cutPieces").withIndex("by_outlet_article", (q) => q.eq("outletId", outletId).eq("articleId", args.articleId).eq("status", "active")).collect();
    return {
      lots: await Promise.all(lots.map(async (l) => ({ _id: l._id, code: l.code, remainingMm: l.remainingMm, receivedDate: l.receivedDate, supplierName: (await get(l.supplierId))?.name ?? "?", supplierCode: (await get(l.supplierId))?.code ?? "?" }))),
      pieces: await Promise.all(pieces.map(async (p) => ({ _id: p._id, code: p.code, remainingMm: p.remainingMm, lotCode: (await get(p.lotId))?.code ?? "?", supplierName: (await get(p.supplierId))?.name ?? "?", supplierCode: (await get(p.supplierId))?.code ?? "?" }))),
    };
  },
});

/** Articles that have sellable stock in the selected outlet. */
export const sellableArticles = query({
  args: { ...scopeArgs },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "read");
    if (!scope.outlet) return [];
    const outletId = scope.outlet._id;
    const lots = await ctx.db.query("stockLots").withIndex("by_outlet_status", (q) => q.eq("outletId", outletId).eq("status", "active")).collect();
    const pieces = await activePieces(ctx, scope);
    const totals = new Map<string, { regularMm: number; cutMm: number }>();
    for (const l of lots) { const t = totals.get(l.articleId) ?? { regularMm: 0, cutMm: 0 }; t.regularMm += l.remainingMm; totals.set(l.articleId, t); }
    for (const p of pieces) { const t = totals.get(p.articleId) ?? { regularMm: 0, cutMm: 0 }; t.cutMm += p.remainingMm; totals.set(p.articleId, t); }
    const get = makeLookup(ctx);
    const rows = await Promise.all([...totals.entries()].map(async ([articleId, t]) => {
      const a = await get(articleId as Doc<"stockLots">["articleId"]);
      return { _id: a!._id, code: a!.code, name: a!.name, ...t };
    }));
    return rows.sort((a, b) => a.code.localeCompare(b.code));
  },
});

export const cutPieces = query({
  args: { ...scopeArgs, includeDepleted: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "read");
    let rows = await activePieces(ctx, scope);
    if (args.includeDepleted) {
      const dep = scope.outlet
        ? await ctx.db.query("cutPieces").withIndex("by_outlet_status", (q) => q.eq("outletId", scope.outlet!._id).eq("status", "depleted")).order("desc").take(200)
        : await ctx.db.query("cutPieces").withIndex("by_status", (q) => q.eq("status", "depleted")).order("desc").take(200);
      rows = [...rows, ...dep];
    }
    const get = makeLookup(ctx);
    return Promise.all(rows.map(async (p) => ({
      ...p,
      outletCode: (await get(p.outletId))?.code ?? "?",
      lotCode: (await get(p.lotId))?.code ?? "?",
      articleCode: (await get(p.articleId))?.code ?? "?",
      articleName: (await get(p.articleId))?.name ?? "?",
      supplierName: (await get(p.supplierId))?.name ?? "?",
    })));
  },
});

/** Moves meters from a roll's regular stock into one or more cut pieces. Cost and supplier carry over; totals unchanged. */
export const convertToCutPieces = mutation({
  args: {
    ...scopeArgs,
    idempotencyKey: v.string(),
    lotId: v.id("stockLots"),
    businessDate: v.string(),
    pieces: v.array(v.number()), // mm per physical piece
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "write");
    const outlet = scope.outlet!;
    requireIdempotencyKey(args.idempotencyKey);
    const existing = await ctx.db.query("cutConversions").withIndex("by_idempotency", (q) => q.eq("idempotencyKey", args.idempotencyKey)).unique();
    if (existing) return { id: existing._id, code: existing.code };

    assertBusinessDate(args.businessDate, "Conversion date");
    const lot = await ctx.db.get(args.lotId);
    if (!lot || lot.outletId !== outlet._id) throw new ConvexError("Roll not found in this outlet.");
    if (lot.status !== "active") throw new ConvexError(`Roll ${lot.code} has no regular stock left.`);
    if (args.pieces.length === 0 || args.pieces.length > 50) throw new ConvexError("Enter between 1 and 50 pieces.");
    args.pieces.forEach((mm, i) => assertMm(mm, `Piece ${i + 1} length`));
    const totalMm = args.pieces.reduce((a, b) => a + b, 0);
    if (totalMm > lot.remainingMm) throw new ConvexError(`Only ${(lot.remainingMm / 1000).toFixed(3)} m left on ${lot.code}.`);

    const totalCost = prorate(lot.remainingCostPaisa, totalMm, lot.remainingMm);
    const code = await nextCode(ctx, "cut", "CUT-", 5);
    const conversionId = await ctx.db.insert("cutConversions", {
      outletId: outlet._id, code, lotId: lot._id, businessDate: args.businessDate, totalMm, totalCostPaisa: totalCost,
      reason: clean(args.reason, 300), createdBy: scope.user._id, idempotencyKey: args.idempotencyKey,
    });

    const remainingMm = lot.remainingMm - totalMm;
    await ctx.db.patch(lot._id, { remainingMm, remainingCostPaisa: lot.remainingCostPaisa - totalCost, status: remainingMm === 0 ? "depleted" : "active" });
    const base = { outletId: outlet._id, lot, businessDate: args.businessDate, sourceTable: "cutConversions", sourceId: conversionId, actorId: scope.user._id };
    await addMovement(ctx, { ...base, type: "cut_out", mm: -totalMm, costPaisa: -totalCost });

    let mmLeft = totalMm;
    let costLeft = totalCost;
    const codes: string[] = [];
    for (const mm of args.pieces) {
      const cost = prorate(costLeft, mm, mmLeft);
      mmLeft -= mm;
      costLeft -= cost;
      const pieceCode = await nextCode(ctx, "piece", "CP-", 4);
      const pieceId = await ctx.db.insert("cutPieces", {
        outletId: outlet._id, code: pieceCode, conversionId, lotId: lot._id, articleId: lot.articleId, supplierId: lot.supplierId,
        conversionDate: args.businessDate, originalMm: mm, remainingMm: mm, remainingCostPaisa: cost, status: "active",
      });
      await addMovement(ctx, { ...base, pieceId, type: "cut_in", mm, costPaisa: cost });
      codes.push(pieceCode);
    }
    await audit(ctx, scope, { action: "cut.convert", entity: "stockLots", entityId: lot._id, after: { code, totalMm, pieces: codes } });
    return { id: conversionId, code, pieces: codes };
  },
});

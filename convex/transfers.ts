import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { audit } from "./lib/audit";
import { nextCode } from "./lib/counters";
import { addMovement, assertBusinessDate, assertMm, prorate, requireIdempotencyKey } from "./lib/ledger";
import { makeLookup } from "./lib/lookup";
import { requireScope, scopeArgs, type Scope } from "./lib/scope";
import { clean, required } from "./lib/text";
import { sourceKind, transferStatus } from "./schema";

type Transfer = Doc<"transfers">;
type Line = Doc<"transferLines">;
const MAX_LINES = 100;

const outstanding = (l: Line) => ({
  mm: l.mm - l.receivedMm - l.returnedMm - l.writtenOffMm,
  cost: l.costPaisa - l.receivedCostPaisa - l.returnedCostPaisa - l.writtenOffCostPaisa,
});

async function linesOf(ctx: QueryCtx, t: Transfer) {
  return ctx.db.query("transferLines").withIndex("by_transfer", (q) => q.eq("transferId", t._id)).collect();
}

/** Source or destination outlet (or admin All Outlets for reads). */
function canSee(scope: Scope, t: Transfer) {
  return !scope.outlet || scope.outlet._id === t.sourceOutletId || scope.outlet._id === t.destOutletId;
}

async function load(ctx: QueryCtx, scope: Scope, id: Id<"transfers">) {
  const t = await ctx.db.get(id);
  if (!t || !canSee(scope, t)) throw new ConvexError("NOT_FOUND");
  return t;
}

async function logEvent(ctx: MutationCtx, t: Transfer, scope: Scope, e: { type: string; businessDate?: string; note?: string; mm?: number; idempotencyKey?: string }) {
  await ctx.db.insert("transferEvents", { transferId: t._id, actorId: scope.user._id, outletId: scope.outlet?._id, ...e });
}

/** Recompute outstanding + status after a receipt/resolution. */
async function settle(ctx: MutationCtx, t: Transfer, discrepancy?: boolean) {
  const lines = await linesOf(ctx, t);
  const out = lines.reduce((s, l) => s + outstanding(l).mm, 0);
  const received = lines.reduce((s, l) => s + l.receivedMm, 0);
  const status: Transfer["status"] =
    out === 0 ? (received === 0 ? "cancelled" : "completed") : discrepancy || t.status === "discrepancy" ? "discrepancy" : "in_transit";
  await ctx.db.patch(t._id, { outstandingMm: out, status });
  return status;
}

// ---------- create / dispatch ----------

export const create = mutation({
  args: {
    ...scopeArgs,
    idempotencyKey: v.string(),
    destOutletId: v.id("outlets"),
    notes: v.optional(v.string()),
    lines: v.array(v.object({ sourceKind, lotId: v.optional(v.id("stockLots")), pieceId: v.optional(v.id("cutPieces")), mm: v.number() })),
    /** Dispatch immediately with this business date; omit to save a draft. */
    dispatchDate: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "write");
    const src = scope.outlet!;
    requireIdempotencyKey(args.idempotencyKey);
    const existing = await ctx.db.query("transfers").withIndex("by_idempotency", (q) => q.eq("idempotencyKey", args.idempotencyKey)).unique();
    if (existing) return { id: existing._id, code: existing.code };

    const dest = await ctx.db.get(args.destOutletId);
    if (!dest || dest.status !== "active") throw new ConvexError("Destination outlet is not active.");
    if (dest._id === src._id) throw new ConvexError("Source and destination must be different outlets.");
    if (args.lines.length === 0 || args.lines.length > MAX_LINES) throw new ConvexError(`Add between 1 and ${MAX_LINES} lines.`);

    const code = await nextCode(ctx, "transfer", "TRF-", 5);
    const transferId = await ctx.db.insert("transfers", {
      code, sourceOutletId: src._id, destOutletId: dest._id, status: "draft", notes: clean(args.notes, 500),
      totalMm: 0, outstandingMm: 0, createdBy: scope.user._id, idempotencyKey: args.idempotencyKey,
    });
    let total = 0;
    for (const [i, l] of args.lines.entries()) {
      assertMm(l.mm, `Line ${i + 1} meters`);
      const id = l.sourceKind === "lot" ? l.lotId : l.pieceId;
      if (!id) throw new ConvexError(`Line ${i + 1}: choose a roll or cut piece.`);
      const lot = l.sourceKind === "lot" ? await ctx.db.get(l.lotId!) : null;
      const piece = l.sourceKind === "piece" ? await ctx.db.get(l.pieceId!) : null;
      const doc = lot ?? piece;
      if (!doc || doc.outletId !== src._id) throw new ConvexError(`Line ${i + 1}: stock not found in this outlet.`);
      await ctx.db.insert("transferLines", {
        transferId, sourceKind: l.sourceKind, sourceLotId: lot?._id ?? piece!.lotId, sourcePieceId: piece?._id,
        articleId: doc.articleId, supplierId: doc.supplierId, mm: l.mm, costPaisa: 0,
        receivedMm: 0, receivedCostPaisa: 0, returnedMm: 0, returnedCostPaisa: 0, writtenOffMm: 0, writtenOffCostPaisa: 0,
      });
      total += l.mm;
    }
    await ctx.db.patch(transferId, { totalMm: total });
    const t = (await ctx.db.get(transferId))!;
    await logEvent(ctx, t, scope, { type: "created", note: `To ${dest.name}` });
    if (args.dispatchDate) await doDispatch(ctx, scope, t, args.dispatchDate);
    await audit(ctx, scope, { action: "transfer.create", entity: "transfers", entityId: transferId, after: { code, dest: dest.code, totalMm: total } });
    return { id: transferId, code };
  },
});

/** Draft → in transit. Validates and deducts source stock atomically (serializable = row lock). */
async function doDispatch(ctx: MutationCtx, scope: Scope, t: Transfer, date: string) {
  assertBusinessDate(date, "Dispatch date");
  const dest = await ctx.db.get(t.destOutletId);
  if (!dest || dest.status !== "active") throw new ConvexError("Destination outlet is not active.");
  const lines = await linesOf(ctx, t);
  // Working copies so several lines can draw from one source.
  const docs = new Map<string, Doc<"stockLots"> | Doc<"cutPieces">>();
  for (const l of lines) {
    const id = l.sourcePieceId ?? l.sourceLotId;
    let d = docs.get(id);
    if (!d) {
      const fresh = await ctx.db.get(id);
      if (!fresh) throw new ConvexError("Source stock no longer exists.");
      d = { ...fresh };
      docs.set(id, d);
    }
    if (d.status !== "active" || d.remainingMm < l.mm) {
      throw new ConvexError(`Only ${(d.remainingMm / 1000).toFixed(3)} m available in ${d.code}.`);
    }
    const cost = prorate(d.remainingCostPaisa, l.mm, d.remainingMm);
    d.remainingMm -= l.mm;
    d.remainingCostPaisa -= cost;
    if (d.remainingMm === 0) d.status = "depleted";
    await ctx.db.patch(l._id, { costPaisa: cost });
    const lot = (await ctx.db.get(l.sourceLotId))!;
    await addMovement(ctx, {
      outletId: t.sourceOutletId, lot, pieceId: l.sourcePieceId, type: "transfer_out", mm: -l.mm, costPaisa: -cost,
      businessDate: date, sourceTable: "transfers", sourceId: t._id, actorId: scope.user._id,
    });
  }
  for (const d of docs.values()) {
    await ctx.db.patch(d._id as Id<"stockLots"> & Id<"cutPieces">, { remainingMm: d.remainingMm, remainingCostPaisa: d.remainingCostPaisa, status: d.status });
  }
  await ctx.db.patch(t._id, { status: "in_transit", dispatchDate: date, dispatchedBy: scope.user._id, outstandingMm: t.totalMm });
  await logEvent(ctx, t, scope, { type: "dispatched", businessDate: date, mm: t.totalMm });
}

export const dispatch = mutation({
  args: { ...scopeArgs, id: v.id("transfers"), date: v.string() },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "write");
    const t = await load(ctx, scope, args.id);
    if (t.sourceOutletId !== scope.outlet!._id) throw new ConvexError("Only the sending outlet can dispatch.");
    if (t.status !== "draft") return; // repeat request: already dispatched, no duplicate movement
    await doDispatch(ctx, scope, t, args.date);
    await audit(ctx, scope, { action: "transfer.dispatch", entity: "transfers", entityId: t._id, after: { date: args.date } });
  },
});

export const cancelDraft = mutation({
  args: { ...scopeArgs, id: v.id("transfers") },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "write");
    const t = await load(ctx, scope, args.id);
    if (t.sourceOutletId !== scope.outlet!._id) throw new ConvexError("Only the sending outlet can cancel a draft.");
    if (t.status !== "draft") throw new ConvexError("Only drafts can be cancelled. An admin resolves dispatched transfers.");
    await ctx.db.patch(t._id, { status: "cancelled" });
    await logEvent(ctx, t, scope, { type: "cancelled" });
  },
});

// ---------- receive ----------

/** Destination accepts full or partial quantities. Unreceived meters stay in transit. Idempotent by key. */
export const receive = mutation({
  args: {
    ...scopeArgs, id: v.id("transfers"), idempotencyKey: v.string(), date: v.string(),
    lines: v.array(v.object({ lineId: v.id("transferLines"), mm: v.number() })),
    discrepancyNote: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "write");
    const t = await load(ctx, scope, args.id);
    requireIdempotencyKey(args.idempotencyKey);
    if (await ctx.db.query("transferEvents").withIndex("by_idempotency", (q) => q.eq("idempotencyKey", args.idempotencyKey)).first()) return t.status;
    if (t.destOutletId !== scope.outlet!._id) throw new ConvexError("Only the receiving outlet can receive.");
    if (t.status !== "in_transit" && t.status !== "discrepancy") throw new ConvexError(`Transfer is ${t.status.replace("_", " ")}.`);
    assertBusinessDate(args.date, "Receipt date");
    if (t.dispatchDate && args.date < t.dispatchDate) throw new ConvexError("Receipt date can't be before the dispatch date.");
    const note = clean(args.discrepancyNote, 500);

    let receivedTotal = 0;
    for (const r of args.lines) {
      if (r.mm === 0) continue;
      assertMm(r.mm, "Received meters");
      const l = await ctx.db.get(r.lineId);
      if (!l || l.transferId !== t._id) throw new ConvexError("Line not on this transfer.");
      const out = outstanding(l);
      if (r.mm > out.mm) throw new ConvexError(`Only ${(out.mm / 1000).toFixed(3)} m outstanding on that line.`);
      const cost = prorate(out.cost, r.mm, out.mm);
      const srcLot = (await ctx.db.get(l.sourceLotId))!;

      // Child lot at destination (one per line; later partial receipts add to it).
      let destLot = l.destLotId ? await ctx.db.get(l.destLotId) : null;
      if (!destLot) {
        const destLotId = await ctx.db.insert("stockLots", {
          outletId: t.destOutletId, code: await nextCode(ctx, "lot", "R-", 4), articleId: l.articleId, supplierId: l.supplierId,
          parentLotId: srcLot._id, transferLineId: l._id, receivedDate: args.date,
          receivedMm: 0, receivedCostPaisa: 0, remainingMm: 0, remainingCostPaisa: 0, status: "depleted",
        });
        destLot = (await ctx.db.get(destLotId))!;
        await ctx.db.patch(l._id, { destLotId });
      }

      if (l.sourceKind === "lot") {
        await ctx.db.patch(destLot._id, {
          receivedMm: destLot.receivedMm + r.mm, receivedCostPaisa: destLot.receivedCostPaisa + cost,
          remainingMm: destLot.remainingMm + r.mm, remainingCostPaisa: destLot.remainingCostPaisa + cost, status: "active",
        });
        await addMovement(ctx, {
          outletId: t.destOutletId, lot: destLot, type: "transfer_in", mm: r.mm, costPaisa: cost,
          businessDate: args.date, sourceTable: "transfers", sourceId: t._id, actorId: scope.user._id,
        });
      } else {
        // A cut piece stays a cut piece; anchored to the child lot for traceability.
        let piece = l.destPieceId ? await ctx.db.get(l.destPieceId) : null;
        if (!piece) {
          const src = (await ctx.db.get(l.sourcePieceId!))!;
          const pieceId = await ctx.db.insert("cutPieces", {
            outletId: t.destOutletId, code: await nextCode(ctx, "piece", "CP-", 4), parentPieceId: src._id, transferLineId: l._id,
            lotId: destLot._id, articleId: l.articleId, supplierId: l.supplierId, conversionDate: args.date,
            originalMm: 0, remainingMm: 0, remainingCostPaisa: 0, status: "active",
          });
          piece = (await ctx.db.get(pieceId))!;
          await ctx.db.patch(l._id, { destPieceId: pieceId });
        }
        await ctx.db.patch(piece._id, { originalMm: piece.originalMm + r.mm, remainingMm: piece.remainingMm + r.mm, remainingCostPaisa: piece.remainingCostPaisa + cost, status: "active" });
        await addMovement(ctx, {
          outletId: t.destOutletId, lot: destLot, pieceId: piece._id, type: "transfer_in", mm: r.mm, costPaisa: cost,
          businessDate: args.date, sourceTable: "transfers", sourceId: t._id, actorId: scope.user._id,
        });
      }
      await ctx.db.patch(l._id, { receivedMm: l.receivedMm + r.mm, receivedCostPaisa: l.receivedCostPaisa + cost });
      receivedTotal += r.mm;
    }
    if (receivedTotal === 0 && !note) throw new ConvexError("Enter received meters, or report a discrepancy.");

    await logEvent(ctx, t, scope, { type: "received", businessDate: args.date, mm: receivedTotal, idempotencyKey: args.idempotencyKey });
    if (note) await logEvent(ctx, t, scope, { type: "discrepancy", businessDate: args.date, note });
    await ctx.db.patch(t._id, { lastReceiptDate: args.date });
    const status = await settle(ctx, (await ctx.db.get(t._id))!, !!note);
    await audit(ctx, scope, { action: "transfer.receive", entity: "transfers", entityId: t._id, after: { receivedMm: receivedTotal, status, note } });
    return status;
  },
});

// ---------- admin resolution ----------

/** Admin: send outstanding meters back to the source roll/piece, or write them off (lost/damaged). */
export const resolve = mutation({
  args: {
    ...scopeArgs, id: v.id("transfers"), lineId: v.id("transferLines"), action: v.union(v.literal("return"), v.literal("write_off")),
    mm: v.number(), date: v.string(), reason: v.string(),
  },
  handler: async (ctx, args) => {
    // Either outlet's staff (or an admin with one of them selected) settles a shortfall; load() rejects anyone else.
    const scope = await requireScope(ctx, args.token, args.outletId, "write");
    const t = await load(ctx, scope, args.id);
    if (t.status !== "in_transit" && t.status !== "discrepancy") throw new ConvexError(`Transfer is ${t.status.replace("_", " ")}.`);
    const reason = required(args.reason, "Reason", 300);
    assertBusinessDate(args.date, "Date");
    assertMm(args.mm, "Meters");
    const l = await ctx.db.get(args.lineId);
    if (!l || l.transferId !== t._id) throw new ConvexError("Line not on this transfer.");
    const out = outstanding(l);
    if (args.mm > out.mm) throw new ConvexError(`Only ${(out.mm / 1000).toFixed(3)} m outstanding on that line.`);
    const cost = prorate(out.cost, args.mm, out.mm);

    if (args.action === "return") {
      const lot = (await ctx.db.get(l.sourceLotId))!;
      if (l.sourcePieceId) {
        const p = (await ctx.db.get(l.sourcePieceId))!;
        await ctx.db.patch(p._id, { remainingMm: p.remainingMm + args.mm, remainingCostPaisa: p.remainingCostPaisa + cost, status: "active" });
      } else {
        await ctx.db.patch(lot._id, { remainingMm: lot.remainingMm + args.mm, remainingCostPaisa: lot.remainingCostPaisa + cost, status: "active" });
      }
      await addMovement(ctx, {
        outletId: t.sourceOutletId, lot, pieceId: l.sourcePieceId, type: "transfer_return", mm: args.mm, costPaisa: cost,
        businessDate: args.date, sourceTable: "transfers", sourceId: t._id, actorId: scope.user._id,
      });
      await ctx.db.patch(l._id, { returnedMm: l.returnedMm + args.mm, returnedCostPaisa: l.returnedCostPaisa + cost });
    } else {
      await ctx.db.patch(l._id, { writtenOffMm: l.writtenOffMm + args.mm, writtenOffCostPaisa: l.writtenOffCostPaisa + cost });
    }
    await logEvent(ctx, t, scope, { type: args.action === "return" ? "returned" : "written_off", businessDate: args.date, mm: args.mm, note: reason });
    const status = await settle(ctx, t);
    await audit(ctx, scope, { action: `transfer.${args.action}`, entity: "transfers", entityId: t._id, after: { lineId: l._id, mm: args.mm, cost, status }, reason });
    return status;
  },
});

// ---------- queries ----------

export const destinations = query({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    await requireScope(ctx, args.token, null, "read");
    const all = await ctx.db.query("outlets").collect();
    return all.filter((o) => o.status === "active").map((o) => ({ _id: o._id, code: o.code, name: o.name }));
  },
});

export const list = query({
  args: { ...scopeArgs, direction: v.optional(v.union(v.literal("in"), v.literal("out"))), status: v.optional(transferStatus) },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "read");
    let rows: Transfer[];
    if (!scope.outlet) {
      rows = await ctx.db.query("transfers").order("desc").take(300);
    } else {
      const id = scope.outlet._id;
      const out = args.direction === "in" ? [] : await ctx.db.query("transfers").withIndex("by_source_status", (q) => q.eq("sourceOutletId", id)).order("desc").take(300);
      const inc = args.direction === "out" ? [] : (await ctx.db.query("transfers").withIndex("by_dest_status", (q) => q.eq("destOutletId", id)).order("desc").take(300)).filter((t) => t.status !== "draft");
      rows = [...out, ...inc].sort((a, b) => b._creationTime - a._creationTime);
    }
    if (args.status) rows = rows.filter((r) => r.status === args.status);
    const get = makeLookup(ctx);
    return Promise.all(rows.map(async (t) => ({
      ...t,
      source: (await get(t.sourceOutletId))?.name ?? "?",
      dest: (await get(t.destOutletId))?.name ?? "?",
      direction: !scope.outlet ? null : t.sourceOutletId === scope.outlet._id ? ("out" as const) : ("in" as const),
    })));
  },
});

export const get = query({
  args: { ...scopeArgs, id: v.id("transfers") },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "read");
    const t = await load(ctx, scope, args.id);
    if (t.status === "draft" && scope.outlet && scope.outlet._id !== t.sourceOutletId) throw new ConvexError("NOT_FOUND");
    const get = makeLookup(ctx);
    const lines = await linesOf(ctx, t);
    const events = await ctx.db.query("transferEvents").withIndex("by_transfer", (q) => q.eq("transferId", t._id)).collect();
    return {
      ...t,
      source: await get(t.sourceOutletId),
      dest: await get(t.destOutletId),
      lines: await Promise.all(lines.map(async (l) => ({
        ...l,
        outstandingMm: outstanding(l).mm,
        articleCode: (await get(l.articleId))?.code, articleName: (await get(l.articleId))?.name, supplierName: (await get(l.supplierId))?.name,
        sourceCode: l.sourcePieceId ? (await get(l.sourcePieceId))?.code : (await get(l.sourceLotId))?.code,
        destCode: l.destPieceId ? (await get(l.destPieceId))?.code : l.destLotId ? (await get(l.destLotId))?.code : undefined,
      }))),
      events: await Promise.all(events.map(async (e) => ({ ...e, actor: (await get(e.actorId))?.name ?? "?" }))),
    };
  },
});

/** In-transit meters and cost. Outlet view: outgoing + incoming; All Outlets: company transit (counted once). */
export const transit = query({
  args: { ...scopeArgs },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "read");
    const open = [
      ...(await ctx.db.query("transfers").withIndex("by_status", (q) => q.eq("status", "in_transit")).collect()),
      ...(await ctx.db.query("transfers").withIndex("by_status", (q) => q.eq("status", "discrepancy")).collect()),
    ];
    const res = { outgoingMm: 0, outgoingCostPaisa: 0, incomingMm: 0, incomingCostPaisa: 0, totalMm: 0, totalCostPaisa: 0 };
    for (const t of open) {
      if (!canSee(scope, t)) continue;
      for (const l of await linesOf(ctx, t)) {
        const o = outstanding(l);
        res.totalMm += o.mm;
        res.totalCostPaisa += o.cost;
        if (scope.outlet?._id === t.sourceOutletId) { res.outgoingMm += o.mm; res.outgoingCostPaisa += o.cost; }
        if (scope.outlet?._id === t.destOutletId) { res.incomingMm += o.mm; res.incomingCostPaisa += o.cost; }
      }
    }
    return res;
  },
});

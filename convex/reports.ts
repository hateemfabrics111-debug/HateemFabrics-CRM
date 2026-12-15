import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { type QueryCtx, query } from "./_generated/server";
import { todayKarachi } from "./lib/ledger";
import { makeLookup } from "./lib/lookup";
import { type Scope, requireScope, scopeArgs } from "./lib/scope";
import { OPEN, balances } from "./stitching";

/** Reports read whole ranges; past this they ask for a narrower period instead of truncating silently. */
const MAX_RECORDS = 4000;
const range = { from: v.string(), to: v.string() };

function checkRange(from: string, to: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new ConvexError("Pick a valid date range.");
  if (from > to) throw new ConvexError("The start date is after the end date.");
}

async function datedRows<T extends "sales" | "purchases">(ctx: QueryCtx, scope: Scope, table: T, from: string, to: string) {
  const t = table as "sales"; // both tables share by_outlet_date/by_date on businessDate
  const q = scope.outlet
    ? ctx.db.query(t).withIndex("by_outlet_date", (q) => q.eq("outletId", scope.outlet!._id).gte("businessDate", from).lte("businessDate", to))
    : ctx.db.query(t).withIndex("by_date", (q) => q.gte("businessDate", from).lte("businessDate", to));
  const rows = (await q.take(MAX_RECORDS + 1)) as unknown as Doc<T>[];
  if (rows.length > MAX_RECORDS) throw new ConvexError(`More than ${MAX_RECORDS} records in this period. Pick a shorter range.`);
  return rows;
}

async function activeStock(ctx: QueryCtx, scope: Scope) {
  const lots = scope.outlet
    ? await ctx.db.query("stockLots").withIndex("by_outlet_status", (q) => q.eq("outletId", scope.outlet!._id).eq("status", "active")).collect()
    : await ctx.db.query("stockLots").withIndex("by_status", (q) => q.eq("status", "active")).collect();
  const pieces = scope.outlet
    ? await ctx.db.query("cutPieces").withIndex("by_outlet_status", (q) => q.eq("outletId", scope.outlet!._id).eq("status", "active")).collect()
    : await ctx.db.query("cutPieces").withIndex("by_status", (q) => q.eq("status", "active")).collect();
  return { lots, pieces };
}

export const sales = query({
  args: { ...scopeArgs, ...range },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "read");
    checkRange(args.from, args.to);
    const rows = await datedRows(ctx, scope, "sales", args.from, args.to);
    const get = makeLookup(ctx);
    const byArticle = new Map<string, { code: string; name: string; mm: number; paisa: number; cogs: number }>();
    const out = [];
    for (const s of rows.sort((a, b) => a.businessDate.localeCompare(b.businessDate) || a.code.localeCompare(b.code))) {
      out.push({ _id: s._id, date: s.businessDate, code: s.code, outlet: (await get(s.outletId))?.code ?? "?", ref: s.externalRef ?? "", status: s.status, mm: s.totalMm, paisa: s.totalPaisa, cogs: s.totalCogsPaisa });
      if (s.status !== "posted") continue;
      for (const l of await ctx.db.query("saleLines").withIndex("by_sale", (q) => q.eq("saleId", s._id)).collect()) {
        const a = await get(l.articleId);
        const e = byArticle.get(l.articleId) ?? { code: a?.code ?? "?", name: a?.name ?? "?", mm: 0, paisa: 0, cogs: 0 };
        e.mm += l.mm; e.paisa += l.amountPaisa; e.cogs += l.cogsPaisa;
        byArticle.set(l.articleId, e);
      }
    }
    const posted = out.filter((r) => r.status === "posted");
    return {
      rows: out,
      byArticle: [...byArticle.values()].sort((a, b) => b.paisa - a.paisa),
      totals: { count: posted.length, mm: sum(posted, "mm"), paisa: sum(posted, "paisa"), cogs: sum(posted, "cogs"), reversed: out.length - posted.length },
    };
  },
});

export const purchases = query({
  args: { ...scopeArgs, ...range },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "read");
    checkRange(args.from, args.to);
    // Opening stock is not a purchase (PLAN review #9); it shows in stock, not here.
    const rows = (await datedRows(ctx, scope, "purchases", args.from, args.to)).filter((p) => p.kind === "purchase");
    const get = makeLookup(ctx);
    const out = [];
    const bySupplier = new Map<string, { code: string; name: string; count: number; mm: number; paisa: number }>();
    for (const p of rows.sort((a, b) => a.businessDate.localeCompare(b.businessDate) || a.code.localeCompare(b.code))) {
      const s = await get(p.supplierId);
      out.push({ _id: p._id, date: p.businessDate, code: p.code, outlet: (await get(p.outletId))?.code ?? "?", supplier: s?.name ?? "?", invoice: p.supplierInvoiceRef ?? "", kind: p.kind, status: p.status, mm: p.totalMm, paisa: p.totalPaisa });
      if (p.status !== "posted") continue;
      const e = bySupplier.get(p.supplierId) ?? { code: s?.code ?? "?", name: s?.name ?? "?", count: 0, mm: 0, paisa: 0 };
      e.count++; e.mm += p.totalMm; e.paisa += p.totalPaisa;
      bySupplier.set(p.supplierId, e);
    }
    const posted = out.filter((r) => r.status === "posted");
    return {
      rows: out,
      bySupplier: [...bySupplier.values()].sort((a, b) => b.paisa - a.paisa),
      totals: { count: posted.length, mm: sum(posted, "mm"), paisa: sum(posted, "paisa"), reversed: out.length - posted.length },
    };
  },
});

/** Current stock by article (regular + cut), at cost. */
export const stock = query({
  args: { ...scopeArgs },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "read");
    const { lots, pieces } = await activeStock(ctx, scope);
    const get = makeLookup(ctx);
    const m = new Map<string, { code: string; name: string; fabricType: string; rolls: number; regularMm: number; cutMm: number; costPaisa: number }>();
    const row = async (id: Id<"articles">) => {
      let e = m.get(id);
      if (!e) {
        const a = await get(id);
        m.set(id, (e = { code: a?.code ?? "?", name: a?.name ?? "?", fabricType: a?.fabricType ?? "", rolls: 0, regularMm: 0, cutMm: 0, costPaisa: 0 }));
      }
      return e;
    };
    for (const l of lots) {
      if (!l.remainingMm) continue;
      const e = await row(l.articleId);
      e.rolls++; e.regularMm += l.remainingMm; e.costPaisa += l.remainingCostPaisa;
    }
    for (const p of pieces) {
      const e = await row(p.articleId);
      e.cutMm += p.remainingMm; e.costPaisa += p.remainingCostPaisa;
    }
    const rows = [...m.values()].sort((a, b) => a.code.localeCompare(b.code));
    return { rows, totals: { rolls: sum(rows, "rolls"), regularMm: sum(rows, "regularMm"), cutMm: sum(rows, "cutMm"), costPaisa: sum(rows, "costPaisa") } };
  },
});

/** Per tailor: work assigned and paid in the period, plus what is owed now (all time). */
export const tailorSettlement = query({
  args: { ...scopeArgs, ...range },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "read");
    checkRange(args.from, args.to);
    const tailors = await ctx.db.query("tailors").collect();
    const out = [];
    for (const t of tailors) {
      const as = (await ctx.db.query("stitchingAssignments").withIndex("by_tailor", (q) => q.eq("tailorId", t._id)).collect())
        .filter((a) => !scope.outlet || a.outletId === scope.outlet._id);
      if (!as.length) continue;
      let fees = 0, paid = 0, periodFees = 0, periodPaid = 0, periodJobs = 0, open = 0;
      const seen = new Set<string>();
      for (const a of as) {
        fees += a.feePaisa;
        if (a.status === "active") open++;
        if (a.assignedDate >= args.from && a.assignedDate <= args.to) { periodJobs++; periodFees += a.feePaisa; }
        if (seen.has(a.orderId)) continue;
        seen.add(a.orderId);
        for (const p of await ctx.db.query("stitchingPayments").withIndex("by_order", (q) => q.eq("orderId", a.orderId)).collect()) {
          if (p.tailorId !== t._id || !p.direction.startsWith("tailor")) continue;
          const amt = p.direction === "tailor_payout" ? p.amountPaisa : -p.amountPaisa;
          paid += amt;
          if (p.businessDate >= args.from && p.businessDate <= args.to) periodPaid += amt;
        }
      }
      out.push({ code: t.code, name: t.name, phone: t.phone ?? "", openJobs: open, periodJobs, periodFees, periodPaid, payable: fees - paid });
    }
    out.sort((a, b) => b.payable - a.payable || a.code.localeCompare(b.code));
    return { rows: out, totals: { periodJobs: sum(out, "periodJobs"), periodFees: sum(out, "periodFees"), periodPaid: sum(out, "periodPaid"), payable: sum(out, "payable") } };
  },
});

/** Dashboard KPIs for the current scope. */
export const dashboard = query({
  args: { ...scopeArgs },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "read");
    const today = todayKarachi();
    const monthStart = `${today.slice(0, 8)}01`;
    const start14 = shiftDate(today, -13);
    const from = start14 < monthStart ? start14 : monthStart;

    const sales = (await datedRows(ctx, scope, "sales", from, today)).filter((s) => s.status === "posted");
    const purchases = (await datedRows(ctx, scope, "purchases", monthStart, today)).filter((p) => p.status === "posted" && p.kind === "purchase");
    const mtd = sales.filter((s) => s.businessDate >= monthStart);
    const td = sales.filter((s) => s.businessDate === today);
    const days = Array.from({ length: 14 }, (_, i) => {
      const d = shiftDate(start14, i);
      const ss = sales.filter((s) => s.businessDate === d);
      return { date: d, paisa: sum(ss, "totalPaisa"), mm: sum(ss, "totalMm") };
    });

    const { lots, pieces } = await activeStock(ctx, scope);

    const orders = scope.outlet
      ? await ctx.db.query("stitchingOrders").withIndex("by_outlet_booking", (q) => q.eq("outletId", scope.outlet!._id)).collect()
      : await ctx.db.query("stitchingOrders").collect();
    const st = { booked: 0, inProgress: 0, ready: 0, dueToday: 0, overdue: 0, deliveredMtd: 0, receivable: 0, payable: 0, chargesMtd: 0, feesMtd: 0 };
    for (const o of orders) {
      const open = OPEN.includes(o.status);
      if (o.status === "booked") st.booked++;
      if (o.status === "assigned" || o.status === "with_tailor") st.inProgress++;
      if (o.status === "ready") st.ready++;
      if (open && o.promisedDate === today) st.dueToday++;
      if (open && o.promisedDate < today) st.overdue++;
      if (o.status === "delivered" && (o.deliveredDate ?? "") >= monthStart) st.deliveredMtd++;
      const recentBooking = o.bookingDate >= monthStart;
      if (!open && o.status !== "delivered" && !recentBooking) continue; // cancelled & old: no balances to show
      const b = await balances(ctx, o);
      if (o.status !== "cancelled") st.receivable += Math.max(0, b.customerBalance);
      st.payable += Math.max(0, b.tailorPayable);
      if (recentBooking && o.status !== "cancelled") { st.chargesMtd += b.customerCharge; st.feesMtd += b.tailorFee; }
    }

    return {
      today,
      sales: {
        todayCount: td.length, todayPaisa: sum(td, "totalPaisa"), todayMm: sum(td, "totalMm"),
        mtdCount: mtd.length, mtdPaisa: sum(mtd, "totalPaisa"), mtdMm: sum(mtd, "totalMm"), mtdCogs: sum(mtd, "totalCogsPaisa"),
      },
      purchases: { mtdCount: purchases.length, mtdPaisa: sum(purchases, "totalPaisa"), mtdMm: sum(purchases, "totalMm") },
      stock: {
        rolls: lots.filter((l) => l.remainingMm > 0).length,
        regularMm: sum(lots, "remainingMm"), cutMm: sum(pieces, "remainingMm"),
        costPaisa: sum(lots, "remainingCostPaisa") + sum(pieces, "remainingCostPaisa"),
      },
      days,
      stitching: st,
    };
  },
});

function sum<T>(rows: T[], key: { [K in keyof T]: T[K] extends number ? K : never }[keyof T]) {
  return rows.reduce((t, r) => t + (r[key] as number), 0);
}

function shiftDate(d: string, days: number) {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + days);
  return t.toISOString().slice(0, 10);
}

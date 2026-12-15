import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { type MutationCtx, type QueryCtx, mutation, query } from "./_generated/server";
import { audit } from "./lib/audit";
import { nextCode } from "./lib/counters";
import { prorate, requireIdempotencyKey, todayKarachi } from "./lib/ledger";
import { makeLookup } from "./lib/lookup";
import { type Scope, requireScope, scopeArgs } from "./lib/scope";
import { postPurchase } from "./purchases";
import { postSale } from "./sales";

/** One mutation commits the whole file (Convex: 16k writes/txn). Bigger files must be split. */
export const MAX_ROWS = 1500;
const MAX_LINES = 100;
const MAX_ISSUES = 200;

/** opening = opening stock (admin only): same columns as purchases, posted as kind "opening". */
const kind = v.union(v.literal("purchases"), v.literal("opening"), v.literal("sales"));
/** Cells arrive as trimmed strings; the client only normalizes dates to YYYY-MM-DD. */
const row = v.object({
  row: v.number(),
  date: v.string(),
  ref: v.string(), // purchases: supplier invoice · sales: sale reference
  supplier: v.string(), // purchases: required · sales: optional (limit FIFO to that supplier's rolls)
  article: v.string(),
  meters: v.string(),
  amount: v.string(),
  rollRef: v.string(),
  notes: v.string(),
});
type Row = typeof row.type;
type Kind = typeof kind.type;
type Issue = { row: number; message: string };

type PurchaseGroup = {
  label: string; date: string; supplierId: Id<"suppliers">; invoice: string; notes: string;
  lines: { articleId: Id<"articles">; mm: number; amountPaisa: number; supplierRollRef?: string }[];
};
type SaleGroup = {
  label: string; date: string; ref: string; notes: string;
  lines: { sourceKind: "lot"; lotId: Id<"stockLots">; mm: number; amountPaisa: number }[];
};

function parseMm(s: string): number | null {
  const t = s.replace(/,/g, "");
  if (!/^\d+(\.\d{1,3})?$/.test(t)) return null;
  const [i, f = ""] = t.split(".");
  const mm = Number(i) * 1000 + Number(f.padEnd(3, "0"));
  return mm > 0 && Number.isSafeInteger(mm) ? mm : null;
}

function parsePaisa(s: string): number | null {
  const t = s.replace(/,/g, "").replace(/^(pkr|rs\.?)\s*/i, "");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const [i, f = ""] = t.split(".");
  const p = Number(i) * 100 + Number(f.padEnd(2, "0"));
  return Number.isSafeInteger(p) ? p : null;
}

function dateIssue(d: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`))) return "Date is not valid (use YYYY-MM-DD).";
  if (d > todayKarachi()) return "Date can't be in the future.";
  return null;
}

async function byCode<T extends "suppliers" | "articles">(ctx: QueryCtx, table: T, cache: Map<string, Doc<T> | null>, code: string) {
  const key = code.toUpperCase();
  if (!cache.has(key)) {
    const doc = await ctx.db.query(table).withIndex("by_code", (q) => q.eq("code", key as never)).unique();
    cache.set(key, (doc as Doc<T> | null) ?? null);
  }
  return cache.get(key)!;
}

/** Validates every row and builds the records to post. Sales take meters FIFO from regular rolls (oldest first). */
async function plan(ctx: QueryCtx, scope: Scope, k: Kind, rows: Row[]) {
  const outlet = scope.outlet!;
  const issues: Issue[] = [];
  const bad = (r: Row, message: string) => issues.push({ row: r.row, message });
  if (rows.length === 0) throw new ConvexError("The file has no data rows.");
  if (rows.length > MAX_ROWS) throw new ConvexError(`At most ${MAX_ROWS} rows per file. Split the file and import each part.`);

  const suppliers = new Map<string, Doc<"suppliers"> | null>();
  const articles = new Map<string, Doc<"articles"> | null>();
  let totalMm = 0;
  let totalPaisa = 0;

  if (k === "opening" && scope.user.role !== "admin") throw new ConvexError("Only an admin can import opening stock.");

  if (k !== "sales") {
    const groups = new Map<string, PurchaseGroup>();
    for (const r of rows) {
      const n = issues.length;
      const di = dateIssue(r.date);
      if (di) bad(r, di);
      const s = r.supplier ? await byCode(ctx, "suppliers", suppliers, r.supplier) : null;
      if (!r.supplier) bad(r, "Supplier code is required.");
      else if (!s) bad(r, `Supplier ${r.supplier} not found.`);
      else if (s.status !== "active") bad(r, `Supplier ${s.code} is inactive.`);
      const a = r.article ? await byCode(ctx, "articles", articles, r.article) : null;
      if (!r.article) bad(r, "Article code is required.");
      else if (!a) bad(r, `Article ${r.article} not found.`);
      else if (a.status !== "active") bad(r, `Article ${a.code} is inactive.`);
      const mm = parseMm(r.meters);
      if (mm === null) bad(r, "Meters must be a number above 0 (max 3 decimals).");
      const paisa = parsePaisa(r.amount);
      if (paisa === null) bad(r, "Amount must be a number in PKR (max 2 decimals).");
      if (issues.length > n || !s || !a || mm === null || paisa === null) continue;
      const key = `${r.date}|${s.code}|${r.ref.toUpperCase()}`;
      let g = groups.get(key);
      if (!g) groups.set(key, (g = { label: `${r.date} · ${s.code}${r.ref ? ` · ${r.ref}` : ""}`, date: r.date, supplierId: s._id, invoice: r.ref, notes: r.notes, lines: [] }));
      if (g.lines.length >= MAX_LINES) { bad(r, `Invoice ${g.label} has more than ${MAX_LINES} lines.`); continue; }
      g.lines.push({ articleId: a._id, mm, amountPaisa: paisa, supplierRollRef: r.rollRef || undefined });
      totalMm += mm;
      totalPaisa += paisa;
    }
    return { issues, purchases: [...groups.values()], sales: [] as SaleGroup[], totalMm, totalPaisa, opening: k === "opening" };
  }

  // Sales: simulate FIFO across the whole file so later rows see earlier rows' draws.
  const lotsByKey = new Map<string, { doc: Doc<"stockLots">; left: number }[]>();
  const groups = new Map<string, SaleGroup>();
  const refsSeen = new Map<string, string>();
  for (const r of rows) {
    const n = issues.length;
    const di = dateIssue(r.date);
    if (di) bad(r, di);
    const a = r.article ? await byCode(ctx, "articles", articles, r.article) : null;
    if (!r.article) bad(r, "Article code is required.");
    else if (!a) bad(r, `Article ${r.article} not found.`);
    const s = r.supplier ? await byCode(ctx, "suppliers", suppliers, r.supplier) : null;
    if (r.supplier && !s) bad(r, `Supplier ${r.supplier} not found.`);
    const mm = parseMm(r.meters);
    if (mm === null) bad(r, "Meters must be a number above 0 (max 3 decimals).");
    const paisa = parsePaisa(r.amount);
    if (paisa === null) bad(r, "Amount must be a number in PKR (max 2 decimals).");
    const ref = r.ref.trim();
    if (ref) {
      const owner = refsSeen.get(ref.toUpperCase());
      if (owner && owner !== r.date) bad(r, `Reference ${ref} is used on two different dates.`);
      if (!owner) {
        refsSeen.set(ref.toUpperCase(), r.date);
        const dup = await ctx.db.query("sales").withIndex("by_outlet_externalRef", (q) => q.eq("outletId", outlet._id).eq("externalRef", ref)).first();
        if (dup) bad(r, `Reference ${ref} is already used by ${dup.code}.`);
      }
    }
    if (issues.length > n || !a || mm === null || paisa === null) continue;

    const lk = `${a._id}|${s?._id ?? ""}`;
    let lots = lotsByKey.get(lk);
    if (!lots) {
      const docs = await ctx.db.query("stockLots").withIndex("by_outlet_article", (q) => q.eq("outletId", outlet._id).eq("articleId", a._id).eq("status", "active")).collect();
      lots = docs.filter((d) => d.remainingMm > 0 && (!s || d.supplierId === s._id))
        .sort((x, y) => x.receivedDate.localeCompare(y.receivedDate) || x._creationTime - y._creationTime)
        .map((doc) => ({ doc, left: doc.remainingMm }));
      // Same lot can sit under the article-wide key and a supplier key: share the working copy.
      for (const [key, list] of lotsByKey) {
        if (!key.startsWith(`${a._id}|`)) continue;
        lots = lots.map((l) => list.find((x) => x.doc._id === l.doc._id) ?? l);
      }
      lotsByKey.set(lk, lots);
    }
    const available = lots.reduce((t, l) => t + l.left, 0);
    if (available < mm) {
      bad(r, `Only ${(available / 1000).toFixed(3)} m of ${a.code}${s ? ` from ${s.code}` : ""} in regular stock here.`);
      continue;
    }
    const key = ref ? `${r.date}|${ref.toUpperCase()}` : `row-${r.row}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { label: ref ? `${r.date} · ${ref}` : `${r.date} · row ${r.row}`, date: r.date, ref, notes: r.notes, lines: [] }));
    let need = mm;
    let paisaLeft = paisa;
    for (const l of lots) {
      if (!need) break;
      if (!l.left) continue;
      const take = Math.min(need, l.left);
      const amt = take === need ? paisaLeft : prorate(paisa, take, mm);
      g.lines.push({ sourceKind: "lot", lotId: l.doc._id, mm: take, amountPaisa: amt });
      l.left -= take;
      need -= take;
      paisaLeft -= amt;
    }
    if (g.lines.length > MAX_LINES) bad(r, `Sale ${g.label} needs more than ${MAX_LINES} roll lines; split it.`);
    totalMm += mm;
    totalPaisa += paisa;
  }
  return { issues, purchases: [] as PurchaseGroup[], sales: [...groups.values()], totalMm, totalPaisa, opening: false };
}

async function duplicateOf(ctx: QueryCtx, fileHash: string) {
  const prev = await ctx.db.query("importBatches").withIndex("by_hash", (q) => q.eq("fileHash", fileHash)).first();
  return prev ? { code: prev.code, at: prev._creationTime } : null;
}

const fileArgs = { ...scopeArgs, kind, fileHash: v.string(), rows: v.array(row) };

/** Dry run: every problem in the file, plus what would be created. Writes nothing. */
export const preview = query({
  args: fileArgs,
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "write");
    const p = await plan(ctx, scope, args.kind, args.rows);
    const records = [...p.purchases, ...p.sales].map((g) => ({
      label: g.label,
      lines: g.lines.length,
      mm: g.lines.reduce((t, l) => t + l.mm, 0),
      paisa: g.lines.reduce((t, l) => t + l.amountPaisa, 0),
    }));
    return {
      rowCount: args.rows.length,
      issueCount: p.issues.length,
      issues: p.issues.slice(0, MAX_ISSUES),
      recordCount: records.length,
      records: records.slice(0, 100),
      totalMm: p.totalMm,
      totalPaisa: p.totalPaisa,
      duplicateOf: await duplicateOf(ctx, args.fileHash),
    };
  },
});

/** All-or-nothing: re-validates, then posts every purchase/sale in this one transaction. */
export const commit = mutation({
  args: { ...fileArgs, idempotencyKey: v.string(), fileName: v.string(), allowDuplicate: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "write");
    requireIdempotencyKey(args.idempotencyKey);
    const existing = await ctx.db.query("importBatches").withIndex("by_idempotency", (q) => q.eq("idempotencyKey", args.idempotencyKey)).unique();
    if (existing) return { id: existing._id, code: existing.code, recordCount: existing.recordCount };
    if (!/^[0-9a-f]{64}$/.test(args.fileHash)) throw new ConvexError("Invalid file fingerprint.");
    const dup = await duplicateOf(ctx, args.fileHash);
    if (dup && !args.allowDuplicate) throw new ConvexError(`This file was already imported as ${dup.code}.`);

    const p = await plan(ctx, scope, args.kind, args.rows);
    if (p.issues.length) throw new ConvexError(`The file has ${p.issues.length} problem(s). Nothing was imported.`);

    const code = await nextCode(ctx, "import", "IMP-", 4);
    const batchId = await ctx.db.insert("importBatches", {
      outletId: scope.outlet!._id, code, kind: args.kind, fileName: args.fileName.slice(0, 200), fileHash: args.fileHash,
      rowCount: args.rows.length, recordCount: 0, totalMm: p.totalMm, totalPaisa: p.totalPaisa, recordCodes: [],
      createdBy: scope.user._id, idempotencyKey: args.idempotencyKey,
    });
    const codes = await postAll(ctx, scope, args.idempotencyKey, batchId, p);
    await ctx.db.patch(batchId, { recordCount: codes.length, recordCodes: codes });
    await audit(ctx, scope, { action: "import.commit", entity: "importBatches", entityId: batchId, after: { code, kind: args.kind, rows: args.rows.length, records: codes.length, fileName: args.fileName } });
    return { id: batchId, code, recordCount: codes.length };
  },
});

async function postAll(ctx: MutationCtx, scope: Scope, key: string, importBatchId: Id<"importBatches">, p: Awaited<ReturnType<typeof plan>>) {
  const codes: string[] = [];
  for (const [i, g] of p.purchases.entries()) {
    const r = await postPurchase(ctx, scope, {
      idempotencyKey: `${key}:${i}`, businessDate: g.date, supplierId: g.supplierId, supplierInvoiceRef: g.invoice || undefined,
      notes: g.notes || undefined, lines: g.lines, importBatchId, opening: p.opening,
    });
    codes.push(r.code);
  }
  for (const [i, g] of p.sales.entries()) {
    const r = await postSale(ctx, scope, { idempotencyKey: `${key}:${i}`, businessDate: g.date, externalRef: g.ref || undefined, notes: g.notes || undefined, lines: g.lines, importBatchId });
    codes.push(r.code);
  }
  return codes;
}

export const list = query({
  args: { ...scopeArgs },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "read");
    const rows = scope.outlet
      ? await ctx.db.query("importBatches").withIndex("by_outlet", (q) => q.eq("outletId", scope.outlet!._id)).order("desc").take(200)
      : await ctx.db.query("importBatches").order("desc").take(200);
    const get = makeLookup(ctx);
    return Promise.all(rows.map(async (b) => ({ ...b, outlet: (await get(b.outletId))?.code ?? "?", by: (await get(b.createdBy))?.name ?? "?" })));
  },
});

/** Active codes for the template's "Codes" sheet. */
export const codes = query({
  args: { ...scopeArgs },
  handler: async (ctx, args) => {
    await requireScope(ctx, args.token, args.outletId, "read");
    const suppliers = await ctx.db.query("suppliers").collect();
    const articles = await ctx.db.query("articles").collect();
    return {
      suppliers: suppliers.filter((s) => s.status === "active").map((s) => ({ code: s.code, name: s.name })),
      articles: articles.filter((a) => a.status === "active").map((a) => ({ code: a.code, name: a.name })),
    };
  },
});

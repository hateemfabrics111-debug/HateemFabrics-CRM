// @vitest-environment edge-runtime
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import { todayKarachi } from "./lib/ledger";
import { setup } from "../tests/convexSetup";

const today = todayKarachi();
let n = 0;
const key = () => `imp-key-${++n}-${Date.now()}`;
const hash = (c: string) => c.repeat(64).slice(0, 64);
const blank = { ref: "", supplier: "", article: "", meters: "", amount: "", rollRef: "", notes: "" };

async function world() {
  const env = await setup();
  const { t, tokens, A } = env;
  const a = { token: tokens.a, outletId: A };
  const sup = await t.mutation(api.suppliers.create, { ...a, name: "Ali Traders" });
  await t.mutation(api.articles.create, { ...a, code: "HF-001", name: "Cotton Lawn" });
  await t.mutation(api.articles.create, { ...a, code: "HF-002", name: "Silk" });
  const supCode = (await t.run((ctx) => ctx.db.get(sup.id)))!.code;
  const p = (row: number, o: Partial<typeof blank> & { date?: string }) => ({ row, date: today, ...blank, supplier: supCode, ...o });
  return { ...env, a, supCode, p };
}

describe("SRS scenario 4: Excel import is validated, previewed, then all-or-nothing", () => {
  it("a file with any bad row imports nothing and lists every problem", async () => {
    const { t, a, p } = await world();
    const rows = [
      p(2, { ref: "INV-1", article: "HF-001", meters: "50", amount: "20,000" }),
      p(3, { ref: "INV-1", article: "NOPE", meters: "10", amount: "100" }),
      p(4, { article: "HF-002", meters: "-1", amount: "abc" }),
      p(5, { article: "HF-002", meters: "5", amount: "10", date: "2999-01-01" }),
    ];
    const pre = await t.query(api.imports.preview, { ...a, kind: "purchases", fileHash: hash("a"), rows });
    expect(pre.issues.map((i) => i.row)).toEqual([3, 4, 4, 5]);
    await expect(t.mutation(api.imports.commit, { ...a, kind: "purchases", fileHash: hash("a"), rows, idempotencyKey: key(), fileName: "bad.xlsx" }))
      .rejects.toThrow(/4 problem/);
    expect(await t.query(api.stock.lots, a)).toHaveLength(0);
    expect(await t.query(api.imports.list, a)).toHaveLength(0);
  });

  it("valid purchases group by date + supplier + invoice; duplicate file is blocked; retry posts once", async () => {
    const { t, a, p } = await world();
    const rows = [
      p(2, { ref: "INV-1", article: "HF-001", meters: "50", amount: "20000" }),
      p(3, { ref: "inv-1", article: "hf-002", meters: "10.5", amount: "8,400.50", rollRef: "R9" }),
      p(4, { ref: "INV-2", article: "HF-001", meters: "20", amount: "8000" }),
    ];
    const args = { ...a, kind: "purchases" as const, fileHash: hash("b"), rows };
    const pre = await t.query(api.imports.preview, args);
    expect(pre).toMatchObject({ issueCount: 0, recordCount: 2, totalMm: 80_500, totalPaisa: 3_640_050, duplicateOf: null });
    const k = key();
    const res = await t.mutation(api.imports.commit, { ...args, fileName: "stock.xlsx", idempotencyKey: k });
    expect(res.recordCount).toBe(2);
    expect((await t.mutation(api.imports.commit, { ...args, fileName: "stock.xlsx", idempotencyKey: k })).id).toBe(res.id);
    expect(await t.query(api.stock.lots, a)).toHaveLength(3);

    await expect(t.mutation(api.imports.commit, { ...args, fileName: "stock.xlsx", idempotencyKey: key() })).rejects.toThrow(/already imported as IMP-0001/);
    expect((await t.query(api.imports.preview, args)).duplicateOf?.code).toBe("IMP-0001");
    const [batch] = await t.query(api.imports.list, a);
    expect(batch).toMatchObject({ code: "IMP-0001", rowCount: 3, recordCount: 2, recordCodes: ["PUR-000001", "PUR-000002"] });
  });

  it("sales take meters FIFO across rolls, split the amount, and stop at available stock", async () => {
    const { t, a, p } = await world();
    const old = "2020-01-01";
    await t.mutation(api.imports.commit, { ...a, kind: "purchases", fileHash: hash("c"), idempotencyKey: key(), fileName: "p.xlsx", rows: [
      p(2, { date: old, ref: "OLD", article: "HF-001", meters: "4", amount: "1600" }),
      p(3, { ref: "NEW", article: "HF-001", meters: "10", amount: "5000" }),
    ] });
    const s = (row: number, o: Partial<typeof blank>) => ({ row, date: today, ...blank, ...o });
    const tooMuch = await t.query(api.imports.preview, { ...a, kind: "sales", fileHash: hash("d"), rows: [
      s(2, { ref: "S1", article: "HF-001", meters: "9", amount: "9000" }),
      s(3, { ref: "S1", article: "HF-001", meters: "6", amount: "6000" }), // only 5 m left after row 2
    ] });
    expect(tooMuch.issues).toEqual([{ row: 3, message: expect.stringMatching(/Only 5\.000 m/) }]);

    const res = await t.mutation(api.imports.commit, { ...a, kind: "sales", fileHash: hash("e"), idempotencyKey: key(), fileName: "s.xlsx", rows: [
      s(2, { ref: "S1", article: "HF-001", meters: "6", amount: "6000" }),
      s(3, { article: "HF-001", meters: "1", amount: "999.99" }),
    ] });
    expect(res.recordCount).toBe(2);
    const sales = await t.query(api.sales.list, a);
    const s1 = sales.find((x) => x.externalRef === "S1")!;
    const detail = await t.query(api.sales.get, { ...a, id: s1._id });
    // 4 m from the 2020 roll (all of it) then 2 m from the new one; 6000 split 4000 / 2000.
    expect(detail.lines.map((l) => [l.mm, l.amountPaisa, l.cogsPaisa])).toEqual([[4000, 400_000, 160_000], [2000, 200_000, 100_000]]);
    const left = (await t.query(api.stock.lots, a)).reduce((x, l) => x + l.regularMm, 0);
    expect(left).toBe(7000);
    // Reference reuse is caught against posted sales.
    const again = await t.query(api.imports.preview, { ...a, kind: "sales", fileHash: hash("f"), rows: [s(2, { ref: "S1", article: "HF-001", meters: "1", amount: "1" })] });
    expect(again.issues[0].message).toMatch(/already used by SAL-/);
  });

  it("All Outlets can't import; row limit enforced", async () => {
    const { t, tokens, p, a } = await world();
    await expect(t.query(api.imports.preview, { token: tokens.admin, outletId: null, kind: "purchases", fileHash: hash("0"), rows: [p(2, {})] })).rejects.toThrow();
    const many = Array.from({ length: 1501 }, (_, i) => p(i + 2, { article: "HF-001", meters: "1", amount: "1" }));
    await expect(t.query(api.imports.preview, { ...a, kind: "purchases", fileHash: hash("1"), rows: many })).rejects.toThrow(/At most 1500/);
  });
});

describe("opening stock import (go-live)", () => {
  it("admin loads shelf stock as opening: in stock and value, not in purchase reports", async () => {
    const { t, tokens, A, p } = await world();
    const adminA = { token: tokens.admin, outletId: A };
    const res = await t.mutation(api.imports.commit, { ...adminA, kind: "opening", fileHash: hash("9"), idempotencyKey: key(), fileName: "opening-A.xlsx",
      rows: [p(2, { date: "2026-01-01", article: "HF-001", meters: "100", amount: "40000" }), p(3, { date: "2026-01-01", article: "HF-002", meters: "20", amount: "16000" })] });
    expect(res.recordCount).toBe(1);
    expect((await t.query(api.reports.stock, adminA)).totals).toMatchObject({ regularMm: 120_000, costPaisa: 5_600_000 });
    expect((await t.query(api.reports.purchases, { ...adminA, from: "2000-01-01", to: today })).totals.count).toBe(0);
    expect((await t.query(api.purchases.list, adminA))[0].kind).toBe("opening");
    expect((await t.query(api.imports.list, adminA))[0].kind).toBe("opening");
  });
});

describe("SRS scenario 5: reports and dashboard agree with the ledger", () => {
  it("sales/purchase/stock reports total the same as posted records, per outlet and company", async () => {
    const { t, a, tokens, B, p } = await world();
    const b = { token: tokens.b, outletId: B };
    await t.mutation(api.imports.commit, { ...a, kind: "purchases", fileHash: hash("2"), idempotencyKey: key(), fileName: "p.xlsx", rows: [p(2, { article: "HF-001", meters: "50", amount: "20000" })] });
    await t.mutation(api.imports.commit, { ...b, kind: "purchases", fileHash: hash("3"), idempotencyKey: key(), fileName: "p.xlsx", rows: [p(2, { article: "HF-002", meters: "10", amount: "9000" })] });
    const sale = await t.mutation(api.imports.commit, { ...a, kind: "sales", fileHash: hash("4"), idempotencyKey: key(), fileName: "s.xlsx", rows: [{ row: 2, date: today, ...blank, article: "HF-001", meters: "3", amount: "1500" }] });
    expect(sale.recordCount).toBe(1);
    // A reversed sale is listed but not totalled.
    const extra = await t.mutation(api.imports.commit, { ...a, kind: "sales", fileHash: hash("5"), idempotencyKey: key(), fileName: "s2.xlsx", rows: [{ row: 2, date: today, ...blank, article: "HF-001", meters: "1", amount: "500" }] });
    const [rev] = await t.query(api.imports.list, a);
    const revSale = (await t.query(api.sales.list, a)).find((s) => s.code === rev.recordCodes[0])!;
    await t.mutation(api.sales.reverse, { token: tokens.admin, outletId: a.outletId, id: revSale._id, reason: "test" });
    expect(extra.recordCount).toBe(1);

    const range = { from: "2000-01-01", to: today };
    const sa = await t.query(api.reports.sales, { ...a, ...range });
    expect(sa.totals).toMatchObject({ count: 1, mm: 3000, paisa: 150_000, cogs: 120_000, reversed: 1 });
    expect(sa.byArticle).toEqual([{ code: "HF-001", name: "Cotton Lawn", mm: 3000, paisa: 150_000, cogs: 120_000 }]);

    const all = { token: tokens.admin, outletId: null };
    expect((await t.query(api.reports.purchases, { ...all, ...range })).totals).toMatchObject({ count: 2, mm: 60_000, paisa: 2_900_000 });
    const stock = await t.query(api.reports.stock, all);
    expect(stock.totals).toMatchObject({ regularMm: 57_000, cutMm: 0, costPaisa: 2_900_000 - 120_000 });
    const lots = await t.query(api.stock.lots, all);
    expect(stock.totals.regularMm).toBe(lots.reduce((x, l) => x + l.regularMm, 0));

    const d = await t.query(api.reports.dashboard, a);
    expect(d.sales).toMatchObject({ todayCount: 1, todayPaisa: 150_000, mtdCogs: 120_000 });
    expect(d.stock).toMatchObject({ rolls: 1, regularMm: 47_000 });
    expect(d.days).toHaveLength(14);
    expect(d.days.at(-1)).toMatchObject({ date: today, paisa: 150_000 });
    await expect(t.query(api.reports.sales, { ...a, from: today, to: "2000-01-01" })).rejects.toThrow(/start date/);
  });
});

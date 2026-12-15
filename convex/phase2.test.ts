// @vitest-environment edge-runtime
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import { prorate, todayKarachi } from "./lib/ledger";
import { setup } from "../tests/convexSetup";

const today = todayKarachi();
let n = 0;
const key = () => `test-key-${++n}-${Date.now()}`;

async function seedStock() {
  const env = await setup();
  const { t, tokens, A } = env;
  const a = { token: tokens.a, outletId: A };
  const sup = await t.mutation(api.suppliers.create, { ...a, name: "Ali Traders" });
  const art = await t.mutation(api.articles.create, { ...a, code: "HF-001", name: "Cotton Lawn" });
  const pur = await t.mutation(api.purchases.create, {
    ...a, idempotencyKey: key(), businessDate: today, supplierId: sup.id,
    lines: [{ articleId: art.id, mm: 50_000, amountPaisa: 2_000_000 }],
  });
  const lots = await t.query(api.stock.lots, a);
  return { ...env, a, sup, art, pur, lot: lots[0] };
}

describe("prorate", () => {
  it("rounds half up and returns the exact remainder for the whole", () => {
    expect(prorate(2_000_000, 47_000, 50_000)).toBe(1_880_000);
    expect(prorate(100, 1, 3)).toBe(33);
    expect(prorate(100, 3, 3)).toBe(100);
  });
});

describe("SRS scenario 2: purchase 50 m, sell 47 m, convert 3 m", () => {
  it("keeps meters, cost and supplier correct and blocks overselling", async () => {
    const { t, a, lot } = await seedStock();
    expect(lot).toMatchObject({ code: "R-0001", regularMm: 50_000, regularCostPaisa: 2_000_000, supplierName: "Ali Traders" });

    const sale = await t.mutation(api.sales.create, {
      ...a, idempotencyKey: key(), businessDate: today,
      lines: [{ sourceKind: "lot", lotId: lot._id, mm: 47_000, amountPaisa: 2_820_000 }],
    });
    const s = await t.query(api.sales.get, { ...a, id: sale.id });
    expect(s.totalCogsPaisa).toBe(1_880_000);

    await t.mutation(api.stock.convertToCutPieces, { ...a, idempotencyKey: key(), lotId: lot._id, businessDate: today, pieces: [3_000] });
    const [after] = await t.query(api.stock.lots, a);
    expect(after).toMatchObject({ regularMm: 0, cutMm: 3_000, cutCostPaisa: 120_000, status: "depleted" });

    const [piece] = await t.query(api.stock.cutPieces, a);
    await expect(t.mutation(api.sales.create, {
      ...a, idempotencyKey: key(), businessDate: today,
      lines: [{ sourceKind: "piece", pieceId: piece._id, mm: 4_000, amountPaisa: 100_000 }],
    })).rejects.toThrow(/only 3.000 m available/);

    await t.mutation(api.sales.create, {
      ...a, idempotencyKey: key(), businessDate: today,
      lines: [{ sourceKind: "piece", pieceId: piece._id, mm: 1_000, amountPaisa: 70_000 }],
    });
    const [p2] = await t.query(api.stock.cutPieces, a);
    expect(p2).toMatchObject({ remainingMm: 2_000, remainingCostPaisa: 80_000 });

    // Original purchase record unchanged.
    const lines = (await t.query(api.purchases.list, a))[0];
    expect(lines).toMatchObject({ totalMm: 50_000, totalPaisa: 2_000_000, status: "posted" });

    // Ledger balances to what's on hand: 2 m worth PKR 800.
    const moves = await t.query(api.stock.movements, { ...a, lotId: lot._id });
    expect(moves.reduce((x, m) => x + m.mm, 0)).toBe(2_000);
    expect(moves.reduce((x, m) => x + m.costPaisa, 0)).toBe(80_000);
  });
});

describe("sales safety", () => {
  it("rejects lines that together exceed one roll", async () => {
    const { t, a, lot } = await seedStock();
    await expect(t.mutation(api.sales.create, {
      ...a, idempotencyKey: key(), businessDate: today,
      lines: [
        { sourceKind: "lot", lotId: lot._id, mm: 30_000, amountPaisa: 1 },
        { sourceKind: "lot", lotId: lot._id, mm: 30_000, amountPaisa: 1 },
      ],
    })).rejects.toThrow(/available/);
    const [still] = await t.query(api.stock.lots, a);
    expect(still.regularMm).toBe(50_000); // nothing posted
  });

  it("a repeated submit with the same key posts once", async () => {
    const { t, a, lot } = await seedStock();
    const k = key();
    const args = { ...a, idempotencyKey: k, businessDate: today, lines: [{ sourceKind: "lot" as const, lotId: lot._id, mm: 1_000, amountPaisa: 50_000 }] };
    const first = await t.mutation(api.sales.create, args);
    const second = await t.mutation(api.sales.create, args);
    expect(second.id).toBe(first.id);
    expect((await t.query(api.stock.lots, a))[0].regularMm).toBe(49_000);
  });

  it("rejects future dates and admin writes in All Outlets mode", async () => {
    const { t, a, tokens, lot } = await seedStock();
    await expect(t.mutation(api.sales.create, {
      ...a, idempotencyKey: key(), businessDate: "2999-01-01", lines: [{ sourceKind: "lot", lotId: lot._id, mm: 1, amountPaisa: 1 }],
    })).rejects.toThrow(/future/);
    await expect(t.mutation(api.sales.create, {
      token: tokens.admin, outletId: null, idempotencyKey: key(), businessDate: today, lines: [{ sourceKind: "lot", lotId: lot._id, mm: 1, amountPaisa: 1 }],
    })).rejects.toThrow(/SELECT_OUTLET/);
  });
});

describe("outlet isolation (SRS scenario 1)", () => {
  it("operator B can't see or sell outlet A stock", async () => {
    const { t, tokens, lot, B } = await seedStock();
    const b = { token: tokens.b, outletId: B };
    expect(await t.query(api.stock.lots, b)).toEqual([]);
    expect(await t.query(api.sales.list, b)).toEqual([]);
    await expect(t.query(api.stock.movements, { ...b, lotId: lot._id })).rejects.toThrow(/NOT_FOUND/);
    await expect(t.mutation(api.sales.create, {
      ...b, idempotencyKey: key(), businessDate: today, lines: [{ sourceKind: "lot", lotId: lot._id, mm: 1_000, amountPaisa: 1 }],
    })).rejects.toThrow(/not found in this outlet/);
  });

  it("admin All Outlets view sees every outlet", async () => {
    const { t, tokens } = await seedStock();
    const all = await t.query(api.stock.lots, { token: tokens.admin, outletId: null });
    expect(all.map((l) => l.outletCode)).toEqual(["A"]);
  });
});

describe("reversals (admin only)", () => {
  it("sale reversal restores stock; purchase reversal blocked while stock is used", async () => {
    const { t, a, tokens, A, lot, pur } = await seedStock();
    const admin = { token: tokens.admin, outletId: A };
    const sale = await t.mutation(api.sales.create, {
      ...a, idempotencyKey: key(), businessDate: today, lines: [{ sourceKind: "lot", lotId: lot._id, mm: 10_000, amountPaisa: 600_000 }],
    });
    await expect(t.mutation(api.purchases.reverse, { ...admin, id: pur.id, reason: "wrong" })).rejects.toThrow(/already been sold/);
    await expect(t.mutation(api.sales.reverse, { ...a, id: sale.id, reason: "x" })).rejects.toThrow(/FORBIDDEN/);

    await t.mutation(api.sales.reverse, { ...admin, id: sale.id, reason: "Entered twice" });
    expect((await t.query(api.stock.lots, a))[0]).toMatchObject({ regularMm: 50_000, regularCostPaisa: 2_000_000 });

    await t.mutation(api.purchases.reverse, { ...admin, id: pur.id, reason: "Wrong supplier" });
    expect(await t.query(api.stock.lots, a)).toEqual([]);
    const moves = await t.query(api.stock.movements, { ...a, lotId: lot._id });
    expect(moves.reduce((x, m) => x + m.mm, 0)).toBe(0);
  });
});

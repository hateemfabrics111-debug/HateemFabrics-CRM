// @vitest-environment edge-runtime
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { todayKarachi } from "./lib/ledger";
import { setup } from "../tests/convexSetup";

const today = todayKarachi();
let n = 0;
const key = () => `trf-key-${++n}-${Date.now()}`;

/** A has a 30 m roll (PKR 12,000), B has a 5 m roll (PKR 2,000). */
async function world() {
  const env = await setup();
  const { t, tokens, A, B } = env;
  const a = { token: tokens.a, outletId: A };
  const b = { token: tokens.b, outletId: B };
  const admin = (outletId: Id<"outlets"> | null) => ({ token: tokens.admin, outletId });
  const sup = await t.mutation(api.suppliers.create, { ...a, name: "Ali Traders" });
  const art = await t.mutation(api.articles.create, { ...a, code: "HF-001", name: "Cotton Lawn" });
  const buy = (s: typeof a, mm: number, paisa: number) =>
    t.mutation(api.purchases.create, { ...s, idempotencyKey: key(), businessDate: today, supplierId: sup.id, lines: [{ articleId: art.id, mm, amountPaisa: paisa }] });
  await buy(a, 30_000, 1_200_000);
  await buy(b, 5_000, 200_000);
  const lotA = (await t.query(api.stock.lots, a))[0];
  const meters = async (s: typeof a) => (await t.query(api.stock.lots, s)).reduce((x, l) => x + l.regularMm + l.cutMm, 0);
  return { ...env, a, b, admin, lotA, meters };
}

async function send(w: Awaited<ReturnType<typeof world>>, mm: number) {
  return w.t.mutation(api.transfers.create, {
    ...w.a, idempotencyKey: key(), destOutletId: w.B, dispatchDate: today,
    lines: [{ sourceKind: "lot", lotId: w.lotA._id, mm }],
  });
}

describe("SRS scenario 3: transfer 10 m from A to B", () => {
  it("company total stays 35 m; transit counted once; receipt posts once", async () => {
    const w = await world();
    const { t, a, b, admin, meters } = w;
    const company = async () => {
      const all = await t.query(api.stock.lots, admin(null));
      const tr = await t.query(api.transfers.transit, admin(null));
      return all.reduce((x, l) => x + l.regularMm + l.cutMm, 0) + tr.totalMm;
    };
    expect([await meters(a), await meters(b), await company()]).toEqual([30_000, 5_000, 35_000]);

    const trf = await send(w, 10_000);
    expect([await meters(a), await meters(b)]).toEqual([20_000, 5_000]);
    expect((await t.query(api.transfers.transit, admin(null))).totalMm).toBe(10_000);
    expect(await company()).toBe(35_000);
    // Destination can't sell incoming stock before receipt: nothing at B yet.
    expect((await t.query(api.stock.sellableArticles, b))[0].regularMm).toBe(5_000);

    const detail = await t.query(api.transfers.get, { ...b, id: trf.id });
    const rk = key();
    const rcv = { ...b, id: trf.id, idempotencyKey: rk, date: today, lines: [{ lineId: detail.lines[0]._id, mm: 10_000 }] };
    expect(await t.mutation(api.transfers.receive, rcv)).toBe("completed");
    await t.mutation(api.transfers.receive, rcv); // repeat: no duplicate
    expect([await meters(a), await meters(b), await company()]).toEqual([20_000, 15_000, 35_000]);

    // Cost and supplier travel with the child lot; traceable to the parent roll.
    const child = (await t.query(api.stock.lots, b)).find((l) => l.regularMm === 10_000)!;
    expect(child).toMatchObject({ regularCostPaisa: 400_000, supplierName: "Ali Traders" });
  });
});

describe("partial receipt and discrepancy", () => {
  it("unreceived meters stay in transit until an admin returns or writes them off", async () => {
    const w = await world();
    const { t, a, b, admin, meters } = w;
    const trf = await send(w, 10_000);
    const lineId = (await t.query(api.transfers.get, { ...b, id: trf.id })).lines[0]._id;
    const st = await t.mutation(api.transfers.receive, { ...b, id: trf.id, idempotencyKey: key(), date: today, lines: [{ lineId, mm: 6_000 }], discrepancyNote: "4 m damaged" });
    expect(st).toBe("discrepancy");
    expect((await t.query(api.transfers.transit, a)).outgoingMm).toBe(4_000);
    expect((await t.query(api.transfers.transit, b)).incomingMm).toBe(4_000);

    // Operators of either outlet can settle (client decision); amounts still can't exceed what's outstanding.
    await expect(t.mutation(api.transfers.resolve, { ...a, id: trf.id, lineId, action: "return", mm: 5_000, date: today, reason: "x" })).rejects.toThrow();
    await expect(t.mutation(api.transfers.resolve, { ...a, id: trf.id, lineId, action: "return", mm: 1_000, date: today, reason: "" })).rejects.toThrow();
    await t.mutation(api.transfers.resolve, { ...a, id: trf.id, lineId, action: "return", mm: 3_000, date: today, reason: "Undamaged part sent back" });
    expect(await meters(a)).toBe(23_000);
    expect(await t.mutation(api.transfers.resolve, { ...b, id: trf.id, lineId, action: "write_off", mm: 1_000, date: today, reason: "Damaged in transit" })).toBe("completed");
    expect((await t.query(api.transfers.transit, admin(null))).totalMm).toBe(0);
    expect(await meters(b)).toBe(11_000);
  });
});

describe("controls", () => {
  it("validates stock at dispatch and repeat dispatch doesn't duplicate", async () => {
    const w = await world();
    const { t, a, B } = w;
    await expect(send(w, 31_000)).rejects.toThrow(/available/);
    const draft = await t.mutation(api.transfers.create, { ...a, idempotencyKey: key(), destOutletId: B, lines: [{ sourceKind: "lot", lotId: w.lotA._id, mm: 5_000 }] });
    expect(await w.meters(a)).toBe(30_000); // draft: no movement
    await t.mutation(api.transfers.dispatch, { ...a, id: draft.id, date: today });
    await t.mutation(api.transfers.dispatch, { ...a, id: draft.id, date: today });
    expect(await w.meters(a)).toBe(25_000);
  });

  it("only the right outlet dispatches/receives; drafts are hidden from the destination", async () => {
    const w = await world();
    const { t, a, b, B } = w;
    await expect(t.mutation(api.transfers.create, { ...a, idempotencyKey: key(), destOutletId: w.A, lines: [{ sourceKind: "lot", lotId: w.lotA._id, mm: 1 }] })).rejects.toThrow(/different outlets/);
    const draft = await t.mutation(api.transfers.create, { ...a, idempotencyKey: key(), destOutletId: B, lines: [{ sourceKind: "lot", lotId: w.lotA._id, mm: 1_000 }] });
    expect(await t.query(api.transfers.list, b)).toEqual([]);
    await expect(t.mutation(api.transfers.dispatch, { ...b, id: draft.id, date: today })).rejects.toThrow(/NOT_FOUND|sending outlet/);
    const sent = await send(w, 1_000);
    const lineId = (await t.query(api.transfers.get, { ...a, id: sent.id })).lines[0]._id;
    await expect(t.mutation(api.transfers.receive, { ...a, id: sent.id, idempotencyKey: key(), date: today, lines: [{ lineId, mm: 1_000 }] })).rejects.toThrow(/receiving outlet/);
  });

  it("an unrelated outlet can't see the transfer", async () => {
    const w = await world();
    const { t, tokens } = w;
    const C = await t.mutation(api.outlets.create, { token: tokens.admin, code: "C", name: "Outlet C" });
    const sent = await send(w, 1_000);
    await expect(t.query(api.transfers.get, { token: tokens.admin, outletId: C, id: sent.id })).rejects.toThrow(/NOT_FOUND/);
  });

  it("a cut piece stays a cut piece at the destination", async () => {
    const w = await world();
    const { t, a, b, B } = w;
    await t.mutation(api.stock.convertToCutPieces, { ...a, idempotencyKey: key(), lotId: w.lotA._id, businessDate: today, pieces: [2_000] });
    const piece = (await t.query(api.stock.cutPieces, a))[0];
    const trf = await t.mutation(api.transfers.create, { ...a, idempotencyKey: key(), destOutletId: B, dispatchDate: today, lines: [{ sourceKind: "piece", pieceId: piece._id, mm: 2_000 }] });
    const lineId = (await t.query(api.transfers.get, { ...b, id: trf.id })).lines[0]._id;
    await t.mutation(api.transfers.receive, { ...b, id: trf.id, idempotencyKey: key(), date: today, lines: [{ lineId, mm: 2_000 }] });
    const atB = await t.query(api.stock.cutPieces, b);
    expect(atB).toHaveLength(1);
    expect(atB[0]).toMatchObject({ remainingMm: 2_000, remainingCostPaisa: 80_000, supplierName: "Ali Traders" });
    expect(await t.query(api.stock.cutPieces, a)).toEqual([]);
  });
});

// @vitest-environment edge-runtime
// Phase 5 release suite: every function is guarded, outlets can't see each other, concurrent posts can't oversell,
// and the movement ledger always equals stock on hand + in transit.
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { todayKarachi } from "./lib/ledger";
import { PINS, setup } from "../tests/convexSetup";

const today = todayKarachi();
let n = 0;
const key = () => `rel-key-${++n}-${Date.now()}`;
const hex = (c: string) => c.repeat(64);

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
  const pa = await buy(a, 50_000, 2_000_000);
  const pb = await buy(b, 10_000, 500_000);
  const lotA = (await t.query(api.stock.lots, a))[0];
  const sell = (mm: number, idempotencyKey = key()) =>
    t.mutation(api.sales.create, { ...a, idempotencyKey, businessDate: today, lines: [{ sourceKind: "lot", lotId: lotA._id, mm, amountPaisa: mm * 50 }] });
  return { ...env, a, b, admin, sup, art, pa, pb, lotA, sell };
}

describe("every public function checks the session", () => {
  it("each exported query/mutation/action calls requireScope/requireUser/requireAdmin (or an approved wrapper)", () => {
    const PUBLIC = new Set(["auth.login", "auth.logout", "health.ping"]); // login creates the session; logout only deletes the caller's own
    const unguarded: string[] = [];
    for (const f of readdirSync("convex").filter((f) => f.endsWith(".ts") && !f.includes(".test."))) {
      const src = readFileSync(`convex/${f}`, "utf8");
      for (const m of src.matchAll(/export const (\w+) = (query|mutation|action)\(\{([\s\S]*?)\n\}\);/g)) {
        const name = `${f.replace(/\.ts$/, "")}.${m[1]}`;
        if (!PUBLIC.has(name) && !/require(Scope|User|Admin)\(|getUser\(|writeScope\(/.test(m[3])) unguarded.push(name);
      }
    }
    expect(unguarded).toEqual([]);
  });
});

describe("permissions", () => {
  it("bad or revoked tokens are rejected everywhere", async () => {
    const { t, a, A } = await world();
    const bad = { token: "nope", outletId: A };
    for (const q of [api.stock.lots, api.sales.list, api.purchases.list, api.transfers.list, api.stitching.list, api.imports.list, api.reports.dashboard]) {
      await expect(t.query(q, bad as never)).rejects.toThrow(/UNAUTHENTICATED/);
    }
    // Removing a person from AUTH_PINS revokes their live session at once.
    process.env.AUTH_PINS = JSON.stringify(PINS.filter((p) => p.id !== "op-a"));
    await expect(t.query(api.stock.lots, a)).rejects.toThrow(/UNAUTHENTICATED/);
  });

  it("operators are pinned to their own outlet, for reads, writes and record ids", async () => {
    const { t, tokens, A, B, pb, art, sup } = await world();
    const aAsB = { token: tokens.a, outletId: B };
    for (const q of [api.stock.lots, api.sales.list, api.purchases.list, api.transfers.list, api.stitching.list, api.imports.list, api.reports.dashboard, api.reports.stock]) {
      await expect(t.query(q, aAsB as never)).rejects.toThrow(/FORBIDDEN/);
    }
    await expect(t.mutation(api.purchases.create, { ...aAsB, idempotencyKey: key(), businessDate: today, supplierId: sup.id, lines: [{ articleId: art.id, mm: 1000, amountPaisa: 1 }] }))
      .rejects.toThrow(/FORBIDDEN/);
    // Even with its own outlet selected, A can't open B's records by id.
    await expect(t.query(api.purchases.get, { token: tokens.a, outletId: A, id: pb.id }))
      .rejects.toThrow(/NOT_FOUND/);
  });

  it("All Outlets is read-only, and admin-only actions refuse operators", async () => {
    const { t, a, admin, pa, art, sup, lotA } = await world();
    const all = admin(null);
    await expect(t.mutation(api.purchases.create, { ...all, idempotencyKey: key(), businessDate: today, supplierId: sup.id, lines: [{ articleId: art.id, mm: 1000, amountPaisa: 1 }] })).rejects.toThrow(/SELECT_OUTLET/);
    await expect(t.mutation(api.sales.create, { ...all, idempotencyKey: key(), businessDate: today, lines: [{ sourceKind: "lot", lotId: lotA._id, mm: 1000, amountPaisa: 1 }] })).rejects.toThrow(/SELECT_OUTLET/);
    await expect(t.query(api.imports.preview, { ...all, kind: "purchases", fileHash: hex("a"), rows: [] })).rejects.toThrow(/SELECT_OUTLET/);
    expect((await t.query(api.reports.stock, all)).totals.regularMm).toBe(60_000);

    await expect(t.mutation(api.purchases.reverse, { ...a, id: pa.id, reason: "x" })).rejects.toThrow(/FORBIDDEN|admin/i);
    await expect(t.mutation(api.suppliers.update, { ...a, id: sup.id, name: "Hacked", status: "active" } as never)).rejects.toThrow(/FORBIDDEN|admin/i);
    await expect(t.mutation(api.outlets.create, { token: a.token, code: "C", name: "Outlet C" } as never)).rejects.toThrow(/FORBIDDEN|admin/i);
    const row = { row: 2, date: today, ref: "", supplier: "SUP-0001", article: "HF-001", meters: "1", amount: "1", rollRef: "", notes: "" };
    await expect(t.query(api.imports.preview, { ...a, kind: "opening", fileHash: hex("b"), rows: [row] })).rejects.toThrow(/Only an admin/);
  });
});

describe("concurrency and retries", () => {
  it("two simultaneous sales can't oversell one roll", async () => {
    const { t, a, sell } = await world();
    const results = await Promise.allSettled([sell(30_000), sell(30_000)]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((await t.query(api.stock.lots, a))[0].regularMm).toBe(20_000);
  });

  it("a double-submitted sale or import (same key) posts once", async () => {
    const { t, a, sell } = await world();
    const k = key();
    const [s1, s2] = await Promise.all([sell(1000, k), sell(1000, k)]);
    expect(s1.id).toBe(s2.id);
    const row = { row: 2, date: today, ref: "", supplier: "", article: "HF-001", meters: "2", amount: "100", rollRef: "", notes: "" };
    const ik = key();
    const commit = () => t.mutation(api.imports.commit, { ...a, kind: "sales", fileHash: hex("c"), rows: [row], idempotencyKey: ik, fileName: "s.xlsx" });
    const [i1, i2] = await Promise.all([commit(), commit()]);
    expect(i1.id).toBe(i2.id);
    expect(await t.query(api.sales.list, a)).toHaveLength(2);
    expect((await t.query(api.stock.lots, a))[0].regularMm).toBe(47_000);
  });
});

describe("ledger invariant", () => {
  it("movements always sum to on-hand + in-transit, per outlet and company-wide, through a full workflow", async () => {
    const { t, a, b, admin, A, B, sell, lotA, tokens } = await world();
    const check = async () => {
      const moves = await t.run((ctx) => ctx.db.query("stockMovements").collect());
      const lots = await t.run((ctx) => ctx.db.query("stockLots").collect());
      const pieces = await t.run((ctx) => ctx.db.query("cutPieces").collect());
      const transit = await t.query(api.transfers.transit, admin(null));
      for (const o of [A, B]) {
        const ledger = moves.filter((m) => m.outletId === o).reduce((x, m) => x + m.mm, 0);
        const ledgerCost = moves.filter((m) => m.outletId === o).reduce((x, m) => x + m.costPaisa, 0);
        const onHand = lots.filter((l) => l.outletId === o).reduce((x, l) => x + l.remainingMm, 0) + pieces.filter((p) => p.outletId === o).reduce((x, p) => x + p.remainingMm, 0);
        const onHandCost = lots.filter((l) => l.outletId === o).reduce((x, l) => x + l.remainingCostPaisa, 0) + pieces.filter((p) => p.outletId === o).reduce((x, p) => x + p.remainingCostPaisa, 0);
        expect(ledger).toBe(onHand);
        expect(ledgerCost).toBe(onHandCost);
      }
      return { onHand: lots.reduce((x, l) => x + l.remainingMm, 0) + pieces.reduce((x, p) => x + p.remainingMm, 0), transit: transit.totalMm };
    };
    expect(await check()).toEqual({ onHand: 60_000, transit: 0 });

    const sale = await sell(4_321);
    await t.mutation(api.stock.convertToCutPieces, { ...a, idempotencyKey: key(), lotId: lotA._id, pieces: [1_500, 750], businessDate: today });
    expect(await t.run((ctx) => ctx.db.query("cutPieces").collect())).toHaveLength(2);
    const trf = await t.mutation(api.transfers.create, { ...a, idempotencyKey: key(), destOutletId: B, dispatchDate: today, lines: [{ sourceKind: "lot", lotId: lotA._id, mm: 10_000 }] });
    expect((await check()).transit).toBe(10_000);
    const detail = await t.query(api.transfers.get, { ...b, id: trf.id });
    await t.mutation(api.transfers.receive, { ...b, id: trf.id, idempotencyKey: key(), date: today, lines: [{ lineId: detail.lines[0]._id, mm: 9_000 }], discrepancyNote: "1 m short" });
    await t.mutation(api.transfers.resolve, { token: tokens.admin, outletId: A, id: trf.id, lineId: detail.lines[0]._id, action: "return", mm: 600, date: today, reason: "found" });
    await t.mutation(api.transfers.resolve, { token: tokens.admin, outletId: A, id: trf.id, lineId: detail.lines[0]._id, action: "write_off", mm: 400, date: today, reason: "lost" });
    await t.mutation(api.sales.reverse, { token: tokens.admin, outletId: A, id: sale.id, reason: "customer returned" });
    const end = await check();
    expect(end).toEqual({ onHand: 60_000 - 400, transit: 0 }); // only the write-off leaves the company
  });
});

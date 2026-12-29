// @vitest-environment edge-runtime
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { todayKarachi } from "./lib/ledger";
import { setup } from "../tests/convexSetup";

const today = todayKarachi();
let n = 0;
const key = () => `stc-key-${++n}-${Date.now()}`;
let shirt: { garmentId: Id<"garments">; qty: number }[] = []; // set by world()

async function world() {
  const env = await setup();
  const { t, tokens, A, B } = env;
  const a = { token: tokens.a, outletId: A };
  const b = { token: tokens.b, outletId: B };
  const tailor = await t.mutation(api.tailors.create, { ...a, name: "Rashid Tailor", phone: "0311-5556677" });
  const sup = await t.mutation(api.suppliers.create, { ...a, name: "Ali Traders" });
  const art = await t.mutation(api.articles.create, { ...a, code: "HF-001", name: "Cotton Lawn" });
  await t.mutation(api.purchases.create, { ...a, idempotencyKey: key(), businessDate: today, supplierId: sup.id, lines: [{ articleId: art.id, mm: 50_000, amountPaisa: 2_000_000 }] });
  const lot = (await t.query(api.stock.lots, a))[0];
  const sale = await t.mutation(api.sales.create, { ...a, idempotencyKey: key(), businessDate: today, lines: [{ sourceKind: "lot", lotId: lot._id, mm: 4_000, amountPaisa: 400_000 }] });
  const garment = await t.mutation(api.garments.create, { ...a, name: "Shalwar kameez" });
  shirt = [{ garmentId: garment.id, qty: 1 }];
  return { ...env, a, b, tailor, lot, sale, garment };
}

describe("tailors", () => {
  it("are shared across outlets and need a phone", async () => {
    const { t, b } = await world();
    expect((await t.query(api.tailors.list, b)).map((x) => x.code)).toEqual(["TLR-0001"]);
    await expect(t.mutation(api.tailors.create, { ...b, name: "X", phone: " " })).rejects.toThrow(/Phone is required/);
    await expect(t.mutation(api.tailors.create, { ...b, name: "Someone", phone: "+92 311 5556677" })).rejects.toThrow(/POSSIBLE_DUPLICATE/);
  });
});

describe("SRS Module 12 worked example", () => {
  it("fabric 4,000 + stitching 2,000, tailor 1,200: margin 800, balances 1,500 / 800", async () => {
    const { t, a, tailor, lot } = await world();
    const order = await t.mutation(api.stitching.create, {
      ...a, idempotencyKey: key(), bookingDate: today, customerName: "Sana", customerPhone: "0300-1112223",
      items: shirt, customerChargePaisa: 200_000, promisedDate: today, tailor: { tailorId: tailor.id, feePaisa: 120_000 },
    });
    const pay = (direction: "customer_receipt" | "tailor_payout", amountPaisa: number) =>
      t.mutation(api.stitching.addPayment, { ...a, id: order.id, idempotencyKey: key(), direction, amountPaisa, businessDate: today, method: "cash" });
    await pay("customer_receipt", 50_000);
    await pay("tailor_payout", 40_000);
    const o = await t.query(api.stitching.get, { ...a, id: order.id });
    expect(o.status).toBe("assigned");
    expect(o.totals).toMatchObject({ customerBalance: 150_000, tailorPayable: 80_000, expectedMargin: 80_000 });

    // Stitching never touches stock: roll still shows only the sale's deduction.
    expect((await t.query(api.stock.lots, a))[0].regularMm).toBe(46_000);
    const moves = await t.query(api.stock.movements, { ...a, lotId: lot._id });
    expect(moves.map((m) => m.type)).toEqual(["purchase", "sale"]);
  });
});

describe("garments", () => {
  it("are a shared list: unique names, anyone adds, admin edits", async () => {
    const { t, a, b, tokens, A, garment } = await world();
    expect((await t.query(api.garments.list, b)).map((g) => g.name)).toEqual(["Shalwar kameez"]);
    await expect(t.mutation(api.garments.create, { ...b, name: "  shalwar   KAMEEZ " })).rejects.toThrow(/already in the garment list/);
    await expect(t.mutation(api.garments.update, { ...a, id: garment.id, name: "Suit", status: "inactive" })).rejects.toThrow(/FORBIDDEN/);
    await t.mutation(api.garments.update, { token: tokens.admin, outletId: A, id: garment.id, name: "Suit", status: "inactive" });
    expect(await t.query(api.garments.list, b)).toEqual([]);
  });

  it("orders store picked garments with quantities; inactive or repeated garments are refused", async () => {
    const { t, a, tokens, A, garment, lot } = await world();
    const kurta = await t.mutation(api.garments.create, { ...a, name: "Kurta" });
    const base = { ...a, bookingDate: today, customerName: "C", customerPhone: "0300-0000001", customerChargePaisa: 0, promisedDate: today };
    const o = await t.mutation(api.stitching.create, { ...base, idempotencyKey: key(), items: [{ garmentId: garment.id, qty: 2 }, { garmentId: kurta.id, qty: 1 }] });
    expect((await t.query(api.stitching.get, { ...a, id: o.id })).items.map((i) => [i.garmentType, i.qty])).toEqual([["Shalwar kameez", 2], ["Kurta", 1]]);
    await expect(t.mutation(api.stitching.create, { ...base, idempotencyKey: key(), items: [] })).rejects.toThrow(/between 1 and 20/);
    await expect(t.mutation(api.stitching.create, { ...base, idempotencyKey: key(), items: [{ garmentId: kurta.id, qty: 1 }, { garmentId: kurta.id, qty: 2 }] })).rejects.toThrow(/picked twice/);
    await t.mutation(api.garments.update, { token: tokens.admin, outletId: A, id: kurta.id, name: "Kurta", status: "inactive" });
    await expect(t.mutation(api.stitching.create, { ...base, idempotencyKey: key(), items: [{ garmentId: kurta.id, qty: 1 }] })).rejects.toThrow(/inactive/);
    // Stitching never touches stock.
    expect((await t.query(api.stock.movements, { ...a, lotId: lot._id })).length).toBe(2);
  });
});

describe("workflow", () => {
  async function bookedOrder() {
    const w = await world();
    const o = await w.t.mutation(api.stitching.create, {
      ...w.a, idempotencyKey: key(), bookingDate: "2019-12-20", customerName: "C", customerPhone: "0300-0000001",
      items: shirt, customerChargePaisa: 200_000, promisedDate: "2020-01-01",
    });
    return { ...w, o };
  }

  it("enforces the status order and flags overdue", async () => {
    const { t, a, o, tailor } = await bookedOrder();
    await expect(t.mutation(api.stitching.handover, { ...a, id: o.id, date: today, qty: 1 })).rejects.toThrow(/order is booked/);
    expect((await t.query(api.stitching.list, { ...a, status: "overdue" })).length).toBe(1);
    await t.mutation(api.stitching.assign, { ...a, id: o.id, tailorId: tailor.id, feePaisa: 120_000, date: today });
    await t.mutation(api.stitching.handover, { ...a, id: o.id, date: today, qty: 1, condition: "Good" });
    await t.mutation(api.stitching.markReady, { ...a, id: o.id, date: today, qty: 1 });
    const res = await t.mutation(api.stitching.deliver, { ...a, id: o.id, date: today });
    expect(res.unpaidPaisa).toBe(200_000); // allowed with warning
    expect((await t.query(api.stitching.list, { ...a, status: "overdue" })).length).toBe(0);
    await t.mutation(api.stitching.rework, { ...a, id: o.id, reason: "Sleeve too long" });
    expect((await t.query(api.stitching.get, { ...a, id: o.id })).status).toBe("with_tailor");
  });

  it("prevents overpayment and records a repeated payment once", async () => {
    const { t, a, o } = await bookedOrder();
    const k = key();
    const p = { ...a, id: o.id, idempotencyKey: k, direction: "customer_receipt" as const, amountPaisa: 150_000, businessDate: today, method: "cash" as const };
    await t.mutation(api.stitching.addPayment, p);
    await t.mutation(api.stitching.addPayment, p);
    expect((await t.query(api.stitching.get, { ...a, id: o.id })).totals.customerBalance).toBe(50_000);
    await expect(t.mutation(api.stitching.addPayment, { ...p, idempotencyKey: key(), amountPaisa: 60_000 })).rejects.toThrow(/only owes PKR 500.00/);
    await expect(t.mutation(api.stitching.addPayment, { ...p, idempotencyKey: key(), direction: "tailor_payout" })).rejects.toThrow(/No tailor/);
  });

  it("reassignment requires settling the previous tailor and keeps history", async () => {
    const { t, a, o, tailor } = await bookedOrder();
    const t2 = await t.mutation(api.tailors.create, { ...a, name: "Second Tailor", phone: "0322-9998887" });
    await t.mutation(api.stitching.assign, { ...a, id: o.id, tailorId: tailor.id, feePaisa: 120_000, date: today });
    await t.mutation(api.stitching.addPayment, { ...a, id: o.id, idempotencyKey: key(), direction: "tailor_payout", amountPaisa: 30_000, businessDate: today, method: "cash" });
    const re = { ...a, id: o.id, tailorId: t2.id, feePaisa: 100_000, date: today, fabricReturned: true, reason: "Too slow" };
    await expect(t.mutation(api.stitching.reassign, { ...re, previousFinalFeePaisa: 120_000 })).rejects.toThrow(/Settle the previous tailor/);
    await t.mutation(api.stitching.reassign, { ...re, previousFinalFeePaisa: 30_000 });
    const got = await t.query(api.stitching.get, { ...a, id: o.id });
    expect(got.assignments.map((x) => [x.status, x.feePaisa])).toEqual([["closed", 30_000], ["active", 100_000]]);
    expect(got.totals).toMatchObject({ tailorFee: 130_000, tailorPayable: 100_000, expectedMargin: 70_000 });
  });

  it("cancellation resolves money: keeps what customer paid, settles tailor at what was paid", async () => {
    const { t, a, o, tailor } = await bookedOrder();
    await t.mutation(api.stitching.assign, { ...a, id: o.id, tailorId: tailor.id, feePaisa: 120_000, date: today });
    await t.mutation(api.stitching.addPayment, { ...a, id: o.id, idempotencyKey: key(), direction: "customer_receipt", amountPaisa: 50_000, businessDate: today, method: "cash" });
    await expect(t.mutation(api.stitching.cancel, { ...a, id: o.id, reason: "x", fabricReturned: false })).rejects.toThrow(/Confirm the fabric/);
    await t.mutation(api.stitching.cancel, { ...a, id: o.id, reason: "Customer cancelled", fabricReturned: true });
    const got = await t.query(api.stitching.get, { ...a, id: o.id });
    expect(got.status).toBe("cancelled");
    expect(got.totals).toMatchObject({ customerBalance: 0, tailorPayable: 0, customerCharge: 50_000, tailorFee: 0 });
  });

  it("cancellation by agreement: refund part of the advance and pay the tailor for work done, in one step", async () => {
    const { t, a, o, tailor } = await bookedOrder();
    await t.mutation(api.stitching.assign, { ...a, id: o.id, tailorId: tailor.id, feePaisa: 120_000, date: today });
    await t.mutation(api.stitching.addPayment, { ...a, id: o.id, idempotencyKey: key(), direction: "customer_receipt", amountPaisa: 50_000, businessDate: today, method: "cash" });
    const c = { ...a, id: o.id, reason: "Customer cancelled", fabricReturned: true, method: "cash" as const, date: today };
    await expect(t.mutation(api.stitching.cancel, { ...c, customerRefundPaisa: 60_000 })).rejects.toThrow(/only paid/);
    await expect(t.mutation(api.stitching.cancel, { ...c, tailorPayPaisa: 130_000 })).rejects.toThrow(/only owed/);
    await t.mutation(api.stitching.cancel, { ...c, customerRefundPaisa: 20_000, tailorPayPaisa: 40_000 });
    const got = await t.query(api.stitching.get, { ...a, id: o.id });
    expect(got.status).toBe("cancelled");
    // We keep 30,000 of the 50,000 advance; tailor gets 40,000 of the 120,000 fee; nothing left open.
    expect(got.totals).toMatchObject({ customerReceived: 30_000, customerCharge: 30_000, customerBalance: 0, tailorFee: 40_000, tailorPaid: 40_000, tailorPayable: 0, expectedMargin: -10_000 });
    await expect(t.mutation(api.stitching.cancel, c)).rejects.toThrow(); // can't cancel (or pay) twice
  });
});

describe("access (SRS §13)", () => {
  it("operator B can't see A's orders; admin All Outlets sees them", async () => {
    const { t, a, b, tokens } = await world();
    const o = await t.mutation(api.stitching.create, {
      ...a, idempotencyKey: key(), bookingDate: today, customerName: "C", customerPhone: "0300-0000001",
      items: shirt, customerChargePaisa: 1, promisedDate: today,
    });
    expect(await t.query(api.stitching.list, b)).toEqual([]);
    await expect(t.query(api.stitching.get, { ...b, id: o.id })).rejects.toThrow(/NOT_FOUND/);
    await expect(t.mutation(api.stitching.addPayment, { ...b, id: o.id, idempotencyKey: key(), direction: "customer_receipt", amountPaisa: 1, businessDate: today, method: "cash" })).rejects.toThrow(/NOT_FOUND/);
    expect((await t.query(api.stitching.list, { token: tokens.admin, outletId: null })).length).toBe(1);
  });
});

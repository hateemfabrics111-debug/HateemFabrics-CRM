import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { audit } from "./lib/audit";
import { nextCode } from "./lib/counters";
import { assertBusinessDate, assertMm, assertPaisa, requireIdempotencyKey, todayKarachi } from "./lib/ledger";
import { makeLookup } from "./lib/lookup";
import { requireScope, scopeArgs, type Scope } from "./lib/scope";
import { clean, phoneDigits, required } from "./lib/text";
import { paymentDirection, paymentMethod, stitchStatus } from "./schema";

type Order = Doc<"stitchingOrders">;
type Status = Order["status"];
export const OPEN: Status[] = ["booked", "assigned", "with_tailor", "ready"];

// ---------- helpers ----------

async function loadOrder(ctx: QueryCtx, scope: Scope, id: Id<"stitchingOrders">) {
  const o = await ctx.db.get(id);
  if (!o || (scope.outlet && o.outletId !== scope.outlet._id)) throw new ConvexError("NOT_FOUND");
  return o;
}

async function writeScope(ctx: QueryCtx, args: { token: string; outletId: Id<"outlets"> | null; id: Id<"stitchingOrders"> }) {
  const scope = await requireScope(ctx, args.token, args.outletId, "write");
  return { scope, order: await loadOrder(ctx, scope, args.id) };
}

function expect(order: Order, allowed: Status[], action: string) {
  if (!allowed.includes(order.status)) throw new ConvexError(`Can't ${action}: order is ${order.status.replace("_", " ")}.`);
}

async function event(ctx: MutationCtx, order: Order, actorId: Id<"users">, type: string, toStatus?: Status, note?: string) {
  await ctx.db.insert("stitchingEvents", { orderId: order._id, type, fromStatus: order.status, toStatus, note, actorId });
}

const signed = (p: Doc<"stitchingPayments">) =>
  p.direction === "customer_receipt" || p.direction === "tailor_payout" ? p.amountPaisa : -p.amountPaisa;

/** Money position of an order. */
export async function balances(ctx: QueryCtx, order: Order) {
  const payments = await ctx.db.query("stitchingPayments").withIndex("by_order", (q) => q.eq("orderId", order._id)).collect();
  const assignments = await ctx.db.query("stitchingAssignments").withIndex("by_order", (q) => q.eq("orderId", order._id)).collect();
  const customerReceived = payments.filter((p) => p.direction.startsWith("customer")).reduce((s, p) => s + signed(p), 0);
  const paidByAssignment = new Map<string, number>();
  for (const p of payments) if (p.assignmentId) paidByAssignment.set(p.assignmentId, (paidByAssignment.get(p.assignmentId) ?? 0) + signed(p));
  const tailorFee = assignments.reduce((s, a) => s + a.feePaisa, 0);
  const tailorPaid = [...paidByAssignment.values()].reduce((s, x) => s + x, 0);
  return {
    payments, assignments, paidByAssignment,
    customerCharge: order.customerChargePaisa, customerReceived, customerBalance: order.customerChargePaisa - customerReceived,
    tailorFee, tailorPaid, tailorPayable: tailorFee - tailorPaid,
    expectedMargin: order.customerChargePaisa - tailorFee,
  };
}

async function currentAssignment(ctx: QueryCtx, order: Order) {
  const a = order.currentAssignmentId ? await ctx.db.get(order.currentAssignmentId) : null;
  if (!a || a.status !== "active") throw new ConvexError("Assign a tailor first.");
  return a;
}

async function activeTailor(ctx: QueryCtx, id: Id<"tailors">) {
  const t = await ctx.db.get(id);
  if (!t) throw new ConvexError("Tailor not found.");
  if (t.status !== "active") throw new ConvexError(`Tailor ${t.code} is inactive and can't take new work.`);
  return t;
}

/** Meters of a sale line already given to stitching (not released). */
async function allocatedMm(ctx: QueryCtx, saleLineId: Id<"saleLines">) {
  const rows = await ctx.db.query("stitchingAllocations").withIndex("by_saleLine", (q) => q.eq("saleLineId", saleLineId)).collect();
  return rows.filter((r) => !r.released).reduce((s, r) => s + r.mm, 0);
}

// ---------- create ----------

const item = v.object({
  garmentType: v.string(),
  qty: v.number(),
  measurements: v.array(v.object({ name: v.string(), value: v.string() })),
  design: v.optional(v.string()),
  instructions: v.optional(v.string()),
});

export const create = mutation({
  args: {
    ...scopeArgs,
    idempotencyKey: v.string(),
    bookingDate: v.string(),
    customerName: v.string(),
    customerPhone: v.string(),
    sourceType: v.union(v.literal("our_sale"), v.literal("own_fabric")),
    allocations: v.optional(v.array(v.object({ saleLineId: v.id("saleLines"), mm: v.number() }))),
    ownFabric: v.optional(v.object({ description: v.string(), mm: v.optional(v.number()), pieces: v.optional(v.number()), condition: v.optional(v.string()) })),
    items: v.array(item),
    customerChargePaisa: v.number(),
    promisedDate: v.string(),
    tailorReturnTarget: v.optional(v.string()),
    notes: v.optional(v.string()),
    tailor: v.optional(v.object({ tailorId: v.id("tailors"), feePaisa: v.number() })),
  },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "write");
    const outlet = scope.outlet!;
    requireIdempotencyKey(args.idempotencyKey);
    const existing = await ctx.db.query("stitchingOrders").withIndex("by_idempotency", (q) => q.eq("idempotencyKey", args.idempotencyKey)).unique();
    if (existing) return { id: existing._id, code: existing.code };

    assertBusinessDate(args.bookingDate, "Booking date");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(args.promisedDate)) throw new ConvexError("Promised delivery date is required.");
    if (args.promisedDate < args.bookingDate) throw new ConvexError("Promised date can't be before the booking date.");
    if (args.tailorReturnTarget && !/^\d{4}-\d{2}-\d{2}$/.test(args.tailorReturnTarget)) throw new ConvexError("Tailor return target is not a valid date.");
    assertPaisa(args.customerChargePaisa, "Customer stitching charge");
    const customerName = required(args.customerName, "Customer name", 120);
    const customerPhone = required(args.customerPhone, "Customer phone", 40);
    if (args.items.length === 0 || args.items.length > 20) throw new ConvexError("Add between 1 and 20 garments.");
    for (const [i, it] of args.items.entries()) {
      required(it.garmentType, `Garment ${i + 1} type`, 60);
      if (!Number.isInteger(it.qty) || it.qty < 1 || it.qty > 100) throw new ConvexError(`Garment ${i + 1} quantity must be 1–100.`);
    }

    // Fabric source
    let ownFabric: Order["ownFabric"];
    const allocations: { line: Doc<"saleLines">; mm: number }[] = [];
    if (args.sourceType === "own_fabric") {
      if (!args.ownFabric) throw new ConvexError("Describe the customer's fabric.");
      if (args.ownFabric.mm !== undefined) assertMm(args.ownFabric.mm, "Fabric meters");
      if (args.ownFabric.pieces !== undefined && (!Number.isInteger(args.ownFabric.pieces) || args.ownFabric.pieces < 1)) throw new ConvexError("Fabric pieces must be a whole number.");
      ownFabric = { ...args.ownFabric, description: required(args.ownFabric.description, "Fabric description", 300), condition: clean(args.ownFabric.condition, 200) };
    } else {
      if (!args.allocations?.length) throw new ConvexError("Pick the sale line(s) the fabric came from.");
      const wanted = new Map<string, number>();
      for (const a of args.allocations) {
        assertMm(a.mm, "Allocated meters");
        const line = await ctx.db.get(a.saleLineId);
        if (!line || line.outletId !== outlet._id) throw new ConvexError("Sale line not found in this outlet.");
        const sale = (await ctx.db.get(line.saleId))!;
        if (sale.status !== "posted") throw new ConvexError(`Sale ${sale.code} is reversed.`);
        const total = (wanted.get(line._id) ?? 0) + a.mm;
        wanted.set(line._id, total);
        const free = line.mm - (await allocatedMm(ctx, line._id));
        if (total > free) throw new ConvexError(`Only ${(free / 1000).toFixed(3)} m of that ${sale.code} line is left to allocate.`);
        allocations.push({ line, mm: a.mm });
      }
    }

    const code = await nextCode(ctx, "stitching", "STC-", 6);
    const orderId = await ctx.db.insert("stitchingOrders", {
      outletId: outlet._id, code, bookingDate: args.bookingDate, customerName, customerPhone, customerPhoneDigits: phoneDigits(customerPhone),
      sourceType: args.sourceType, ownFabric, promisedDate: args.promisedDate, tailorReturnTarget: args.tailorReturnTarget,
      status: "booked", customerChargePaisa: args.customerChargePaisa, notes: clean(args.notes, 500),
      createdBy: scope.user._id, idempotencyKey: args.idempotencyKey,
    });
    for (const it of args.items) {
      await ctx.db.insert("stitchingItems", {
        orderId, garmentType: it.garmentType.trim(), qty: it.qty,
        measurements: it.measurements.map((m) => ({ name: m.name.trim().slice(0, 40), value: m.value.trim().slice(0, 40) })).filter((m) => m.name && m.value).slice(0, 40),
        design: clean(it.design, 200), instructions: clean(it.instructions, 500),
      });
    }
    for (const a of allocations) {
      await ctx.db.insert("stitchingAllocations", { orderId, outletId: outlet._id, saleId: a.line.saleId, saleLineId: a.line._id, mm: a.mm, released: false });
    }
    let order = (await ctx.db.get(orderId))!;
    await event(ctx, { ...order, status: "booked" }, scope.user._id, "booked", "booked");

    if (args.tailor) {
      await assignTailor(ctx, scope, order, args.tailor.tailorId, args.tailor.feePaisa, args.bookingDate);
      order = (await ctx.db.get(orderId))!;
    }
    await audit(ctx, scope, { action: "stitching.create", entity: "stitchingOrders", entityId: orderId, after: { code, customerName, charge: args.customerChargePaisa } });
    return { id: orderId, code };
  },
});

async function assignTailor(ctx: MutationCtx, scope: Scope, order: Order, tailorId: Id<"tailors">, feePaisa: number, date: string) {
  const tailor = await activeTailor(ctx, tailorId);
  assertPaisa(feePaisa, "Tailor fee");
  const assignmentId = await ctx.db.insert("stitchingAssignments", {
    orderId: order._id, outletId: order.outletId, tailorId, feePaisa, assignedDate: date, status: "active",
  });
  await event(ctx, order, scope.user._id, "assigned", "assigned", `${tailor.code} ${tailor.name}`);
  await ctx.db.patch(order._id, { status: "assigned", currentAssignmentId: assignmentId });
}

// ---------- workflow ----------

/** booked → assigned. */
export const assign = mutation({
  args: { ...scopeArgs, id: v.id("stitchingOrders"), tailorId: v.id("tailors"), feePaisa: v.number(), date: v.string() },
  handler: async (ctx, args) => {
    const { scope, order } = await writeScope(ctx, args);
    expect(order, ["booked"], "assign");
    assertBusinessDate(args.date, "Assignment date");
    await assignTailor(ctx, scope, order, args.tailorId, args.feePaisa, args.date);
  },
});

/**
 * Move the work to another tailor. The fabric must be back with the shop and the previous tailor settled:
 * their final fee (can be lowered to what was fairly earned) must equal what they've been paid.
 */
export const reassign = mutation({
  args: {
    ...scopeArgs, id: v.id("stitchingOrders"), tailorId: v.id("tailors"), feePaisa: v.number(), date: v.string(),
    previousFinalFeePaisa: v.number(), fabricReturned: v.boolean(), reason: v.string(),
  },
  handler: async (ctx, args) => {
    const { scope, order } = await writeScope(ctx, args);
    expect(order, ["assigned", "with_tailor", "ready"], "reassign");
    assertBusinessDate(args.date, "Reassignment date");
    const reason = required(args.reason, "Reason", 300);
    if (!args.fabricReturned) throw new ConvexError("Confirm the fabric is back from the previous tailor first.");
    const prev = await currentAssignment(ctx, order);
    if (prev.tailorId === args.tailorId) throw new ConvexError("Choose a different tailor.");
    assertPaisa(args.previousFinalFeePaisa, "Previous tailor's final fee");
    const b = await balances(ctx, order);
    const paid = b.paidByAssignment.get(prev._id) ?? 0;
    if (args.previousFinalFeePaisa !== paid) {
      throw new ConvexError(`Settle the previous tailor first: paid PKR ${(paid / 100).toFixed(2)}, final fee entered PKR ${(args.previousFinalFeePaisa / 100).toFixed(2)}.`);
    }
    await ctx.db.patch(prev._id, { status: "closed", feePaisa: args.previousFinalFeePaisa, closeReason: reason });
    await event(ctx, order, scope.user._id, "reassigned", undefined, reason);
    await assignTailor(ctx, scope, order, args.tailorId, args.feePaisa, args.date);
    await audit(ctx, scope, { action: "stitching.reassign", entity: "stitchingOrders", entityId: order._id, before: { assignment: prev._id, fee: prev.feePaisa }, after: { tailorId: args.tailorId, fee: args.feePaisa }, reason });
  },
});

/** assigned → with_tailor: fabric handed to the tailor. */
export const handover = mutation({
  args: { ...scopeArgs, id: v.id("stitchingOrders"), date: v.string(), qty: v.number(), condition: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { scope, order } = await writeScope(ctx, args);
    expect(order, ["assigned"], "hand over");
    assertBusinessDate(args.date, "Handover date");
    if (!Number.isInteger(args.qty) || args.qty < 1) throw new ConvexError("Handover quantity must be at least 1.");
    const a = await currentAssignment(ctx, order);
    await ctx.db.patch(a._id, { handover: { date: args.date, qty: args.qty, condition: clean(args.condition, 200) } });
    await event(ctx, order, scope.user._id, "handover", "with_tailor", clean(args.condition, 200));
    await ctx.db.patch(order._id, { status: "with_tailor" });
  },
});

/** with_tailor → ready: finished garments back in the shop. */
export const markReady = mutation({
  args: { ...scopeArgs, id: v.id("stitchingOrders"), date: v.string(), qty: v.number(), quality: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { scope, order } = await writeScope(ctx, args);
    expect(order, ["with_tailor"], "mark ready");
    assertBusinessDate(args.date, "Return date");
    if (!Number.isInteger(args.qty) || args.qty < 1) throw new ConvexError("Returned quantity must be at least 1.");
    const a = await currentAssignment(ctx, order);
    await ctx.db.patch(a._id, { returned: { date: args.date, qty: args.qty, quality: clean(args.quality, 200) } });
    await event(ctx, order, scope.user._id, "ready", "ready", clean(args.quality, 200));
    await ctx.db.patch(order._id, { status: "ready" });
  },
});

/** ready → delivered. Allowed with an unpaid balance (flagged). */
export const deliver = mutation({
  args: { ...scopeArgs, id: v.id("stitchingOrders"), date: v.string() },
  handler: async (ctx, args) => {
    const { scope, order } = await writeScope(ctx, args);
    expect(order, ["ready"], "deliver");
    assertBusinessDate(args.date, "Delivery date");
    const b = await balances(ctx, order);
    const note = b.customerBalance > 0 ? `Delivered with PKR ${(b.customerBalance / 100).toFixed(2)} unpaid` : undefined;
    await event(ctx, order, scope.user._id, "delivered", "delivered", note);
    await ctx.db.patch(order._id, { status: "delivered", deliveredDate: args.date });
    return { unpaidPaisa: Math.max(0, b.customerBalance) };
  },
});

/** ready/delivered → with_tailor (same tailor). History kept. */
export const rework = mutation({
  args: { ...scopeArgs, id: v.id("stitchingOrders"), reason: v.string() },
  handler: async (ctx, args) => {
    const { scope, order } = await writeScope(ctx, args);
    expect(order, ["ready", "delivered"], "send for rework");
    const reason = required(args.reason, "Reason", 300);
    const a = await currentAssignment(ctx, order);
    await ctx.db.patch(a._id, { returned: undefined });
    await event(ctx, order, scope.user._id, "rework", "with_tailor", reason);
    await ctx.db.patch(order._id, { status: "with_tailor", deliveredDate: undefined });
  },
});

/**
 * Cancel before delivery. Financial resolution is explicit: the customer charge becomes what the
 * customer has paid (kept as cancellation charge, or refund first), and the tailor's fee becomes what
 * they've been paid. Sale allocations are released; the fabric sale itself is unchanged.
 */
export const cancel = mutation({
  args: {
    ...scopeArgs, id: v.id("stitchingOrders"), reason: v.string(), fabricReturned: v.boolean(),
    /** Settled by mutual agreement: refund some/all/none of what the customer paid, pay the tailor some/none of their fee. */
    customerRefundPaisa: v.optional(v.number()),
    tailorPayPaisa: v.optional(v.number()),
    method: v.optional(paymentMethod),
    date: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { scope, order } = await writeScope(ctx, args);
    expect(order, OPEN, "cancel");
    const reason = required(args.reason, "Reason", 300);
    if (!args.fabricReturned) throw new ConvexError("Confirm the fabric has been returned to the shop or customer.");
    const date = args.date ?? todayKarachi();
    assertBusinessDate(date, "Cancel date");
    const refund = args.customerRefundPaisa ?? 0;
    const pay = args.tailorPayPaisa ?? 0;
    assertPaisa(refund, "Refund");
    assertPaisa(pay, "Tailor payment");
    let b = await balances(ctx, order);
    const pkr = (p: number) => `PKR ${(p / 100).toFixed(2)}`;
    if (refund > b.customerReceived) throw new ConvexError(`Customer has only paid ${pkr(b.customerReceived)}.`);
    const active = order.currentAssignmentId ? await ctx.db.get(order.currentAssignmentId) : null;
    const owed = active && active.status === "active" ? active.feePaisa - (b.paidByAssignment.get(active._id) ?? 0) : 0;
    if (pay > owed) throw new ConvexError(owed ? `Tailor is only owed ${pkr(owed)}.` : "No tailor to pay on this order.");
    const method = args.method ?? "cash";
    const settle = async (direction: "customer_refund" | "tailor_payout", amountPaisa: number) => {
      await ctx.db.insert("stitchingPayments", {
        orderId: order._id, outletId: order.outletId, direction, amountPaisa, businessDate: date, method,
        assignmentId: direction === "tailor_payout" ? active!._id : undefined, tailorId: direction === "tailor_payout" ? active!.tailorId : undefined,
        reference: "On cancel", actorId: scope.user._id, idempotencyKey: `${order._id}:cancel:${direction}`,
      });
      await event(ctx, order, scope.user._id, "payment", undefined, `${direction.replace(/_/g, " ")} ${pkr(amountPaisa)} (on cancel)`);
    };
    if (refund) await settle("customer_refund", refund);
    if (pay) await settle("tailor_payout", pay);
    if (refund || pay) b = await balances(ctx, order);
    for (const a of b.assignments) {
      const paid = b.paidByAssignment.get(a._id) ?? 0;
      await ctx.db.patch(a._id, { feePaisa: paid, status: "closed", closeReason: a.status === "active" ? `Order cancelled: ${reason}` : a.closeReason });
    }
    const allocs = await ctx.db.query("stitchingAllocations").withIndex("by_order", (q) => q.eq("orderId", order._id)).collect();
    for (const al of allocs) await ctx.db.patch(al._id, { released: true });
    await ctx.db.patch(order._id, { status: "cancelled", customerChargePaisa: b.customerReceived });
    await event(ctx, order, scope.user._id, "cancelled", "cancelled", reason);
    await audit(ctx, scope, {
      action: "stitching.cancel", entity: "stitchingOrders", entityId: order._id,
      before: { status: order.status, charge: order.customerChargePaisa, tailorFee: b.tailorFee },
      after: { status: "cancelled", charge: b.customerReceived, tailorFee: b.tailorPaid, refund, tailorPay: pay }, reason,
    });
  },
});

/** Change agreed customer charge or current tailor fee. Never below what's already been paid. */
export const updateCharges = mutation({
  args: { ...scopeArgs, id: v.id("stitchingOrders"), customerChargePaisa: v.number(), tailorFeePaisa: v.optional(v.number()), reason: v.string() },
  handler: async (ctx, args) => {
    const { scope, order } = await writeScope(ctx, args);
    expect(order, [...OPEN, "delivered"], "change charges");
    const reason = required(args.reason, "Reason", 300);
    assertPaisa(args.customerChargePaisa, "Customer charge");
    const b = await balances(ctx, order);
    if (args.customerChargePaisa < b.customerReceived) throw new ConvexError("Customer charge can't be less than what the customer has already paid. Record a refund first.");
    const before = { customerCharge: order.customerChargePaisa, tailorFee: undefined as number | undefined };
    if (args.tailorFeePaisa !== undefined) {
      assertPaisa(args.tailorFeePaisa, "Tailor fee");
      const a = await currentAssignment(ctx, order);
      if (args.tailorFeePaisa < (b.paidByAssignment.get(a._id) ?? 0)) throw new ConvexError("Tailor fee can't be less than what the tailor has already been paid.");
      before.tailorFee = a.feePaisa;
      await ctx.db.patch(a._id, { feePaisa: args.tailorFeePaisa });
    }
    await ctx.db.patch(order._id, { customerChargePaisa: args.customerChargePaisa });
    await event(ctx, order, scope.user._id, "charges", undefined, reason);
    await audit(ctx, scope, { action: "stitching.charges", entity: "stitchingOrders", entityId: order._id, before, after: { customerCharge: args.customerChargePaisa, tailorFee: args.tailorFeePaisa }, reason });
  },
});

export const updateDates = mutation({
  args: { ...scopeArgs, id: v.id("stitchingOrders"), promisedDate: v.string(), tailorReturnTarget: v.optional(v.string()), reason: v.string() },
  handler: async (ctx, args) => {
    const { scope, order } = await writeScope(ctx, args);
    expect(order, OPEN, "change dates");
    const reason = required(args.reason, "Reason", 300);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(args.promisedDate) || args.promisedDate < order.bookingDate) throw new ConvexError("Promised date must be on or after the booking date.");
    await ctx.db.patch(order._id, { promisedDate: args.promisedDate, tailorReturnTarget: args.tailorReturnTarget || undefined });
    await event(ctx, order, scope.user._id, "dates", undefined, `${order.promisedDate} → ${args.promisedDate}: ${reason}`);
  },
});

/** Customer receipts/refunds and tailor payouts/reversals. No overpayment. Idempotent. */
export const addPayment = mutation({
  args: {
    ...scopeArgs, id: v.id("stitchingOrders"), idempotencyKey: v.string(), direction: paymentDirection,
    amountPaisa: v.number(), businessDate: v.string(), method: paymentMethod, reference: v.optional(v.string()),
    assignmentId: v.optional(v.id("stitchingAssignments")),
  },
  handler: async (ctx, args) => {
    const { scope, order } = await writeScope(ctx, args);
    requireIdempotencyKey(args.idempotencyKey);
    const dup = await ctx.db.query("stitchingPayments").withIndex("by_idempotency", (q) => q.eq("idempotencyKey", args.idempotencyKey)).unique();
    if (dup) return dup._id;
    assertBusinessDate(args.businessDate, "Payment date");
    assertPaisa(args.amountPaisa, "Amount");
    if (args.amountPaisa === 0) throw new ConvexError("Amount must be more than 0.");
    const b = await balances(ctx, order);
    const pkr = (p: number) => `PKR ${(p / 100).toFixed(2)}`;
    let assignment: Doc<"stitchingAssignments"> | null = null;

    switch (args.direction) {
      case "customer_receipt":
        if (order.status === "cancelled") throw new ConvexError("Order is cancelled.");
        if (args.amountPaisa > b.customerBalance) throw new ConvexError(`Customer only owes ${pkr(b.customerBalance)}.`);
        break;
      case "customer_refund":
        if (args.amountPaisa > b.customerReceived) throw new ConvexError(`Customer has only paid ${pkr(b.customerReceived)}.`);
        break;
      default: {
        assignment = args.assignmentId ? await ctx.db.get(args.assignmentId) : order.currentAssignmentId ? await ctx.db.get(order.currentAssignmentId) : null;
        if (!assignment || assignment.orderId !== order._id) throw new ConvexError("No tailor assigned to pay.");
        const paid = b.paidByAssignment.get(assignment._id) ?? 0;
        if (args.direction === "tailor_payout" && args.amountPaisa > assignment.feePaisa - paid) throw new ConvexError(`Tailor is only owed ${pkr(assignment.feePaisa - paid)}.`);
        if (args.direction === "tailor_payout_reversal" && args.amountPaisa > paid) throw new ConvexError(`Tailor has only been paid ${pkr(paid)}.`);
      }
    }
    const id = await ctx.db.insert("stitchingPayments", {
      orderId: order._id, outletId: order.outletId, direction: args.direction, assignmentId: assignment?._id, tailorId: assignment?.tailorId,
      amountPaisa: args.amountPaisa, businessDate: args.businessDate, method: args.method, reference: clean(args.reference, 60),
      actorId: scope.user._id, idempotencyKey: args.idempotencyKey,
    });
    await event(ctx, order, scope.user._id, "payment", undefined, `${args.direction.replace(/_/g, " ")} ${pkr(args.amountPaisa)}`);
    await audit(ctx, scope, { action: `stitching.${args.direction}`, entity: "stitchingOrders", entityId: order._id, after: { amount: args.amountPaisa, method: args.method } });
    return id;
  },
});

// ---------- queries ----------

export const list = query({
  args: {
    ...scopeArgs,
    status: v.optional(v.union(stitchStatus, v.literal("open"), v.literal("overdue"), v.literal("due_today"))),
    tailorId: v.optional(v.id("tailors")),
    sourceType: v.optional(v.union(v.literal("our_sale"), v.literal("own_fabric"))),
    search: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "read");
    const rows = scope.outlet
      ? await ctx.db.query("stitchingOrders").withIndex("by_outlet_booking", (q) => q.eq("outletId", scope.outlet!._id)).order("desc").take(500)
      : await ctx.db.query("stitchingOrders").withIndex("by_booking").order("desc").take(500);
    const today = todayKarachi();
    const get = makeLookup(ctx);
    const term = args.search?.trim().toLowerCase();
    const out = [];
    for (const o of rows) {
      const isOpen = OPEN.includes(o.status);
      const overdue = isOpen && o.promisedDate < today;
      const dueToday = isOpen && o.promisedDate === today;
      if (args.status === "open" && !isOpen) continue;
      if (args.status === "overdue" && !overdue) continue;
      if (args.status === "due_today" && !dueToday) continue;
      if (args.status && !["open", "overdue", "due_today"].includes(args.status) && o.status !== args.status) continue;
      if (args.sourceType && o.sourceType !== args.sourceType) continue;
      if (term && ![o.code, o.customerName, o.customerPhone].some((x) => x.toLowerCase().includes(term))) continue;
      const assignment = o.currentAssignmentId ? await get(o.currentAssignmentId) : null;
      if (args.tailorId && assignment?.tailorId !== args.tailorId) continue;
      const b = await balances(ctx, o);
      out.push({
        _id: o._id, code: o.code, bookingDate: o.bookingDate, promisedDate: o.promisedDate, deliveredDate: o.deliveredDate,
        status: o.status, sourceType: o.sourceType, customerName: o.customerName, customerPhone: o.customerPhone,
        outletCode: (await get(o.outletId))?.code ?? "?",
        tailorName: assignment ? (await get(assignment.tailorId))?.name ?? "?" : null,
        overdue, dueToday,
        customerCharge: b.customerCharge, customerBalance: b.customerBalance, tailorFee: b.tailorFee, tailorPayable: b.tailorPayable, expectedMargin: b.expectedMargin,
      });
    }
    return out;
  },
});

export const get = query({
  args: { ...scopeArgs, id: v.id("stitchingOrders") },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "read");
    const o = await loadOrder(ctx, scope, args.id);
    const get = makeLookup(ctx);
    const b = await balances(ctx, o);
    const items = await ctx.db.query("stitchingItems").withIndex("by_order", (q) => q.eq("orderId", o._id)).collect();
    const allocs = await ctx.db.query("stitchingAllocations").withIndex("by_order", (q) => q.eq("orderId", o._id)).collect();
    const events = await ctx.db.query("stitchingEvents").withIndex("by_order", (q) => q.eq("orderId", o._id)).collect();
    const today = todayKarachi();
    return {
      ...o,
      outlet: await get(o.outletId),
      overdue: OPEN.includes(o.status) && o.promisedDate < today,
      items,
      allocations: await Promise.all(allocs.map(async (a) => {
        const line = await get(a.saleLineId);
        return { ...a, saleCode: (await get(a.saleId))?.code, articleCode: line ? (await get(line.articleId))?.code : undefined, articleName: line ? (await get(line.articleId))?.name : undefined };
      })),
      assignments: await Promise.all(b.assignments.map(async (a) => ({
        ...a, tailor: await get(a.tailorId), paidPaisa: b.paidByAssignment.get(a._id) ?? 0,
      }))),
      payments: await Promise.all(b.payments.map(async (p) => ({ ...p, actor: (await get(p.actorId))?.name ?? "?" }))),
      events: await Promise.all(events.map(async (e) => ({ ...e, actor: (await get(e.actorId))?.name ?? "?" }))),
      totals: {
        customerCharge: b.customerCharge, customerReceived: b.customerReceived, customerBalance: b.customerBalance,
        tailorFee: b.tailorFee, tailorPaid: b.tailorPaid, tailorPayable: b.tailorPayable, expectedMargin: b.expectedMargin,
      },
    };
  },
});

/** Sale lines in this outlet (by sale code) with meters still free for stitching. */
export const saleLinesForStitching = query({
  args: { ...scopeArgs, saleCode: v.string() },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "read");
    if (!scope.outlet) return null;
    const code = args.saleCode.trim().toUpperCase();
    const sales = await ctx.db.query("sales").withIndex("by_outlet_date", (q) => q.eq("outletId", scope.outlet!._id)).order("desc").take(500);
    const sale = sales.find((s) => s.code === code || s.externalRef?.toUpperCase() === code);
    if (!sale) return null;
    const get = makeLookup(ctx);
    const lines = await ctx.db.query("saleLines").withIndex("by_sale", (q) => q.eq("saleId", sale._id)).collect();
    return {
      sale: { _id: sale._id, code: sale.code, businessDate: sale.businessDate, status: sale.status },
      lines: await Promise.all(lines.map(async (l) => ({
        _id: l._id, mm: l.mm, freeMm: l.mm - (await allocatedMm(ctx, l._id)),
        articleCode: (await get(l.articleId))?.code ?? "?", articleName: (await get(l.articleId))?.name ?? "?",
      }))),
    };
  },
});

/** Autofill the customer's name from their last order at this outlet. */
export const customerByPhone = query({
  args: { ...scopeArgs, phone: v.string() },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "read");
    const digits = phoneDigits(args.phone);
    if (!scope.outlet || !digits) return null;
    const last = await ctx.db.query("stitchingOrders").withIndex("by_outlet_phone", (q) => q.eq("outletId", scope.outlet!._id).eq("customerPhoneDigits", digits)).order("desc").first();
    return last ? { name: last.customerName, orders: 1 } : null;
  },
});

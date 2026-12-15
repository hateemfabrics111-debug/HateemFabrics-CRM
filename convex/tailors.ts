import { ConvexError, v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { audit } from "./lib/audit";
import { nextCode } from "./lib/counters";
import { assertPaisa } from "./lib/ledger";
import { requireScope, scopeArgs, type Scope } from "./lib/scope";
import { clean, normalizeName, phoneDigits, required } from "./lib/text";
import { status } from "./schema";

const fields = {
  name: v.string(),
  phone: v.string(),
  address: v.optional(v.string()),
  specialty: v.optional(v.string()),
  defaultRatePaisa: v.optional(v.number()),
  notes: v.optional(v.string()),
};

function prepare(a: { name: string; phone: string; address?: string; specialty?: string; defaultRatePaisa?: number; notes?: string }) {
  const name = required(a.name, "Tailor name", 120);
  const phone = required(a.phone, "Phone", 40);
  if (a.defaultRatePaisa !== undefined) assertPaisa(a.defaultRatePaisa, "Default rate");
  return {
    name, normalizedName: normalizeName(name), phone, phoneDigits: phoneDigits(phone),
    address: clean(a.address, 300), specialty: clean(a.specialty, 80), defaultRatePaisa: a.defaultRatePaisa, notes: clean(a.notes, 500),
  };
}

async function duplicates(ctx: QueryCtx, normalized: string, digits: string | undefined, exclude?: Id<"tailors">) {
  const byName = await ctx.db.query("tailors").withIndex("by_normalizedName", (q) => q.eq("normalizedName", normalized)).take(5);
  const byPhone = digits ? await ctx.db.query("tailors").withIndex("by_phoneDigits", (q) => q.eq("phoneDigits", digits)).take(5) : [];
  const map = new Map([...byName, ...byPhone].filter((t) => t._id !== exclude).map((t) => [t._id, t]));
  return [...map.values()].map((t) => ({ _id: t._id, code: t.code, name: t.name, phone: t.phone }));
}

/** Workload and payable for one tailor, limited to the caller's outlet (all outlets for admin All mode). */
async function tailorStats(ctx: QueryCtx, scope: Scope, tailorId: Id<"tailors">) {
  const assignments = (await ctx.db.query("stitchingAssignments").withIndex("by_tailor", (q) => q.eq("tailorId", tailorId)).collect())
    .filter((a) => !scope.outlet || a.outletId === scope.outlet._id);
  let payablePaisa = 0;
  for (const a of assignments) {
    const pays = await ctx.db.query("stitchingPayments").withIndex("by_assignment", (q) => q.eq("assignmentId", a._id)).collect();
    const paid = pays.reduce((s, p) => s + (p.direction === "tailor_payout" ? p.amountPaisa : p.direction === "tailor_payout_reversal" ? -p.amountPaisa : 0), 0);
    payablePaisa += a.feePaisa - paid;
  }
  return { activeOrders: assignments.filter((a) => a.status === "active").length, payablePaisa };
}

export const list = query({
  args: { ...scopeArgs, search: v.optional(v.string()), includeInactive: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "read");
    const term = args.search?.trim();
    const rows = term
      ? await ctx.db.query("tailors").withSearchIndex("search", (q) => (args.includeInactive ? q.search("searchText", term) : q.search("searchText", term).eq("status", "active"))).take(100)
      : await ctx.db.query("tailors").order("desc").take(500);
    const visible = args.includeInactive || term ? rows : rows.filter((r) => r.status === "active");
    return Promise.all(visible.map(async (t) => ({ ...t, ...(await tailorStats(ctx, scope, t._id)) })));
  },
});

export const findDuplicates = query({
  args: { ...scopeArgs, name: v.string(), phone: v.optional(v.string()), excludeId: v.optional(v.id("tailors")) },
  handler: async (ctx, args) => {
    await requireScope(ctx, args.token, args.outletId, "read");
    const n = normalizeName(args.name);
    return n ? duplicates(ctx, n, phoneDigits(args.phone), args.excludeId) : [];
  },
});

export const create = mutation({
  args: { ...scopeArgs, ...fields, confirmDuplicate: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "read");
    const data = prepare(args);
    if (!args.confirmDuplicate && (await duplicates(ctx, data.normalizedName, data.phoneDigits)).length) throw new ConvexError("POSSIBLE_DUPLICATE");
    const code = await nextCode(ctx, "tailor", "TLR-", 4);
    const id = await ctx.db.insert("tailors", {
      ...data, code, status: "active", createdBy: scope.user._id, createdByOutletId: scope.outlet?._id, searchText: `${code} ${data.name} ${data.specialty ?? ""}`,
    });
    await audit(ctx, scope, { action: "tailor.create", entity: "tailors", entityId: id, after: { code, ...data } });
    return { id, code };
  },
});

/** Corrections and deactivation: admin only. */
export const update = mutation({
  args: { ...scopeArgs, id: v.id("tailors"), ...fields, status, reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "read");
    if (scope.user.role !== "admin") throw new ConvexError("FORBIDDEN");
    const before = await ctx.db.get(args.id);
    if (!before) throw new ConvexError("NOT_FOUND");
    const data = { ...prepare(args), status: args.status };
    await ctx.db.patch(args.id, { ...data, searchText: `${before.code} ${data.name} ${data.specialty ?? ""}` });
    await audit(ctx, scope, { action: "tailor.update", entity: "tailors", entityId: args.id, before, after: data, reason: clean(args.reason, 300) });
  },
});

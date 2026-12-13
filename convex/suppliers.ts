import { ConvexError, v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { audit } from "./lib/audit";
import { nextCode } from "./lib/counters";
import { requireScope, scopeArgs } from "./lib/scope";
import { clean, normalizeName, phoneDigits, required } from "./lib/text";
import { status } from "./schema";

const fields = {
  name: v.string(),
  phone: v.optional(v.string()),
  contactPerson: v.optional(v.string()),
  address: v.optional(v.string()),
};

function prepare(a: { name: string; phone?: string; contactPerson?: string; address?: string }) {
  const name = required(a.name, "Supplier name", 120);
  const phone = clean(a.phone, 40);
  return {
    name,
    normalizedName: normalizeName(name),
    phone,
    phoneDigits: phoneDigits(phone),
    contactPerson: clean(a.contactPerson, 80),
    address: clean(a.address, 300),
  };
}

async function duplicates(ctx: QueryCtx, normalized: string, digits: string | undefined, exclude?: Id<"suppliers">) {
  const byName = await ctx.db.query("suppliers").withIndex("by_normalizedName", (q) => q.eq("normalizedName", normalized)).take(5);
  const byPhone = digits
    ? await ctx.db.query("suppliers").withIndex("by_phoneDigits", (q) => q.eq("phoneDigits", digits)).take(5)
    : [];
  const map = new Map([...byName, ...byPhone].filter((s) => s._id !== exclude).map((s) => [s._id, s]));
  return [...map.values()].map((s) => ({ _id: s._id, code: s.code, name: s.name, phone: s.phone ?? null }));
}

/** Shared list across outlets. Search matches name or code. */
export const list = query({
  args: { ...scopeArgs, search: v.optional(v.string()), includeInactive: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    await requireScope(ctx, args.token, args.outletId, "read");
    const term = args.search?.trim();
    const rows = term
      ? await ctx.db.query("suppliers").withSearchIndex("search", (q) =>
          args.includeInactive ? q.search("searchText", term) : q.search("searchText", term).eq("status", "active"),
        ).take(100)
      : await ctx.db.query("suppliers").order("desc").take(500);
    return args.includeInactive || term ? rows : rows.filter((r) => r.status === "active");
  },
});

export const findDuplicates = query({
  args: { ...scopeArgs, name: v.string(), phone: v.optional(v.string()), excludeId: v.optional(v.id("suppliers")) },
  handler: async (ctx, args) => {
    await requireScope(ctx, args.token, args.outletId, "read");
    const n = normalizeName(args.name);
    return n ? duplicates(ctx, n, phoneDigits(args.phone), args.excludeId) : [];
  },
});

/** Any signed-in user. Rejects possible duplicates unless confirmDuplicate is set. */
export const create = mutation({
  args: { ...scopeArgs, ...fields, confirmDuplicate: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "read");
    const data = prepare(args);
    if (!args.confirmDuplicate && (await duplicates(ctx, data.normalizedName, data.phoneDigits)).length) {
      throw new ConvexError("POSSIBLE_DUPLICATE");
    }
    const code = await nextCode(ctx, "supplier", "SUP-", 4);
    const id = await ctx.db.insert("suppliers", {
      ...data, code, status: "active",
      createdBy: scope.user._id, createdByOutletId: scope.outlet?._id,
      searchText: `${code} ${data.name}`,
    });
    await audit(ctx, scope, { action: "supplier.create", entity: "suppliers", entityId: id, after: { code, ...data } });
    return { id, code };
  },
});

/** Shared master correction: admin only. */
export const update = mutation({
  args: { ...scopeArgs, id: v.id("suppliers"), ...fields, status, reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "read");
    if (scope.user.role !== "admin") throw new ConvexError("FORBIDDEN");
    const before = await ctx.db.get(args.id);
    if (!before) throw new ConvexError("NOT_FOUND");
    const data = { ...prepare(args), status: args.status, searchText: `${before.code} ${args.name.trim()}` };
    await ctx.db.patch(args.id, data);
    await audit(ctx, scope, {
      action: "supplier.update", entity: "suppliers", entityId: args.id,
      before: { name: before.name, phone: before.phone, contactPerson: before.contactPerson, address: before.address, status: before.status },
      after: data, reason: clean(args.reason, 300),
    });
  },
});

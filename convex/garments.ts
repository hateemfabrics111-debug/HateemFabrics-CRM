import { ConvexError, v } from "convex/values";
import { mutation, query, type QueryCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { audit } from "./lib/audit";
import { nextCode } from "./lib/counters";
import { requireScope, scopeArgs } from "./lib/scope";
import { normalizeName, required } from "./lib/text";
import { status } from "./schema";

/** Garment types picked on stitching orders (Kurta, Shalwar kameez…). Shared by all outlets: anyone adds, admin edits. */

async function assertUnique(ctx: QueryCtx, normalizedName: string, exclude?: Id<"garments">) {
  const same = await ctx.db.query("garments").withIndex("by_normalizedName", (q) => q.eq("normalizedName", normalizedName)).first();
  if (same && same._id !== exclude) throw new ConvexError(`"${same.name}" is already in the garment list.`);
}

export const list = query({
  args: { ...scopeArgs, includeInactive: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    await requireScope(ctx, args.token, args.outletId, "read");
    const rows = await ctx.db.query("garments").take(500);
    return rows.filter((g) => args.includeInactive || g.status === "active").sort((a, b) => a.name.localeCompare(b.name));
  },
});

export const create = mutation({
  args: { ...scopeArgs, name: v.string() },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "read");
    const name = required(args.name, "Garment name", 60);
    const normalizedName = normalizeName(name);
    await assertUnique(ctx, normalizedName);
    const code = await nextCode(ctx, "garment", "GRM-", 3);
    const id = await ctx.db.insert("garments", { code, name, normalizedName, status: "active", createdBy: scope.user._id, createdByOutletId: scope.outlet?._id });
    await audit(ctx, scope, { action: "garment.create", entity: "garments", entityId: id, after: { code, name } });
    return { id, code };
  },
});

/** Rename or deactivate: admin only. Past orders keep the name they were booked with. */
export const update = mutation({
  args: { ...scopeArgs, id: v.id("garments"), name: v.string(), status },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "read");
    if (scope.user.role !== "admin") throw new ConvexError("FORBIDDEN");
    const before = await ctx.db.get(args.id);
    if (!before) throw new ConvexError("NOT_FOUND");
    const name = required(args.name, "Garment name", 60);
    const normalizedName = normalizeName(name);
    await assertUnique(ctx, normalizedName, args.id);
    await ctx.db.patch(args.id, { name, normalizedName, status: args.status });
    await audit(ctx, scope, { action: "garment.update", entity: "garments", entityId: args.id, before, after: { name, status: args.status } });
  },
});

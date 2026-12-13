import { ConvexError, v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { audit } from "./lib/audit";
import { requireAdmin, requireUser } from "./lib/session";
import { required } from "./lib/text";
import { status } from "./schema";

/** Outlets the caller may see: admin = all, operator = own. */
export const list = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const user = await requireUser(ctx, token);
    const all = await ctx.db.query("outlets").collect();
    const visible = user.role === "admin" ? all : all.filter((o) => o.code === user.outletCode && o.status === "active");
    return visible.sort((a, b) => a.code.localeCompare(b.code));
  },
});

export const create = mutation({
  args: { token: v.string(), code: v.string(), name: v.string() },
  handler: async (ctx, args) => {
    const user = await requireAdmin(ctx, args.token);
    const code = required(args.code, "Code", 10).toUpperCase();
    if (!/^[A-Z0-9-]+$/.test(code)) throw new ConvexError("Code may contain only letters, digits and dashes.");
    const name = required(args.name, "Name", 80);
    const dup = await ctx.db.query("outlets").withIndex("by_code", (q) => q.eq("code", code)).unique();
    if (dup) throw new ConvexError(`Outlet code ${code} already exists.`);
    const id = await ctx.db.insert("outlets", { code, name, status: "active" });
    await audit(ctx, { user, outlet: null }, { action: "outlet.create", entity: "outlets", entityId: id, after: { code, name } });
    return id;
  },
});

/** Rename or (de)activate. Code is immutable; deactivation keeps history. */
export const update = mutation({
  args: { token: v.string(), id: v.id("outlets"), name: v.string(), status },
  handler: async (ctx, args) => {
    const user = await requireAdmin(ctx, args.token);
    const before = await ctx.db.get(args.id);
    if (!before) throw new ConvexError("NOT_FOUND");
    const after = { name: required(args.name, "Name", 80), status: args.status };
    await ctx.db.patch(args.id, after);
    await audit(ctx, { user, outlet: null }, {
      action: "outlet.update", entity: "outlets", entityId: args.id,
      before: { name: before.name, status: before.status }, after,
    });
  },
});

/** One-time setup: `npx convex run outlets:seed`. Creates outlets A and B if missing. */
export const seed = internalMutation({
  args: {},
  handler: async (ctx) => {
    for (const [code, name] of [["A", "Outlet A"], ["B", "Outlet B"]]) {
      const exists = await ctx.db.query("outlets").withIndex("by_code", (q) => q.eq("code", code)).unique();
      if (!exists) await ctx.db.insert("outlets", { code, name, status: "active" });
    }
  },
});

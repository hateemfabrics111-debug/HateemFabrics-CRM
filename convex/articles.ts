import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { audit } from "./lib/audit";
import { requireScope, scopeArgs } from "./lib/scope";
import { clean, required } from "./lib/text";
import { status } from "./schema";

const fields = {
  name: v.string(),
  fabricType: v.optional(v.string()),
  color: v.optional(v.string()),
  design: v.optional(v.string()),
  description: v.optional(v.string()),
};

function prepare(a: { name: string; fabricType?: string; color?: string; design?: string; description?: string }) {
  return {
    name: required(a.name, "Article name", 120),
    fabricType: clean(a.fabricType, 60),
    color: clean(a.color, 60),
    design: clean(a.design, 80),
    description: clean(a.description, 500),
  };
}

const searchText = (code: string, a: ReturnType<typeof prepare>) =>
  [code, a.name, a.fabricType, a.color, a.design].filter(Boolean).join(" ");

export const list = query({
  args: { ...scopeArgs, search: v.optional(v.string()), includeInactive: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    await requireScope(ctx, args.token, args.outletId, "read");
    const term = args.search?.trim();
    const rows = term
      ? await ctx.db.query("articles").withSearchIndex("search", (q) =>
          args.includeInactive ? q.search("searchText", term) : q.search("searchText", term).eq("status", "active"),
        ).take(100)
      : await ctx.db.query("articles").order("desc").take(500);
    return args.includeInactive || term ? rows : rows.filter((r) => r.status === "active");
  },
});

/** Any signed-in user (purchase entry may create articles inline). */
export const create = mutation({
  args: { ...scopeArgs, code: v.string(), ...fields },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "read");
    const code = required(args.code, "Article code", 30).toUpperCase().replace(/\s+/g, "");
    if (!/^[A-Z0-9][A-Z0-9-_/.]*$/.test(code)) throw new ConvexError("Article code may contain letters, digits and - _ / .");
    const dup = await ctx.db.query("articles").withIndex("by_code", (q) => q.eq("code", code)).unique();
    if (dup) throw new ConvexError(`Article code ${code} already exists (${dup.name}).`);
    const data = prepare(args);
    const id = await ctx.db.insert("articles", {
      code, ...data, status: "active",
      createdBy: scope.user._id, createdByOutletId: scope.outlet?._id,
      searchText: searchText(code, data),
    });
    await audit(ctx, scope, { action: "article.create", entity: "articles", entityId: id, after: { code, ...data } });
    return { id, code };
  },
});

/** Shared master correction: admin only. Code is immutable (used in imports). */
export const update = mutation({
  args: { ...scopeArgs, id: v.id("articles"), ...fields, status, reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const scope = await requireScope(ctx, args.token, args.outletId, "read");
    if (scope.user.role !== "admin") throw new ConvexError("FORBIDDEN");
    const before = await ctx.db.get(args.id);
    if (!before) throw new ConvexError("NOT_FOUND");
    const data = prepare(args);
    await ctx.db.patch(args.id, { ...data, status: args.status, searchText: searchText(before.code, data) });
    await audit(ctx, scope, {
      action: "article.update", entity: "articles", entityId: args.id,
      before: { name: before.name, fabricType: before.fabricType, color: before.color, design: before.design, description: before.description, status: before.status },
      after: { ...data, status: args.status }, reason: clean(args.reason, 300),
    });
  },
});

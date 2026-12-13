import { v } from "convex/values";
import { query } from "./_generated/server";
import { tryLoadPinUsers } from "./lib/pins";
import { requireAdmin } from "./lib/session";

/** People configured in AUTH_PINS (never returns PINs), with last login. */
export const list = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    await requireAdmin(ctx, token);
    const configured = tryLoadPinUsers() ?? [];
    return Promise.all(
      configured.map(async (p) => {
        const u = await ctx.db.query("users").withIndex("by_externalId", (q) => q.eq("externalId", p.id)).unique();
        return { id: p.id, name: p.name, role: p.role, outletCode: p.outlet ?? null, lastLoginAt: u?.lastLoginAt ?? null };
      }),
    );
  },
});

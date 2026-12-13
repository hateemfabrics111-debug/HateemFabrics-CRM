import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { requireUser } from "./session";

/** Args for every outlet-scoped function. outletId null = admin "All outlets" (read-only). */
export const scopeArgs = { token: v.string(), outletId: v.union(v.id("outlets"), v.null()) };

export type Scope = { user: Doc<"users">; outlet: Doc<"outlets"> | null };

/**
 * Resolves who is calling and which outlet they act in. Operators are pinned to the
 * outlet in their AUTH_PINS entry, whatever the client sends. Writes need one active outlet.
 */
export async function requireScope(
  ctx: QueryCtx,
  token: string,
  outletId: Id<"outlets"> | null,
  mode: "read" | "write",
): Promise<Scope> {
  const user = await requireUser(ctx, token);

  if (user.role === "operator") {
    const outlet = await ctx.db
      .query("outlets")
      .withIndex("by_code", (q) => q.eq("code", user.outletCode ?? ""))
      .unique();
    if (!outlet || outlet.status !== "active") throw new ConvexError("OUTLET_UNAVAILABLE");
    if (outletId && outletId !== outlet._id) throw new ConvexError("FORBIDDEN");
    return { user, outlet };
  }

  if (!outletId) {
    if (mode === "write") throw new ConvexError("SELECT_OUTLET");
    return { user, outlet: null };
  }
  const outlet = await ctx.db.get(outletId);
  if (!outlet) throw new ConvexError("NOT_FOUND");
  if (mode === "write" && outlet.status !== "active") throw new ConvexError("OUTLET_INACTIVE");
  return { user, outlet };
}

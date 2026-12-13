import { ConvexError, v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { tryLoadPinUsers } from "./pins";

/** Add to the args of every protected function. */
export const sessionArgs = { token: v.string() };

export async function getUser(ctx: QueryCtx, token: string | null): Promise<Doc<"users"> | null> {
  if (!token) return null;
  const session = await ctx.db
    .query("sessions")
    .withIndex("by_token", (q) => q.eq("token", token))
    .unique();
  if (!session || session.expiresAt < Date.now()) return null;
  const user = await ctx.db.get(session.userId);
  if (!user) return null;
  // Removing someone from AUTH_PINS (or changing their role/outlet) revokes access immediately.
  const entry = tryLoadPinUsers()?.find((u) => u.id === user.externalId);
  if (!entry || entry.role !== user.role || entry.outlet !== user.outletCode) return null;
  return user;
}

export async function requireUser(ctx: QueryCtx, token: string): Promise<Doc<"users">> {
  const user = await getUser(ctx, token);
  if (!user) throw new ConvexError("UNAUTHENTICATED");
  return user;
}

export async function requireAdmin(ctx: QueryCtx, token: string): Promise<Doc<"users">> {
  const user = await requireUser(ctx, token);
  if (user.role !== "admin") throw new ConvexError("FORBIDDEN");
  return user;
}

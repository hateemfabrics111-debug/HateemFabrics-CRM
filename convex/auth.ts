import { v } from "convex/values";
import { internal } from "./_generated/api";
import { action, internalMutation, mutation, query } from "./_generated/server";
import { findByPin, tryLoadPinUsers } from "./lib/pins";
import { getUser } from "./lib/session";

export const SESSION_MS = 12 * 60 * 60 * 1000;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_DEVICE_FAILS = 5;
const MAX_GLOBAL_FAILS = 30;

type LoginResult = { ok: true; token: string } | { ok: false; error: string };

/** Action so the session token comes from a real CSPRNG. */
export const login = action({
  args: { pin: v.string(), deviceId: v.string() },
  handler: async (ctx, { pin, deviceId }): Promise<LoginResult> => {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const token = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return await ctx.runMutation(internal.auth.attemptLogin, { pin, deviceId: deviceId.slice(0, 64), token });
  },
});

export const attemptLogin = internalMutation({
  args: { pin: v.string(), deviceId: v.string(), token: v.string() },
  handler: async (ctx, { pin, deviceId, token }): Promise<LoginResult> => {
    const now = Date.now();
    const since = now - WINDOW_MS;
    const locked = { ok: false as const, error: "Too many attempts. Try again in 15 minutes." };

    const deviceFails = await ctx.db
      .query("loginFailures")
      .withIndex("by_device_at", (q) => q.eq("deviceId", deviceId).gte("at", since))
      .take(MAX_DEVICE_FAILS);
    if (deviceFails.length >= MAX_DEVICE_FAILS) return locked;
    const globalFails = await ctx.db
      .query("loginFailures")
      .withIndex("by_at", (q) => q.gte("at", since))
      .take(MAX_GLOBAL_FAILS);
    if (globalFails.length >= MAX_GLOBAL_FAILS) return locked;

    const users = tryLoadPinUsers();
    if (!users) return { ok: false, error: "Login is not set up yet. Ask the administrator to configure PINs." };
    const match = /^\d{6}$/.test(pin) ? findByPin(users, pin) : null;
    if (!match) {
      await ctx.db.insert("loginFailures", { deviceId, at: now });
      return { ok: false, error: "Incorrect PIN." };
    }

    const fields = { name: match.name, role: match.role, outletCode: match.outlet, lastLoginAt: now };
    const existing = await ctx.db
      .query("users")
      .withIndex("by_externalId", (q) => q.eq("externalId", match.id))
      .unique();
    const userId = existing
      ? (await ctx.db.replace(existing._id, { externalId: match.id, ...fields }), existing._id)
      : await ctx.db.insert("users", { externalId: match.id, ...fields });

    await ctx.db.insert("sessions", { token, userId, expiresAt: now + SESSION_MS });
    return { ok: true, token };
  },
});

export const me = query({
  args: { token: v.union(v.string(), v.null()) },
  handler: async (ctx, { token }) => {
    const user = await getUser(ctx, token);
    return user && { id: user._id, name: user.name, role: user.role, outletCode: user.outletCode ?? null };
  },
});

export const logout = mutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const session = await ctx.db
      .query("sessions")
      .withIndex("by_token", (q) => q.eq("token", token))
      .unique();
    if (session) await ctx.db.delete(session._id);
  },
});

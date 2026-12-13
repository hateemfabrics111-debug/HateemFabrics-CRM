"use client";

import { useQuery } from "convex/react";
import { createContext, useContext, useSyncExternalStore, type ReactNode } from "react";
import { api } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { useAuth } from "./AuthProvider";

const KEY = "hf.outlet";
const listeners = new Set<() => void>();
const store = {
  get: () => localStorage.getItem(KEY),
  set(v: string) {
    localStorage.setItem(KEY, v);
    listeners.forEach((l) => l());
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
};

type ScopeState = {
  outlets: Doc<"outlets">[];
  /** Current outlet, or null for admin "All outlets". */
  outlet: Doc<"outlets"> | null;
  isAll: boolean;
  /** Transactions allowed (one active outlet selected). */
  canWrite: boolean;
  isAdmin: boolean;
  setOutlet: (id: Id<"outlets"> | "all") => void;
  /** Spread into every scoped Convex call. */
  args: { token: string; outletId: Id<"outlets"> | null };
};

const ScopeContext = createContext<ScopeState | null>(null);

export function ScopeProvider({ children }: { children: ReactNode }) {
  const { token, user } = useAuth();
  const outlets = useQuery(api.outlets.list, token ? { token } : "skip");
  const stored = useSyncExternalStore(store.subscribe, store.get, () => null);

  if (!token || !user || outlets === undefined) {
    return <div style={{ padding: 32, color: "var(--hf-text-muted)" }}>Loading…</div>;
  }

  const isAdmin = user.role === "admin";
  const outlet = isAdmin ? (outlets.find((o) => o._id === stored) ?? null) : (outlets[0] ?? null);

  if (!isAdmin && !outlet) {
    return (
      <div style={{ padding: 32 }}>
        Outlet <b>{user.outletCode}</b> is not set up or is inactive. Contact the administrator.
      </div>
    );
  }

  const value: ScopeState = {
    outlets,
    outlet,
    isAll: isAdmin && !outlet,
    canWrite: !!outlet && outlet.status === "active",
    isAdmin,
    setOutlet: (id) => store.set(id),
    args: { token, outletId: outlet?._id ?? null },
  };
  return <ScopeContext value={value}>{children}</ScopeContext>;
}

export function useScope() {
  const ctx = useContext(ScopeContext);
  if (!ctx) throw new Error("useScope must be used inside ScopeProvider");
  return ctx;
}

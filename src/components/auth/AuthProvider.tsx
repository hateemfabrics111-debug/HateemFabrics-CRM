"use client";

import { useMutation, useQuery } from "convex/react";
import { createContext, useCallback, useContext, useEffect, useSyncExternalStore, type ReactNode } from "react";
import { api } from "../../../convex/_generated/api";

const KEY = "hf.session";
const listeners = new Set<() => void>();
const tokenStore = {
  get: () => localStorage.getItem(KEY),
  set(token: string | null) {
    if (token) localStorage.setItem(KEY, token);
    else localStorage.removeItem(KEY);
    listeners.forEach((l) => l());
  },
  subscribe(l: () => void) {
    listeners.add(l);
    window.addEventListener("storage", l); // sync across tabs
    return () => {
      listeners.delete(l);
      window.removeEventListener("storage", l);
    };
  },
};

export type SessionUser = { id: string; name: string; role: "admin" | "operator"; outletCode: string | null };

type AuthState = {
  /** undefined while loading. */
  token: string | null | undefined;
  /** undefined while loading, null when signed out. */
  user: SessionUser | null | undefined;
  setToken: (token: string | null) => void;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const token = useSyncExternalStore(tokenStore.subscribe, tokenStore.get, () => undefined);
  const me = useQuery(api.auth.me, token ? { token } : "skip");
  const logoutMutation = useMutation(api.auth.logout);

  const user = token === undefined ? undefined : token === null ? null : me;

  // Expired or revoked session: forget the token.
  useEffect(() => {
    if (token && me === null) tokenStore.set(null);
  }, [token, me]);

  const logout = useCallback(async () => {
    const t = tokenStore.get();
    tokenStore.set(null);
    if (t) await logoutMutation({ token: t });
  }, [logoutMutation]);

  return <AuthContext value={{ token, user, setToken: tokenStore.set, logout }}>{children}</AuthContext>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}

/** Token for protected Convex calls; only use below <AuthGate>. */
export function useToken(): string {
  const { token } = useAuth();
  if (!token) throw new Error("Not signed in");
  return token;
}

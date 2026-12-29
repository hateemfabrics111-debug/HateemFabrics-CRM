"use client";

import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { useAuth } from "./AuthProvider";
import { StuckNotice, useSlow } from "./StuckNotice";

export function AuthGate({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const stuck = useSlow(user === undefined);
  const router = useRouter();
  useEffect(() => {
    if (user === null) router.replace("/login");
  }, [user, router]);
  if (!user) {
    return (
      <div style={{ padding: 32, display: "grid", gap: 16, justifyItems: "start", color: "var(--hf-text-muted)" }}>
        <span>Loading…</span>
        {stuck && <StuckNotice />}
      </div>
    );
  }
  return children;
}

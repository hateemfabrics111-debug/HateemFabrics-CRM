"use client";

import { useConvexConnectionState } from "convex/react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui";
import { useAuth } from "./AuthProvider";

const SLOW_MS = 10_000;

/** True once `waiting` has stayed true for SLOW_MS. */
export function useSlow(waiting: boolean) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const t = setTimeout(() => setSlow(true), SLOW_MS);
    return () => { clearTimeout(t); setSlow(false); };
  }, [waiting]);
  return waiting && slow;
}

/**
 * Shown when the session can't be loaded in time (mobile networks drop the live connection to the server).
 * Never leave someone on a spinner with no way out.
 */
export function StuckNotice() {
  const { setToken } = useAuth();
  const conn = useConvexConnectionState();
  return (
    <div role="alert" style={{ display: "grid", gap: 10, textAlign: "center", fontSize: 14, color: "var(--hf-text-muted)" }}>
      <p style={{ margin: 0 }}>
        {conn.isWebSocketConnected
          ? "This is taking longer than usual."
          : "Can't reach the server. Check your internet connection."}
      </p>
      <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
        <Button size="sm" onClick={() => window.location.reload()}>Try again</Button>
        <Button size="sm" variant="secondary" onClick={() => setToken(null)}>Sign in again</Button>
      </div>
    </div>
  );
}

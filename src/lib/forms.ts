"use client";

import { useState } from "react";

/** Random UUID. crypto.randomUUID is missing on older phones (iOS < 15.4) and on plain-http LAN addresses. */
export function uuid(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** A fresh idempotency key per form; call renew() after a successful save. */
export function useIdempotencyKey() {
  const [key, setKey] = useState(uuid);
  return [key, () => setKey(uuid())] as const;
}

/** Number of meters/PKR typed so far, or null when invalid. */
export function sum(values: (number | null)[]) {
  return values.reduce<number>((a, b) => a + (b ?? 0), 0);
}

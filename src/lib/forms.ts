"use client";

import { useState } from "react";

/** A fresh idempotency key per form; call renew() after a successful save. */
export function useIdempotencyKey() {
  const [key, setKey] = useState(() => crypto.randomUUID());
  return [key, () => setKey(crypto.randomUUID())] as const;
}

/** Number of meters/PKR typed so far, or null when invalid. */
export function sum(values: (number | null)[]) {
  return values.reduce<number>((a, b) => a + (b ?? 0), 0);
}

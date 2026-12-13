import { ConvexError } from "convex/values";

/** Trim; empty -> undefined. Rejects over-long input. */
export function clean(value: string | undefined, max = 200): string | undefined {
  const s = value?.trim().replace(/\s+/g, " ");
  if (!s) return undefined;
  if (s.length > max) throw new ConvexError(`Value is too long (max ${max} characters).`);
  return s;
}

export function required(value: string, label: string, max = 200): string {
  const s = clean(value, max);
  if (!s) throw new ConvexError(`${label} is required.`);
  return s;
}

export const normalizeName = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9؀-ۿ]+/g, " ").trim();

/** Last 10 digits, so 0300-1234567 and +92 300 1234567 match. */
export const phoneDigits = (s?: string) => {
  const d = s?.replace(/\D/g, "") ?? "";
  return d.length >= 7 ? d.slice(-10) : undefined;
};

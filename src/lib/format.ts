// Money = integer paisa, meters = integer millimeters. Never store floats.

function parseFixed(input: string, scale: number): number | null {
  const s = input.trim().replace(/,/g, "");
  const m = new RegExp(`^(\\d+)(?:\\.(\\d{0,${scale}}))?$`).exec(s);
  if (!m) return null;
  const whole = Number(m[1]);
  const frac = Number((m[2] ?? "").padEnd(scale, "0") || 0);
  const value = whole * 10 ** scale + frac;
  return Number.isSafeInteger(value) ? value : null;
}

function formatFixed(units: number, scale: number): string {
  const sign = units < 0 ? "-" : "";
  const abs = Math.abs(units);
  const base = 10 ** scale;
  const whole = Math.floor(abs / base).toLocaleString("en-US");
  const frac = String(abs % base).padStart(scale, "0");
  return `${sign}${whole}.${frac}`;
}

/** "50.5" -> 50500 mm. Returns null for invalid or >3 decimals. */
export const parseMeters = (input: string) => parseFixed(input, 3);
/** 50500 -> "50.500" */
export const formatMeters = (mm: number) => formatFixed(mm, 3);

/** "20,000.5" -> 2000050 paisa. Returns null for invalid or >2 decimals. */
export const parsePkr = (input: string) => parseFixed(input, 2);
/** 2000050 -> "PKR 20,000.50" */
export const formatPkr = (paisa: number) => `PKR ${formatFixed(paisa, 2)}`;

export const BUSINESS_TZ = "Asia/Karachi";

/** Business date "YYYY-MM-DD" in Asia/Karachi. */
export function businessDate(at: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: BUSINESS_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}

export const STATUS_LABEL: Record<string, string> = {
  booked: "Booked", assigned: "Assigned", with_tailor: "With tailor", ready: "Ready", delivered: "Delivered", cancelled: "Cancelled",
};
export const STATUS_TONE: Record<string, "neutral" | "brand" | "gold" | "info" | "success" | "warn" | "bad"> = {
  booked: "neutral", assigned: "info", with_tailor: "brand", ready: "gold", delivered: "success", cancelled: "bad",
};
export const PAYMENT_LABEL: Record<string, string> = {
  customer_receipt: "Customer paid", customer_refund: "Refund to customer", tailor_payout: "Paid to tailor", tailor_payout_reversal: "Tailor payout reversed",
};
export const EVENT_LABEL: Record<string, string> = {
  booked: "Order booked", assigned: "Tailor assigned", reassigned: "Tailor changed", handover: "Fabric handed to tailor", ready: "Back from tailor",
  delivered: "Delivered to customer", rework: "Sent for rework", cancelled: "Cancelled", charges: "Charges changed", dates: "Dates changed", payment: "Payment",
};

/** "Chest: 40\nLength 42" -> [{name, value}] */
export function parseMeasurements(text: string) {
  return text.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
    const m = /^(.+?)\s*[:=\-]?\s+([^\s].*)$/.exec(l) ?? /^(.+?):(.*)$/.exec(l);
    return m ? { name: m[1].replace(/:$/, "").trim(), value: m[2].trim() } : { name: l, value: "" };
  }).filter((m) => m.name && m.value);
}

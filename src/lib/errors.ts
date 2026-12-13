import { ConvexError } from "convex/values";

const CODES: Record<string, string> = {
  UNAUTHENTICATED: "Your session has expired. Please sign in again.",
  FORBIDDEN: "You don't have permission to do that.",
  SELECT_OUTLET: "Select a specific outlet first. All Outlets view is read-only.",
  OUTLET_UNAVAILABLE: "Your outlet is inactive or not set up. Contact the administrator.",
  OUTLET_INACTIVE: "This outlet is inactive.",
  NOT_FOUND: "Record not found.",
};

/** User-facing message for a Convex call failure. */
export function errorMessage(e: unknown): string {
  if (e instanceof ConvexError) {
    const d = e.data;
    if (typeof d === "string") return CODES[d] ?? d;
  }
  return "Something went wrong. Please try again.";
}

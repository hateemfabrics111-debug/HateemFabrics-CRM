import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

/** Pakistan has no DST: Asia/Karachi is always UTC+5. */
export const todayKarachi = (now = Date.now()) => new Date(now + 5 * 3600_000).toISOString().slice(0, 10);

export function assertBusinessDate(d: string, label = "Date") {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`))) {
    throw new ConvexError(`${label} is not a valid date.`);
  }
  if (d > todayKarachi()) throw new ConvexError(`${label} can't be in the future.`);
}

export function assertMm(mm: number, label = "Meters") {
  if (!Number.isSafeInteger(mm) || mm <= 0) throw new ConvexError(`${label} must be greater than 0 (max 3 decimals).`);
}

export function assertPaisa(p: number, label = "Amount") {
  if (!Number.isSafeInteger(p) || p < 0) throw new ConvexError(`${label} must be 0 or more (max 2 decimals).`);
}

/** Cost share of `partMm` out of `wholeMm`, rounded half-up. Exact remainder when taking everything. */
export function prorate(totalPaisa: number, partMm: number, wholeMm: number): number {
  if (partMm === wholeMm) return totalPaisa;
  const two = BigInt(2);
  const n = two * BigInt(totalPaisa) * BigInt(partMm) + BigInt(wholeMm);
  return Number(n / (two * BigInt(wholeMm)));
}

export async function addMovement(
  ctx: MutationCtx,
  m: {
    outletId: Id<"outlets">;
    lot: Doc<"stockLots">;
    pieceId?: Id<"cutPieces">;
    type: Doc<"stockMovements">["type"];
    mm: number;
    costPaisa: number;
    businessDate: string;
    sourceTable: string;
    sourceId: string;
    actorId: Id<"users">;
  },
) {
  await ctx.db.insert("stockMovements", {
    outletId: m.outletId,
    kind: m.pieceId ? "piece" : "lot",
    lotId: m.lot._id,
    pieceId: m.pieceId,
    articleId: m.lot.articleId,
    supplierId: m.lot.supplierId,
    type: m.type,
    mm: m.mm,
    costPaisa: m.costPaisa,
    businessDate: m.businessDate,
    sourceTable: m.sourceTable,
    sourceId: m.sourceId,
    actorId: m.actorId,
  });
}

export function requireIdempotencyKey(key: string) {
  if (!/^[A-Za-z0-9-]{8,64}$/.test(key)) throw new ConvexError("Invalid request key.");
}

import type { MutationCtx } from "../_generated/server";
import type { Scope } from "./scope";

export async function audit(
  ctx: MutationCtx,
  scope: Scope,
  e: { action: string; entity: string; entityId: string; before?: unknown; after?: unknown; reason?: string },
) {
  await ctx.db.insert("auditLogs", { actorId: scope.user._id, outletId: scope.outlet?._id, ...e });
}

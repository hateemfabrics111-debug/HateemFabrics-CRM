import type { MutationCtx } from "../_generated/server";

/** Next sequential code, e.g. nextCode(ctx, "supplier", "SUP-", 4) -> "SUP-0001". Serializable inside the mutation. */
export async function nextCode(ctx: MutationCtx, name: string, prefix: string, pad: number): Promise<string> {
  const row = await ctx.db.query("counters").withIndex("by_name", (q) => q.eq("name", name)).unique();
  const value = (row?.value ?? 0) + 1;
  if (row) await ctx.db.patch(row._id, { value });
  else await ctx.db.insert("counters", { name, value });
  return `${prefix}${String(value).padStart(pad, "0")}`;
}

import type { Id, TableNames } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

/** Memoized ctx.db.get for joins inside one query. */
export function makeLookup(ctx: QueryCtx) {
  const cache = new Map<string, Promise<unknown>>();
  return <T extends TableNames>(id: Id<T>) => {
    if (!cache.has(id)) cache.set(id, ctx.db.get(id));
    return cache.get(id) as ReturnType<typeof ctx.db.get<T>>;
  };
}

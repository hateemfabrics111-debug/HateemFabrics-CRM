import { convexTest } from "convex-test";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import schema from "../convex/schema";

const modules = import.meta.glob("../convex/**/*.ts");

export const PINS = [
  { id: "owner", name: "Owner", role: "admin", pin: "111111" },
  { id: "op-a", name: "Op A", role: "operator", outlet: "A", pin: "222222" },
  { id: "op-b", name: "Op B", role: "operator", outlet: "B", pin: "333333" },
];

/** Fresh backend with outlets A/B seeded and a token per person. */
export async function setup() {
  process.env.AUTH_PINS = JSON.stringify(PINS);
  const t = convexTest(schema, modules);
  await t.mutation(internal.outlets.seed, {});
  const tokens = {} as Record<"admin" | "a" | "b", string>;
  for (const [key, pin] of [["admin", "111111"], ["a", "222222"], ["b", "333333"]] as const) {
    const res = await t.action(api.auth.login, { pin, deviceId: key });
    if (!res.ok) throw new Error(res.error);
    tokens[key] = res.token;
  }
  const outlets = await t.query(api.outlets.list, { token: tokens.admin });
  const outletId = (code: string) => outlets.find((o) => o.code === code)!._id as Id<"outlets">;
  return { t, tokens, A: outletId("A"), B: outletId("B") };
}

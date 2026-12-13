// @vitest-environment edge-runtime
import { convexTest } from "convex-test";
import { expect, it } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

it("convex backend responds", async () => {
  const t = convexTest(schema, modules);
  expect(await t.query(api.health.ping, {})).toBe("ok");
});

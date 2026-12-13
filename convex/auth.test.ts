// @vitest-environment edge-runtime
import { convexTest } from "convex-test";
import { beforeEach, describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import { loadPinUsers } from "./lib/pins";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const PINS = [
  { id: "owner", name: "Owner", role: "admin", pin: "111111" },
  { id: "ali", name: "Ali", role: "operator", outlet: "A", pin: "222222" },
];

beforeEach(() => {
  process.env.AUTH_PINS = JSON.stringify(PINS);
});

describe("AUTH_PINS parsing", () => {
  it("rejects bad config", () => {
    expect(() => loadPinUsers("[]")).toThrow();
    expect(() => loadPinUsers('[{"id":"a","name":"A","role":"admin","pin":"12345"}]')).toThrow(/6 digits/);
    expect(() => loadPinUsers('[{"id":"a","name":"A","role":"operator","pin":"123456"}]')).toThrow(/outlet/);
    expect(() =>
      loadPinUsers('[{"id":"a","name":"A","role":"admin","pin":"123456"},{"id":"b","name":"B","role":"admin","pin":"123456"}]'),
    ).toThrow(/duplicate pin/);
  });
});

describe("PIN login", () => {
  it("logs in with a valid PIN and identifies the user", async () => {
    const t = convexTest(schema, modules);
    const res = await t.action(api.auth.login, { pin: "222222", deviceId: "d1" });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const me = await t.query(api.auth.me, { token: res.token });
    expect(me).toMatchObject({ name: "Ali", role: "operator", outletCode: "A" });

    await t.mutation(api.auth.logout, { token: res.token });
    expect(await t.query(api.auth.me, { token: res.token })).toBeNull();
  });

  it("rejects a wrong PIN and locks the device after 5 failures", async () => {
    const t = convexTest(schema, modules);
    for (let i = 0; i < 5; i++) {
      expect(await t.action(api.auth.login, { pin: "999999", deviceId: "d1" })).toEqual({ ok: false, error: "Incorrect PIN." });
    }
    const locked = await t.action(api.auth.login, { pin: "111111", deviceId: "d1" });
    expect(locked.ok).toBe(false);
    // Another device is still allowed.
    expect((await t.action(api.auth.login, { pin: "111111", deviceId: "d2" })).ok).toBe(true);
  });

  it("fails closed with a clear message when AUTH_PINS is missing", async () => {
    const t = convexTest(schema, modules);
    const res = await t.action(api.auth.login, { pin: "111111", deviceId: "d1" });
    if (!res.ok) throw new Error("login failed");
    delete process.env.AUTH_PINS;
    expect(await t.query(api.auth.me, { token: res.token })).toBeNull();
    expect(await t.action(api.auth.login, { pin: "111111", deviceId: "d1" })).toMatchObject({ ok: false, error: expect.stringMatching(/not set up/) });
  });

  it("revokes sessions when the person is removed from AUTH_PINS", async () => {
    const t = convexTest(schema, modules);
    const res = await t.action(api.auth.login, { pin: "222222", deviceId: "d1" });
    if (!res.ok) throw new Error("login failed");
    process.env.AUTH_PINS = JSON.stringify([PINS[0]]);
    expect(await t.query(api.auth.me, { token: res.token })).toBeNull();
  });
});

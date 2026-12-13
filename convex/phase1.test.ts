// @vitest-environment edge-runtime
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import { setup } from "../tests/convexSetup";

describe("outlet scope", () => {
  it("operators only see their own outlet", async () => {
    const { t, tokens } = await setup();
    const mine = await t.query(api.outlets.list, { token: tokens.a });
    expect(mine.map((o) => o.code)).toEqual(["A"]);
    expect((await t.query(api.outlets.list, { token: tokens.admin })).length).toBe(2);
  });

  it("an operator cannot act in another outlet by sending its id", async () => {
    const { t, tokens, B } = await setup();
    await expect(t.query(api.suppliers.list, { token: tokens.a, outletId: B })).rejects.toThrow(/FORBIDDEN/);
  });

  it("only admins manage outlets", async () => {
    const { t, tokens } = await setup();
    await expect(t.mutation(api.outlets.create, { token: tokens.a, code: "C", name: "Outlet C" })).rejects.toThrow(/FORBIDDEN/);
    await t.mutation(api.outlets.create, { token: tokens.admin, code: "c", name: "Outlet C" });
    await expect(t.mutation(api.outlets.create, { token: tokens.admin, code: "C", name: "Again" })).rejects.toThrow(/already exists/);
  });

  it("a deactivated outlet locks out its operators", async () => {
    const { t, tokens, A } = await setup();
    await t.mutation(api.outlets.update, { token: tokens.admin, id: A, name: "Outlet A", status: "inactive" });
    await expect(t.query(api.suppliers.list, { token: tokens.a, outletId: null })).rejects.toThrow(/OUTLET_UNAVAILABLE/);
  });
});

describe("suppliers (SRS scenario 1)", () => {
  it("operator A creates a supplier and operator B sees it immediately", async () => {
    const { t, tokens } = await setup();
    const { code } = await t.mutation(api.suppliers.create, { token: tokens.a, outletId: null, name: "Ali Traders", phone: "0300-1234567" });
    expect(code).toBe("SUP-0001");
    const seenByB = await t.query(api.suppliers.list, { token: tokens.b, outletId: null });
    expect(seenByB.map((s) => s.code)).toEqual(["SUP-0001"]);
  });

  it("warns on duplicate name or phone and needs confirmation", async () => {
    const { t, tokens } = await setup();
    await t.mutation(api.suppliers.create, { token: tokens.a, outletId: null, name: "Ali Traders", phone: "0300-1234567" });
    await expect(t.mutation(api.suppliers.create, { token: tokens.b, outletId: null, name: "ALI  traders." })).rejects.toThrow(/POSSIBLE_DUPLICATE/);
    await expect(t.mutation(api.suppliers.create, { token: tokens.b, outletId: null, name: "Other", phone: "+92 300 1234567" })).rejects.toThrow(/POSSIBLE_DUPLICATE/);
    const res = await t.mutation(api.suppliers.create, { token: tokens.b, outletId: null, name: "Ali Traders", confirmDuplicate: true });
    expect(res.code).toBe("SUP-0002");
  });

  it("only admin edits shared suppliers, and edits are audited", async () => {
    const { t, tokens } = await setup();
    const { id } = await t.mutation(api.suppliers.create, { token: tokens.a, outletId: null, name: "Ali Traders" });
    const edit = { id, name: "Ali Traders Ltd", status: "inactive" as const, outletId: null };
    await expect(t.mutation(api.suppliers.update, { token: tokens.a, ...edit })).rejects.toThrow(/FORBIDDEN/);
    await t.mutation(api.suppliers.update, { token: tokens.admin, ...edit, reason: "Legal name" });
    expect(await t.query(api.suppliers.list, { token: tokens.a, outletId: null })).toEqual([]); // inactive hidden
    const logs = await t.run((ctx) => ctx.db.query("auditLogs").collect());
    expect(logs.map((l) => l.action)).toEqual(["supplier.create", "supplier.update"]);
  });
});

describe("articles", () => {
  it("enforces unique uppercase codes", async () => {
    const { t, tokens } = await setup();
    const { code } = await t.mutation(api.articles.create, { token: tokens.a, outletId: null, code: "hf-001", name: "Cotton Lawn" });
    expect(code).toBe("HF-001");
    await expect(t.mutation(api.articles.create, { token: tokens.b, outletId: null, code: "HF-001", name: "X" })).rejects.toThrow(/already exists/);
  });
});

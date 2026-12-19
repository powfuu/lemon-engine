import assert from "node:assert";
import { test } from "node:test";
import { DEFAULT_MODEL, ROLES, resolveModel, type Role } from "./roles.ts";

const models = Object.fromEntries(ROLES.map((r) => [r, "Astra"])) as Record<Role, string>;

// lemon-motor-app-AC-models lemon-motor-app-AC-3
test("override wins over role model", () => {
  assert.equal(resolveModel({ role: "sprites", model: "Astra 6.3" }, { ...models, sprites: "X" }), "Astra 6.3");
});

// lemon-motor-app-AC-models lemon-motor-app-AC-3
test("blank override falls back to role model", () => {
  assert.equal(resolveModel({ role: "codigo", model: "  " }, { ...models, codigo: "Y" }), "Y");
});

// lemon-motor-app-AC-models lemon-motor-app-AC-3
test("missing role entry falls back to default", () => {
  assert.equal(resolveModel({ role: "bugs" }, {} as Record<Role, string>), DEFAULT_MODEL);
  assert.equal(DEFAULT_MODEL, "Astra");
});

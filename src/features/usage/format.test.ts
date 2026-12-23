import { test } from "node:test";
import assert from "node:assert/strict";
import { formatReset } from "./format.ts";

// usage-web-fps-AC-2
test("el reinicio de hoy muestra la hora", () => {
  const now = new Date(2026, 11, 23, 10, 0, 0);
  const target = new Date(2026, 11, 23, 14, 33, 0);
  const time = target.toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" });
  assert.equal(formatReset(Math.floor(target.getTime() / 1000), now), `se renueva a las ${time}`);
});

// usage-web-fps-AC-2
test("el reinicio de otro día muestra día y hora", () => {
  const now = new Date(2026, 11, 23, 10, 0, 0);
  const target = new Date(2026, 11, 27, 14, 33, 0);
  const time = target.toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" });
  const out = formatReset(Math.floor(target.getTime() / 1000), now);
  assert.ok(out.startsWith("se renueva el "));
  assert.ok(out.includes("27"));
  assert.ok(out.endsWith(`a las ${time}`), out);
  assert.equal(formatReset(0, now), "");
});

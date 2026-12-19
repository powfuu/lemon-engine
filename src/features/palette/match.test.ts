import { test } from "node:test";
import assert from "node:assert/strict";
import { fuzzy, parseQuery, rank } from "./match.ts";

// lemon-palette-AC-1
test("parseQuery reads shortcut prefixes", () => {
  assert.deepEqual(parseQuery("op heroe"), { scope: "asset", term: "heroe" });
  assert.deepEqual(parseQuery("opf stage.gd"), { scope: "file", term: "stage.gd" });
  assert.deepEqual(parseQuery("proj vigilia"), { scope: "project", term: "vigilia" });
  assert.deepEqual(parseQuery("chat eva"), { scope: "chat", term: "eva" });
  assert.deepEqual(parseQuery("> jugar"), { scope: "action", term: "jugar" });
  assert.deepEqual(parseQuery("jugar"), { scope: "all", term: "jugar" });
  assert.deepEqual(parseQuery("opera"), { scope: "all", term: "opera" }, "prefix needs a space");
  assert.deepEqual(parseQuery("op"), { scope: "asset", term: "" });
});

// lemon-palette-AC-1
test("fuzzy matches subsequences, accent/case-insensitive, preferring contiguous and early hits", () => {
  assert.ok(fuzzy("stg", "scripts/stage.gd") !== null);
  assert.equal(fuzzy("xyz", "stage.gd"), null);
  assert.ok(fuzzy("pausa", "Pausar juego") !== null);
  assert.ok(fuzzy("captura", "Copiar captura") !== null);
  assert.ok(fuzzy("cancion", "Canción") !== null);
  assert.ok(fuzzy("stage", "stage.gd")! > fuzzy("stage", "s_t_a_g_e.gd")!);
  assert.ok(fuzzy("eva", "eva_idle.png")! > fuzzy("eva", "art/nueva_eva.png")!);
  assert.equal(fuzzy("", "lo que sea"), 0);
});

// lemon-palette-AC-1
test("rank keeps best matches first and limits results", () => {
  const items = ["art/eva_idle.png", "scripts/stage.gd", "art/eva_run.png", "README.md"].map((t) => ({ t }));
  assert.deepEqual(rank(items, "eva", (x) => x.t, 2).map((x) => x.t).sort(), ["art/eva_idle.png", "art/eva_run.png"]);
  assert.equal(rank(items, "stage", (x) => x.t)[0]!.t, "scripts/stage.gd");
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { liveChange, webBase, relInside, reloadsGame, collectHtml, nativeVisible, affectsPreview } from "./urls.ts";

// lemon-motor-app-AC-godot lemon-motor-app-AC-11
test("webBase por plataforma", () => {
  assert.equal(webBase(true), "http://lemon.localhost/");
  assert.equal(webBase(false), "lemon://localhost/");
});

test("relInside acepta archivos dentro de la raíz y rechaza fuera", () => {
  assert.equal(relInside("/g/p", "/g/p/web/a b.html"), "web/a b.html");
  assert.equal(relInside("C:\\g\\p", "C:\\g\\p\\x\\y.html"), "x/y.html");
  assert.equal(relInside("/g/p", "/g/other/a.html"), null);
  assert.equal(relInside("/g/p", "/g/p/../x.html"), null);
  assert.equal(relInside("/g/p", "/g/pp/a.html"), null);
});

test("reloadsGame solo para assets web", () => {
  assert.equal(reloadsGame(["/a/b.gd", "/a/c.css"]), true);
  assert.equal(reloadsGame(["/a/b.gd"]), false);
});

test("collectHtml filtra html/htm y oculta .godot", () => {
  assert.deepEqual(collectHtml(["a.html", "b.gd", "c/D.HTM", ".godot/x.html"]), ["a.html", "c/D.HTM"]);
});

// lemon-motor-app-AC-godot lemon-motor-app-AC-11
test("nativeVisible solo con modo nativo, pestaña Juego, panel abierto y ventana visible", () => {
  const ok = { hidden: false, tab: "juego", panelOpen: true, mode: "native" };
  assert.equal(nativeVisible(ok), true);
  assert.equal(nativeVisible({ ...ok, hidden: true }), false);
  assert.equal(nativeVisible({ ...ok, tab: "web" }), false);
  assert.equal(nativeVisible({ ...ok, panelOpen: false }), false);
  assert.equal(nativeVisible({ ...ok, mode: "web" }), false);
});

// lemon-motor-app-AC-godot lemon-motor-app-AC-11
test("affectsPreview ignora .godot, .git y addons/lemon_bridge", () => {
  assert.equal(affectsPreview(["/g/p/player.gd"]), true);
  assert.equal(affectsPreview(["/g/p/.godot/x.tmp", "/g/p/.git/index"]), false);
  assert.equal(affectsPreview(["/g/p/addons/lemon_bridge/lemon_bridge.gd"]), false);
  // Files Godot (re)generates on every launch/export must not restart the game (restart loop).
  assert.equal(affectsPreview(["/g/p/art/hero.png.import", "/g/p/scripts/game.gd.uid", "/g/p/export_presets.cfg"]), false);
  assert.equal(affectsPreview(["/g/p/art/hero.png.import", "/g/p/art/hero.png"]), true);
  assert.equal(affectsPreview(["/g/p/.godot/x", "/g/p/main.tscn"]), true);
});

test("hot reload separa los parches de los cambios estructurales e ignora cachés", () => {
  assert.deepEqual(liveChange("/g", "/g/main.gd"), { path: "main.gd", kind: "text" });
  assert.equal(liveChange("C:/g", "C:/g/art/a.png")?.kind, "image");
  assert.equal(liveChange("/g", "/g/main.tscn")?.kind, "manual");
  for (const file of ["../out.gd", ".godot/a.png", ".git/a.gd", ".vigilia-git/a.gd", "art/a.png.import", "addons/lemon_bridge/lemon_bridge.gd"]) {
    assert.equal(liveChange("/g", "/g/" + file), undefined);
  }
  assert.equal(liveChange("/g", "/other/main.gd"), undefined);
});

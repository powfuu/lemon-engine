import { test } from "node:test";
import assert from "node:assert/strict";
import { webBase, relInside, reloadsGame, collectHtml, nativeVisible, restartsNative } from "./urls.ts";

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
test("restartsNative ignora .godot, .git y addons/lemon_bridge", () => {
  assert.equal(restartsNative(["/g/p/player.gd"]), true);
  assert.equal(restartsNative(["/g/p/.godot/x.tmp", "/g/p/.git/index"]), false);
  assert.equal(restartsNative(["/g/p/addons/lemon_bridge/lemon_bridge.gd"]), false);
  // Files Godot (re)generates on every launch/export must not restart the game (restart loop).
  assert.equal(restartsNative(["/g/p/art/hero.png.import", "/g/p/scripts/game.gd.uid", "/g/p/export_presets.cfg"]), false);
  assert.equal(restartsNative(["/g/p/art/hero.png.import", "/g/p/art/hero.png"]), true);
  assert.equal(restartsNative(["/g/p/.godot/x", "/g/p/main.tscn"]), true);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { liveChange, restartsEngine, showsRestartPending, needsProcessRestart, patchEncoding, viewportReady, webBase, relInside, reloadsGame, collectHtml, nativeVisible, affectsPreview } from "./urls.ts";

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

test("el juego nativo no arranca hasta que el viewport está en pantalla", () => {
  assert.equal(viewportReady(null), false);
  assert.equal(viewportReady({ width: 0, height: 0, visible: false }), false);
  assert.equal(viewportReady({ width: 800, height: 600, visible: false }), false);
  assert.equal(viewportReady({ width: 800, height: 600, visible: true }), true);
});

test("hot reload mantiene el juego en marcha y el reinicio forzado lo arranca de nuevo", () => {
  assert.equal(restartsEngine(true, true), false);
  assert.equal(restartsEngine(true, false), true);
  assert.equal(restartsEngine(false, true), true);
  assert.equal(restartsEngine(true, true, true), true);
});

test("con hot reload no hay reinicio pendiente; sin él, el aviso solo sale en marcha", () => {
  // With hot reload the label never shows.
  assert.equal(showsRestartPending(true, "main.gd", "running"), false);
  assert.equal(showsRestartPending(true, "project.godot", "running"), false);
  assert.equal(showsRestartPending(false, "main.gd", "running"), true);
  assert.equal(showsRestartPending(false, "main.gd", "idle"), false);
  assert.equal(showsRestartPending(false, undefined, "running"), false);
  assert.equal(showsRestartPending(false, "main.gd", "idle"), false);
  assert.equal(showsRestartPending(false, "main.gd", "exporting"), false);
});

test("solo project.godot y las extensiones nativas esperan al proceso", () => {
  assert.equal(needsProcessRestart("project.godot"), true);
  assert.equal(needsProcessRestart("addons/x/bin.gdextension"), true);
  assert.equal(needsProcessRestart("main.gd"), false);
  assert.equal(needsProcessRestart("scenes/main.tscn"), false);
  assert.equal(needsProcessRestart("art/a.png"), false);
});

test("el parche manda texto o base64 según el archivo", () => {
  assert.equal(patchEncoding("main.gd"), "text");
  assert.equal(patchEncoding("shaders/a.gdshader"), "text");
  assert.equal(patchEncoding("scenes/main.tscn"), "text");
  assert.equal(patchEncoding("resources/item.tres"), "text");
  assert.equal(patchEncoding("art/a.png"), "base64");
  assert.equal(patchEncoding("art/a.jpg"), "base64");
  assert.equal(patchEncoding("sfx/a.ogg"), "base64");
  assert.equal(patchEncoding("sfx/a.wav"), "base64");
  assert.equal(patchEncoding("models/a.glb"), "base64");
  assert.equal(patchEncoding("fonts/a.ttf"), "base64");
  assert.equal(patchEncoding("pack/a.scn"), "base64");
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


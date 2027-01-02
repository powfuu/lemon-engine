import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

// lemon-game-studio-AC-7
test("viewport toolbar: modes, resolution, scale, pause/step/screenshot, fullscreen", () => {
  const s = read("../components/right/GodotPanel.tsx");
  const toolbar = read("../components/editor/EditorView.tsx");
  // The Web/Native run toggle was removed: the game is always native (web stays behind the scenes).
  assert.doesNotMatch(toolbar, /g\.setMode\("web"\)/);
  assert.doesNotMatch(toolbar, /g\.setMode\("native"\)/);
  const bounds = s.slice(s.indexOf('invoke("godot_set_bounds"'), s.indexOf("const unsub = useUi.subscribe"));
  assert.match(bounds, /if \(isWindows\) return;\s*current\.stop\(\);/, "Windows keeps the native game running while waiting for its window");
  assert.doesNotMatch(bounds, /current\.setMode\("web"\)/);
  assert.match(bounds, /setInterval\([\s\S]*last = "";\s*schedule\(\)/, "Window placement is retried");
  assert.ok(toolbar.includes("Hot reload"));
  assert.ok(!s.includes('aria-label="Modo de juego"'));
  for (const t of ["RESOLUTIONS", "fitRect", '"Pausar"', "Avanzar un fotograma", "Copiar captura al portapapeles", "Pantalla completa (⌘/Ctrl+Enter)"]) assert.ok(s.includes(t), t);
  assert.ok(read("../components/editor/EditorView.tsx").includes("viewportMax"));
});

// lemon-game-studio-AC-7
test("asset browser and animation editor are reachable from the editor", () => {
  const e = read("../components/editor/EditorView.tsx");
  assert.ok(e.includes("<AssetBrowser") && e.includes("Assets y animaciones"));
  assert.ok(read("../components/editor/FileViewer.tsx").includes("<AnimationEditor"));
  const a = read("../components/studio/AnimationEditor.tsx");
  for (const t of ["Onion", "Bucle", "Desde spritesheet", "writeSpriteFrames"]) assert.ok(a.includes(t), t);
});

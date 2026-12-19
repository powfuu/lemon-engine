import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { fileURLToPath } from "node:url";
const SRC = fileURLToPath(new URL("..", import.meta.url));
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) && !f.endsWith(".test.ts") ? [p] : [];
  });

// lemon-motor-redesign-AC-6
test("no CLI launchers, workspaces, vim, standalone terminals or agents/tasks UI remain", () => {
  // Codex is allowed again only as the assistant engine (ChatGPT plan), never as a CLI launcher tab.
  const banned = /(claude code|gemini cli|opencode|workspaceStore|tabStore|sessionStore|useVimMode|TaskBoard|AgentsSection|newDefaultTerminal)/i;
  const hits = files(SRC).filter((f) => banned.test(readFileSync(f, "utf8")));
  assert.deepEqual(hits, []);
});

test("the project terminal uses the project directory and releases its PTY", () => {
  const panel = join(SRC, "components/editor/ProjectTerminal.tsx");
  assert.deepEqual(files(SRC).filter((f) => readFileSync(f, "utf8").includes('@xterm/xterm"')), [panel]);
  const source = readFileSync(panel, "utf8");
  assert.match(source, /cwd: path/);
  for (const action of ["spawn", "write", "resize", "kill"]) assert.ok(source.includes("pty_" + action));
});

// lemon-motor-redesign-AC-7
test("UI font is sans (engine look), not the monospace terminal font", () => {
  const css = readFileSync(join(SRC, "styles/index.css"), "utf8");
  assert.match(css, /--font-sans:\s*"Inter Variable"/);
  assert.doesNotMatch(css, /--font-sans:\s*var\(--font-mono\)/);
  assert.match(css, /body[^}]*font-family:\s*var\(--font-sans\)/s);
});

test("the project terminal uses the project directory and releases its PTY", () => {
  const panel = join(SRC, "components/editor/ProjectTerminal.tsx");
  assert.deepEqual(files(SRC).filter((f) => readFileSync(f, "utf8").includes('@xterm/xterm"')), [panel]);
  const source = readFileSync(panel, "utf8");
  assert.match(source, /cwd: path/);
  for (const action of ["spawn", "write", "resize", "kill"]) assert.ok(source.includes("pty_" + action));
});

// lemon-motor-redesign-AC-7
test("editor has toolbar, left/center/right/bottom docks in Spanish", () => {
  const ed = readFileSync(join(SRC, "components/editor/EditorView.tsx"), "utf8");
  for (const s of ["function Toolbar", "title=\"Proyecto\"", "function CenterDock", "AssistantDock", "function BottomDock", "Consola", "Discord", "Jugar", "Volver a la biblioteca"]) assert.ok(ed.includes(s), s);
});

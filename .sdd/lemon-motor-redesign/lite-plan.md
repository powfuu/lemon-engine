# lemon-motor-redesign — SDD-Lite plan

## Goal
Turn Team Lemon Motor into a professional Unity/Unreal-style game editor for making Godot games by prompting ChatGPT: a project Library as home screen and a per-game editor (viewport + ChatGPT), with no CLI agents, workspaces or terminal aesthetics.

## Scope
- New visual system: sans UI font (Inter), engine-gray dark palette, panel title bars, icon toolbar, larger radii (4–6px), no mono UI / "❯" / "#" / lowercase terminal labels / INSERT mode. Mono only for code and console.
- Library (home): user-chosen root folders, auto-scan for `project.godot`, card grid (icon, name, Godot version, created date, modified date, git branch), sort Recent/Name, "+ Carpeta", "Nuevo proyecto" (creates Godot 4.3 project with main scene + Web export preset + git init), open → editor.
- Editor: top toolbar (back to Library, project name, Play/Stop, Web|Nativo, git branch + Pull/Push/Commit, Settings), left dock "Proyecto" (Secciones game+global, Archivos tree), center Viewport (game), right dock ChatGPT (threads per game), bottom dock tabs Consola | Discord | Web.
- Only ChatGPT: remove CLI launchers, PTY agent sessions, vim/editors, terminals, floating terminal, snippets, session log, workspaces, sidebar filter, OpenAI agents editor + tasks board + Director split. One ChatGPT assistant; model per task type chosen automatically by request kind (chat/code/image).
- Settings → Modelos: combobox (select) per task type populated from the account's `/v1/models` (OpenAI only), default "Astra" if present else first model; refresh button. No free-text model input.

## Non-scope
Real GDScript hot reload, Windows native embed changes, Discord posting, removing Rust PTY manager (still used by native Godot run).

## Acceptance Criteria
- lemon-motor-redesign-AC-1: `parseGodotProject(text)` extracts name, icon path (res:// → relative), Godot version from config/features, main scene; tolerant of missing keys.
- lemon-motor-redesign-AC-2: Rust `library_scan(roots)` finds every dir with project.godot under the roots (max depth 6, skipping .git/.godot/node_modules/hidden), returns name, path, icon (data URL ≤2 MB, or none), version, created/modified timestamps, git branch; refuses `/` and home as roots.
- lemon-motor-redesign-AC-3: Library sorts by recent (modified desc) or name; root folders persist; Library is the start screen; opening a card shows the editor for that project.
- lemon-motor-redesign-AC-4: "Nuevo proyecto" creates folder with valid project.godot (4.3, config/name, main scene, Web preset in export_presets.cfg), main.tscn, .gitignore, git init, and it appears in the Library.
- lemon-motor-redesign-AC-5: model options = `/v1/models` ids filtered to OpenAI chat/image families; default resolution picks "Astra" if available else first; Settings uses a select, never a text input.
- lemon-motor-redesign-AC-6: no references remain to CLI launchers, workspaces, vim, terminals or OpenAI agents/tasks UI (grep-based test over src/).
- lemon-motor-redesign-AC-7: UI uses sans font for chrome; editor layout = toolbar + left/center/right/bottom docks; all copy Spanish. (manual visual check + grep test that `--font-sans` is not the mono var.)

## Test Plan
- node --test: `godotProject.test.ts` (AC-1), `library.test.ts` sort/dedupe (AC-3), `models.test.ts` filter/default (AC-5), `noCli.test.ts` grep src for forbidden imports/strings and font token (AC-6, AC-7), `newProject.test.ts` template text validity (AC-4).
- cargo test: `library_scan` on temp tree with nested projects, skipped dirs, root refusal (AC-2); new_project writes files (AC-4).
- Manual: launch app, Library with real Godot folders, open editor, chat, Discord, sections; visual Unity/Unreal look.

## Implementation Plan (7 steps — soft cap)
1. Rust: `library.rs` (library_scan, parse helpers, created/modified via metadata, icon data URL, git branch via .git/HEAD read) + `project_create` (templates) + tests; register.
2. Delete CLI/PTY-agent/vim/editors/terminals/snippets/workspaces/agents-editor/tasks frontend code and fix imports (keep chat, roles, discord, sections, studio, godot, git, settings).
3. Design system: new tokens in index.css (sans Inter UI, engine grays, accent lemon yellow #F5C518-ish used sparingly, radii), themes.ts trimmed to dark/light engine themes; primitives: Panel (title bar), Toolbar, ToolButton, Card, Select.
4. Library screen + libraryStore (roots, items, sort, scan, open) + New Project dialog.
5. Editor shell: toolbar, docks (resizable), left Proyecto dock (sections + file tree), center Viewport (GodotPanel content), right ChatGPT dock (ChatView restyled), bottom tabs Consola/Discord/Web; StatusBar restyled; Settings as modal.
6. Models: `models.ts` (filter/default) + ModelsSection select with refresh; chat picks model by request kind; remove agent picker.
7. Tests (AC tags), typecheck, npm test, cargo test, tauri debug build, launch for manual check.

## Risks / Edge cases
- Large deletion blast radius (sessionStore used widely) — follow typecheck errors.
- Icons may be .svg (Godot default icon.svg) — return svg data URL.
- Created time unavailable on some filesystems → fall back to modified.
- "Astra" may not exist in /v1/models → default to first model, shown in select.

## Assumptions
- Library replaces workspaces; chats keyed by project path.
- Secciones + Discord + studio repo stay; Settings keeps Cuentas, Modelos, Estudio, Godot, Apariencia.

## Result

### AC Verification
| AC | Status | Evidence |
|----|--------|----------|
| AC-1 | PASS | library.rs `parses_project_godot` |
| AC-2 | PASS | library.rs `scans_nested_and_skips` |
| AC-3 | PASS | features/library/sort.test.ts (orden + raíces) |
| AC-4 | PASS | library.rs `creates_project`; git init en libraryStore.createProject |
| AC-5 | PASS | features/agents/models.test.ts; ModelsSection usa Select |
| AC-6 | PASS | app/redesign.test.ts grep |
| AC-7 | PASS | app/redesign.test.ts (fuente sans, docks) + revisión manual pendiente |

### Tests
Ran: tsc limpio, npm test 36/36, cargo test 69/69, `tauri build --debug` OK, app lanzada.
Not run: Windows build (CI), Godot real (no instalado localmente).

### Notes
Tests escritos junto a la implementación (sin RED estricto). "Astra" se elige solo si la cuenta lo ofrece.

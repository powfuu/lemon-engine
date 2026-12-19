# Implementation Plan: Team Lemon Motor (Tauri 2 fork of Orbitr for Godot + autonomous OpenAI agents + Discord)

**Feature ID**: lemon-motor-app
**Status**: ✅ Complete (revision 2 — user interview answers integrated, ACs user-confirmed)
**Created**: 2026-12-17 · **Revised**: 2026-12-17 (rev 2: autonomous agent + separate studio repo)
**Goal**: Fork Orbitr into an independent Tauri 2 app (macOS + Windows) with: projects + git sidebar, AUTONOMOUS OpenAI agent chat (Claude-Code-like tool loop) with per-role model routing, Godot live panel (web mode + native docked mode), local HTML web panel, a separate shared "studio" git repo for team sections/agents/tasks, read-only Discord.

All paths below are relative to the project root `/Users/everit/Desktop/dev/team-lemon-motor` unless absolute. Reference (read-only, NEVER modify): `/Users/everit/Desktop/dev/orbitr-workspace` (abbreviated `ORBITR/`).

---

## 1. Overview

**What**: "Team Lemon Motor" — a studio workspace for building Godot games with OpenAI. Forked (copied, not linked) from Orbitr: same Tauri 2 + React 19 + Vite 8 + Tailwind 4 + zustand + framer-motion stack, same tokens/themes/motion/AppShell, same git CLI layer (`process::command` + `git/*.rs`), PTY engine and JSON persistence.

**Layout** (reuses `AppShell` three-column structure):
- **Left** — Sidebar: projects (a project = a Godot game folder that is a git repo) with a compact git block; an **Estudio** block (the shared studio repo: pull/push/commit); Secciones (global + del juego); Chats; Discord channels; Agentes; Tareas; Ajustes.
- **Center** — split-pane tabs (reuse `CenterWorkspace`). New tab targets: `chat`, `section`, `discord`, `agents`, `tasks`.
- **Right** — `RightPanel` replaces the `TerminalPanel` slot: tabs **Juego** (Godot web / native), **Web** (local HTML/CSS preview), **Consola** (Godot process output, xterm `TerminalView`).

**Two repos per session**:
- **Game repo** (`gameRoot`) — the open Godot project. The agent edits it directly.
- **Studio repo** (`studioRoot`, one per user machine, shared by all games, set in Ajustes → Estudio: pick folder / clone URL / create new) — holds team sections, agents, tasks and the Discord map. Layout:
```
<studio>/
  lemon-studio.json                 { version:1, discord:{ guildId, channels:{ "<sectionKey>": "<channelId>" } } }
  agents.json                       { version:1, agents: Agent[] }          (global, all games)
  sections/<sectionId>/...          global sections (md, png, mp3, …)
  games/<gameSlug>/sections/<sectionId>/...   per-game sections
  games/<gameSlug>/tasks.json       { version:1, tasks: Task[] }
```
`gameSlug` = slug of `config/name` in the game's `project.godot` (shared by the whole team, unlike folder names); fallback slug of the folder name. `sectionKey` = `"global/<id>"` or `"games/<slug>/<id>"`.

**Autonomous agent** (user decision): the OpenAI agent works like Claude Code CLI — it lists/reads/searches/writes/edits/deletes files, runs shell commands (godot, git, npm…) and git operations, and loops on tool calls until done, **with no per-action confirmation**. Guardrails (trust boundary): every file path resolves inside `gameRoot` or `studioRoot` (symlink-safe); command `cwd` must resolve inside one of them; commands have a timeout (default 120 s, max 600 s) and are killable; a **Detener** button aborts the stream and kills running commands; every tool call is shown live in the chat activity log with its arguments and (truncated) output; each turn takes **git snapshots** (temp-index `write-tree`, working tree untouched) of both repos before and after, so **"Deshacer cambios del agente"** restores exactly the files that changed during that turn; parallel threads cannot silently clobber each other (per-file claims + read-version checks, see §2 E).

**Key decisions (fixed, from request.md)**: Tauri only; Windows + macOS; OpenAI only; editable model ids, default `"Astra"` for every role, validated against `GET /v1/models`; Discord READ-ONLY with bot token; secrets in OS keyring (`keyring` crate); Godot 4.3+; native mode = Windows `SetParent` embed / macOS borderless window glued to the right panel; UI copy in Spanish; minimal code.

**Design decisions taken in this plan**:
1. **All network calls with secrets run in Rust** (reqwest already a dep). The frontend never receives the OpenAI key or Discord token; only `secret_present` booleans.
2. **OpenAI Responses API** (`POST /v1/responses`, `stream: true`, `store: true`, `previous_response_id`). Tool definitions are built in TS and forwarded by Rust. Images: `POST /v1/images/generations` (`b64_json`).
3. **Agent tool loop lives in TS** (`chatStore`); Rust exposes guarded primitives (`fs_*`, `agent_exec`, `git_checkpoint*`, git ops). Max 40 model rounds per user message.
4. **Sprite output location**: `generate_image` writes by default to the **game** at `assets/sprites/generated/<slug>.png` (Godot imports it, so the game can use it immediately). Concept art / references go to the studio only when the agent passes an `@studio/...` path (e.g. `@studio/games/<slug>/sections/sprites/`). Model = the `sprites` role model.
5. **Godot hot reload** = `notify` watcher on the game root (debounced 600 ms, ignoring `.godot/ .git/ .import/`) → web mode re-exports + reloads iframe; native mode restarts. The studio root is watched too, but its changes only refresh sections/agents/tasks views. (True in-place GDScript hot reload needs the Godot editor debugger — out of scope.)
6. **Web content via Tauri custom protocol `lemon`** with COOP/COEP/CORP headers (threaded Godot web exports work). Roots: web export cache + registered project dirs.
7. **macOS native docking** via the `LemonBridge` GDScript autoload (UDP bounds from the app), installed into the game with a first-time confirmation. Windows uses `SetParent`.
8. **Discord**: REST polling (30 s, open channel only) — no gateway. Attachments proxied by Rust (allowlisted CDN, 10 MB cap) as data URLs, like Orbitr `jira_attachment`.
9. **Removed from the fork**: voice/whisper, Jira/Jenkins/Bitbucket (keep `JiraMedia` → `DiscordMedia`), Claude usage/limits, Claude transcript readers (`agents/*` Rust), agent-CLI registry, approvals tray, news, updater. Kept: git, PTY/terminal, themes, palette, quick open, toasts, vim mode, shortcuts, focus mode, fonts.

**MVP-first order**: (1) toolchain + fork + secrets → (2) autonomous agent chat + routing + undo → (3) projects/git + studio repo → (4) Godot web + Web panel → (5) Discord read → (6) studio sections as context → (7) native Godot spike → (8) agents/tasks multi-agent → (9) polish.

## Acceptance Criteria

<!-- source: agent-derived — USER-CONFIRMED 2026-12-17 (AC-4, AC-5, AC-7, AC-10, AC-12 rewritten for rev 2: autonomous agent + studio repo) -->

**lemon-motor-app-AC-1**: The project at /Users/everit/Desktop/dev/team-lemon-motor is an independent git repo (no Orbitr history), product name "Team Lemon Motor", identifier `studio.teamlemon.motor`; `npm run typecheck`, `npm test`, `cargo test` and `npm run tauri build` succeed on macOS, and the CI workflow builds on `windows-latest` and `macos-latest`. /Users/everit/Desktop/dev/orbitr-workspace is unchanged (`git status --porcelain` identical before and after the fork).

**lemon-motor-app-AC-2**: In Ajustes the user can save, replace and delete the OpenAI API key and the Discord bot token; they are stored in the OS keyring (Keychain / Windows Credential Manager), never written to the state JSON files or any repo, and no command returns their value to the frontend.

**lemon-motor-app-AC-3**: In Ajustes > Modelos each role (general, codigo, sprites, analisis, historia, bugs) has an editable model id, default "Astra"; "Validar" marks each id as found/not found against `GET /v1/models`; an agent may override its role's model.

**lemon-motor-app-AC-4**: The center chat streams responses from OpenAI for the selected agent using the resolved model and accepts images (vision). The agent is autonomous: without any confirmation click it can list, read, search, write, edit and delete files and run shell commands and git operations (status, diff, commit, pull, push) in the open game project and the studio repo, looping on tool calls until it finishes (max 40 rounds per message). Every tool call appears live in the chat with its arguments, status and output. Paths or a command `cwd` outside those two roots are refused; commands time out (default 120 s) and the "Detener" button aborts the response and kills running commands. "Deshacer cambios del agente" on a finished turn restores every file that turn changed in both repos (listing them first). API errors (bad key, unknown model) are shown in Spanish in the chat.

**lemon-motor-app-AC-5**: The agent can generate an image with the `sprites` role model through the `generate_image` tool; by default the PNG is saved in the game at `assets/sprites/generated/<slug>.png` (or at an `@studio/...` path when the agent chooses the studio) and shown as a preview in the chat.

**lemon-motor-app-AC-6**: The left sidebar lists projects (folders containing `project.godot`, added via folder dialog) and for the selected project shows branch, changed-file count, commit with message, push, pull and branch switch, all working with HTTPS credentials as in Orbitr.

**lemon-motor-app-AC-7**: Right panel "Juego" in web mode exports the open Godot project to HTML5 and runs it in the panel; saving a file in the game (by the user or the agent; outside `.godot/`, `.git/`, `.import/`) triggers re-export and reload automatically; changes in the studio repo never reload the game; missing Godot binary, missing "Web" export preset or templates show a Spanish message with the fix.

**lemon-motor-app-AC-8**: Right panel "Web" opens a local .html file of the project (with its CSS/images) and reloads it when it changes on disk.

**lemon-motor-app-AC-9**: Discord (read-only): with a bot token, the app lists the configured server's text channels, shows recent messages with author/time, image attachments as previews (fullscreen on click) and other attachments as links; "Enviar al agente" adds the message text and its images to the active chat composer. The app never sends anything to Discord.

**lemon-motor-app-AC-10**: Team data lives in a separate studio git repo configured in Ajustes → Estudio (choose an existing folder, clone from URL, or create a new one); the sidebar offers commit, pull and push for it. Sections (Sprites, Personajes, Música, Historia, Avances, Bugs, General) exist globally (`sections/<id>/`) and per game (`games/<gameSlug>/sections/<id>/`); the user can create/edit markdown notes and view images; each section can be linked to a Discord channel (stored in `lemon-studio.json`) and shows that feed; an agent's selected sections (global + current game) are injected as text context (capped) into its instructions. No team data is written into the game repo.

**lemon-motor-app-AC-11**: Native mode: the Godot game runs as a native process whose window appears docked inside the right panel (Windows: child window via SetParent; macOS: borderless window aligned to the panel, following app move/resize, hidden when the app is minimized, and not covering other apps when the user switches away); the game restarts when project files change; the user can toggle web ↔ native.

**lemon-motor-app-AC-12**: Agents are defined in the studio repo `agents.json` (name, role, optional model override, system prompt, sections) and editable in the "Agentes" view; several chat threads with different agents can run in parallel; when two threads try to modify the same file, the second gets an explicit tool error (file claimed by another agent, or file changed since it was read) and nothing is silently overwritten; "Dividir tarea" asks the Director agent to split a goal into subtasks (structured JSON), the user reviews them and launches each in its own thread; tasks persist in the studio at `games/<gameSlug>/tasks.json`.

**lemon-motor-app-AC-13**: All new UI copy is in Spanish and uses Orbitr's tokens, fonts, radii, spring/ease values and honors reduced-motion.

## 2. Architecture Analysis

### Data Model / Type Definitions

Local = persisted with Orbitr `persistOptions` (state JSON in app data dir, per user). Studio = JSON/MD files in the studio repo (shared via git).

```ts
// src/features/agents/roles.ts
export const ROLES = ["general", "codigo", "sprites", "analisis", "historia", "bugs"] as const;
export type Role = (typeof ROLES)[number];
export const ROLE_LABEL: Record<Role, string>; // "General", "Código (GDScript)", "Sprites (imagen)", "Análisis", "Historia", "Bugs"
export const DEFAULT_MODEL = "Astra";
export function resolveModel(agent: Pick<Agent, "role" | "model">, models: Record<Role, string>): string;

// src/features/agents/agentsStore.ts — Studio: agents.json { "version": 1, "agents": Agent[] }
export interface Agent {
  id: string;            // slug, unique
  name: string;          // "Director", "Programador", ...
  role: Role;
  model?: string;        // override; empty => settings.models[role]
  prompt: string;        // system instructions (Spanish)
  sections: SectionId[]; // injected from global + current game scope
}
// Seed (in memory when file missing, written on first edit): director(general), programador(codigo), artista(sprites), guionista(historia), qa(bugs)

// src/features/sections/sections.ts
export const SECTIONS = ["sprites", "personajes", "musica", "historia", "avances", "bugs", "general"] as const;
export type SectionId = (typeof SECTIONS)[number];
export type SectionScope = "global" | "game";
export function sectionDir(scope: SectionScope, id: SectionId, gameSlug: string): string; // "@studio/sections/<id>" | "@studio/games/<slug>/sections/<id>"
export function sectionKey(scope: SectionScope, id: SectionId, gameSlug: string): string; // "global/<id>" | "games/<slug>/<id>"

// src/features/studio/studio.ts — Studio: lemon-studio.json
export interface StudioConfig { version: 1; discord: { guildId: string; channels: Record<string /*sectionKey*/, string /*channelId*/> } }
export function gameSlug(projectGodotText: string, folderName: string): string; // slug(config/name) || slug(folderName)

// src/features/chat/chatStore.ts — Local key "lemon.chats"
export interface ChatThread {
  id: string; projectId: string; agentId: string; title: string; lastResponseId?: string;
  messages: ChatMessage[]; turns: Turn[];
  busy: boolean; // not persisted
}
export interface Turn {
  id: string; startedAt: number; endedAt?: number;
  status: "running" | "done" | "stopped" | "error";
  checkpoints: { repo: string; before: string; after?: string }[]; // tree shas from git_checkpoint
  undone?: boolean;
}
export type ToolName = "list_files" | "read_file" | "search_files" | "write_file" | "edit_file" | "delete_file" | "run_command" | "git" | "generate_image";
export type ChatMessage =
  | { id: string; kind: "user"; text: string; images: string[]; at: number }
  | { id: string; kind: "assistant"; text: string; model: string; at: number; turnId: string }
  | { id: string; kind: "tool"; turnId: string; callId: string; name: ToolName; args: Record<string, unknown>;
      status: "running" | "ok" | "error" | "cancelled"; output?: string /* ≤ 30 000 chars */; image?: string /* data URL, generate_image */; startedAt: number; endedAt?: number }
  | { id: string; kind: "error"; text: string; at: number };

// src/features/tasks/tasks.ts — Studio: games/<slug>/tasks.json { "version": 1, "tasks": Task[] }
export interface Task { id: string; title: string; agentId: string; prompt: string; status: "pendiente" | "en_curso" | "hecha"; threadId?: string; parent?: string }

// src/features/godot/godotStore.ts — Local key "lemon.godot" (mode + webFile persisted)
export type GodotMode = "web" | "native";
export interface GodotState { mode: GodotMode; status: "idle" | "exporting" | "running" | "error"; message?: string; webUrl?: string; ptyId?: number; reloadToken: number; webFile: Record<string, string> }

// src/stores/settingsStore.ts additions (Local "lemon.settings")
godotPath: string;              // "" = autodetect
models: Record<Role, string>;   // default all "Astra"
studioPath: string;             // "" = not configured
commandTimeoutSec: number;      // default 120, clamp 5..600

// src/types/index.ts TabTarget additions
| { type: "chat"; id: string } | { type: "section"; scope: SectionScope; id: SectionId } | { type: "discord"; channelId: string }
| { type: "agents" } | { type: "tasks" }
// removed: "integrations" | "news" | "jira" | "jenkins" | "bitbucket" | "agent"
```

Rust shared types:

```rust
// src-tauri/src/commands/fs.rs
#[derive(Deserialize, Clone)] pub struct Roots { pub game: Option<String>, pub studio: Option<String> }
#[derive(Serialize)] pub struct Entry { name: String, path: String /* same prefix convention */, dir: bool, size: u64 }
#[derive(Serialize)] pub struct ReadResult { text: String, version: String }
#[derive(Serialize)] pub struct Hit { path: String, line: u32, text: String }
// src-tauri/src/commands/exec.rs
#[derive(Serialize)] pub struct ExecResult { code: Option<i32>, timed_out: bool, killed: bool, output: String /* tail ≤ 30 000 chars */ }
// src-tauri/src/git/checkpoint.rs
#[derive(Serialize, Deserialize, Clone)] pub struct Change { status: String /* "A" | "M" | "D" */, path: String }
// src-tauri/src/commands/openai.rs
#[derive(Deserialize)] #[serde(rename_all = "camelCase")]
pub struct ChatRequest { thread_id: String, model: String, instructions: String, input: serde_json::Value, previous_response_id: Option<String>, tools: Vec<serde_json::Value>, format: Option<serde_json::Value> }
#[derive(Serialize, Clone)] #[serde(tag = "event", content = "data", rename_all = "camelCase")]
pub enum ChatEvent { Delta(String), ToolCall { call_id: String, name: String, arguments: String }, Done { response_id: String }, Error(String) }
// src-tauri/src/godot/mod.rs
#[derive(Serialize)] pub struct GodotInfo { path: String, version: String }
#[derive(Deserialize)] pub struct Bounds { x: f64, y: f64, width: f64, height: f64, visible: bool, top: bool } // logical px, main window content area
```

**Path convention (agent + fs commands)**: a path is relative to `gameRoot` (`"scenes/player.gd"`), or relative to `studioRoot` when prefixed with `@studio/` (`"@studio/games/mi-juego/sections/bugs/b12.md"`). Absolute paths, `..`, drive prefixes are rejected. Separators normalized to `/` in everything returned.

### Data Flow

**A. Autonomous chat turn**
1. `Composer` → `chatStore.send(threadId, text, images)` → user msg; new `Turn{status:"running"}`; `busy=true`.
2. `git_checkpoint(gameRoot)` and `git_checkpoint(studioRoot)` (if set) → `turn.checkpoints[].before` (failure → yellow note "Sin git: no se podrá deshacer", turn continues).
3. Model = `resolveModel(agent, settings.models)`; `instructions = agent.prompt + envBlock() + buildContext(...)` (sections, capped 24 000 chars).
4. Round loop (≤ 40): `openai.chat({threadId, tools: TOOL_DEFS, input, previousResponseId})` → `delta` appends assistant text; each `toolCall` → tool msg `running` → `runTool(ctx, name, args)` (§E) executed **sequentially in call order** → tool msg `ok|error` + output → after the response's `done`, if there were tool calls: `input = [{type:"function_call_output", call_id, output}]`, `previousResponseId = done.responseId`, next round; else end.
5. End (done / stopped / error / round cap): `git_checkpoint` again → `after`; `claims.releaseAll(threadId)`; `turn.endedAt`; `busy=false`.
6. Writes land on disk → watcher → Godot reload (flow C) for game paths; studio paths → sections/agents/tasks refresh.

**B. Stop**: "Detener" → `openai_cancel(threadId)` (Rust flag checked per stream chunk → stream ends with `Error("cancelado")`) + `agent_kill(runId)` for the thread's running command → running tool msgs → `cancelled`; turn `stopped`; step A.5 still runs (so the turn is undoable).

**C. Undo turn**: "Deshacer cambios del agente" → for each checkpoint `git_checkpoint_changes(repo, before, after)` → `ConfirmDialog` listing the files (and warning "Otros agentes están trabajando; también se revertirán estos archivos si los tocaron" when another thread is busy) → `git_checkpoint_restore(repo, before, changes)` → `turn.undone = true`. A turn without `after` (app crashed) uses a fresh snapshot as `after`.

**D. Godot web mode**
```
open project / mode=web → godot_export_web(godot, gameRoot)  (godot --headless --path P --export-debug "Web" <cache>/web/<hash>/index.html)
   → url lemon://localhost/web/<hash>/index.html  (Windows: http://lemon.localhost/web/<hash>/index.html) → <iframe>
watch_start(gameRoot, studioRoot) → notify debounce 600 ms → emit "project-changed" {root, paths}
   → root == gameRoot: web ? re-export (coalesced) + reloadToken++ : restart native
   → root == studioRoot: sections/agents/tasks stores reload (never Godot)
```

**E. Tool execution and multi-agent safety (`src/features/chat/tools.ts`, `claims.ts`)**
- `ctx = { threadId, turnId, roots: {game, studio}, versions: Map<path, version> /* per thread, memory only */ }`.
- `read_file` stores `versions[path] = result.version`.
- `write_file`/`edit_file`/`delete_file`/`generate_image`: first `claims.claim(path, threadId)`; if claimed by another busy thread → tool error `"Archivo en uso por el agente «X» en otro chat; espera o trabaja en otro archivo"`. Then call Rust with `expectVersion`: existing file → must have been read by this thread (`versions[path]`, else tool error "Lee el archivo antes de modificarlo") and Rust rejects if the current content hash differs ("El archivo cambió desde tu última lectura; vuelve a leerlo"); new file → `expectVersion: ""` (must not exist). New version stored after a successful write/edit.
- `run_command`: no claims (cannot know what it touches); documented; undo covers it via snapshots.
- Claims are released when the thread's turn ends or is stopped. Claims live in a module-level `Map<path, threadId>` (one JS thread, no races).

**F. Discord read**: unchanged from rev 1 — `DiscordView` → `discord_get` (Rust allowlist, `Bot` token from keyring) → `parseMessages` → `DiscordMedia` (`discord_attachment` → data URL). Poll 30 s while visible. "Enviar al agente" → `chatStore.addToComposer`.

**G. Sections**: `SectionView(scope, id)` → `fs_list(roots, sectionDir(...))` → md edited in `<textarea>` (autosave `fs_write` with `expectVersion: undefined`), images via `fs_read_base64`. Shared via studio commit/push from the sidebar Estudio block.

### Contract Specifications

**Tauri commands** (all `Result<T, String>`; error strings are Spanish and user/model-facing).

```rust
// commands/secrets.rs — names allowlist "openai" | "discord"; keyring service "studio.teamlemon.motor"
#[tauri::command] fn secret_set(name: String, value: String) -> Result<(), String>
#[tauri::command] fn secret_delete(name: String) -> Result<(), String>
#[tauri::command] fn secret_present(name: String) -> bool
pub(crate) fn secret_get(name: &str) -> Option<String>            // Rust-only, never a command

// commands/openai.rs (base https://api.openai.com/v1)
#[tauri::command] async fn openai_models() -> Result<Vec<String>, String>
#[tauri::command] async fn openai_chat(state: State<'_, Cancels>, req: ChatRequest, on_event: Channel<ChatEvent>) -> Result<(), String>
#[tauri::command] fn openai_cancel(state: State<'_, Cancels>, thread_id: String)   // Cancels(Mutex<HashSet<String>>); removed when the next chat for that thread starts
#[tauri::command] async fn openai_image(model: String, prompt: String, size: String) -> Result<String /*b64 png*/, String> // size ∈ 1024x1024 | 1024x1536 | 1536x1024

// commands/fs.rs — every path goes through resolve(); text read cap 2 MB, binary 10 MB; skip .git .godot .import node_modules in tree/search
pub(crate) fn resolve(roots: &Roots, path: &str) -> Result<PathBuf, String>   // see T013
#[tauri::command] fn fs_list(roots: Roots, path: String) -> Result<Vec<Entry>, String>              // non-recursive, dirs first
#[tauri::command] fn fs_tree(roots: Roots, path: String, max: usize) -> Result<Vec<String>, String> // recursive file paths (prefixed like input)
#[tauri::command] fn fs_read(roots: Roots, path: String) -> Result<ReadResult, String>
#[tauri::command] fn fs_write(roots: Roots, path: String, text: String, expect_version: Option<String>) -> Result<String /*new version*/, String>
#[tauri::command] fn fs_edit(roots: Roots, path: String, old: String, new: String, replace_all: bool, expect_version: Option<String>) -> Result<String, String>
#[tauri::command] fn fs_delete(roots: Roots, path: String, expect_version: Option<String>) -> Result<(), String> // file, or EMPTY dir; never a root itself
#[tauri::command] fn fs_search(roots: Roots, path: String, query: String, max: usize) -> Result<Vec<Hit>, String> // case-insensitive substring, text files ≤ 2 MB
#[tauri::command] fn fs_read_base64(roots: Roots, path: String) -> Result<String, String>
#[tauri::command] fn fs_write_base64(roots: Roots, path: String, b64: String, expect_version: Option<String>) -> Result<String, String>
#[tauri::command] fn project_is_godot(root: String) -> bool
// version = 16-hex-char std DefaultHasher(content bytes). expect_version: None = no check; Some("") = must not exist; Some(v) = current version must equal v.
// edit: `old` must occur exactly once unless replace_all (0 → "No se encontró el texto", >1 → "El texto aparece N veces; añade contexto o usa replace_all").

// commands/exec.rs — agent shell
#[tauri::command] async fn agent_exec(state: State<'_, Runs>, roots: Roots, cwd: String, command: String, timeout_secs: u64, run_id: String, env_godot: Option<String>, on_out: Channel<String>) -> Result<ExecResult, String>
#[tauri::command] fn agent_kill(state: State<'_, Runs>, run_id: String) -> Result<(), String>   // Runs(Mutex<HashMap<String, u32 /*pid*/>>)
// shell: macOS `/bin/zsh -lc <command>` (process_group(0)); Windows `powershell -NoProfile -NonInteractive -Command <command>` via process::command (CREATE_NO_WINDOW)
// env: GIT_TERMINAL_PROMPT=0, CI=1, GODOT=<env_godot> when Some; stdin null; timeout clamp 5..=600

// git — new in git/mod.rs + git/checkpoint.rs, commands in commands/git.rs
#[tauri::command] async fn git_init(path: String) -> Result<(), String>                          // git init -b main -- <path>
#[tauri::command] async fn git_clone(url: String, dest: String) -> Result<(), String>           // https/ssh/file only; git clone -- <url> <dest>; uses withAuth flow on auth error
#[tauri::command] async fn git_checkpoint(repo: String) -> Result<String /*tree sha*/, String>
#[tauri::command] async fn git_checkpoint_changes(repo: String, before: String, after: String) -> Result<Vec<Change>, String> // git diff --name-status --no-renames before after
#[tauri::command] async fn git_checkpoint_restore(repo: String, before: String, changes: Vec<Change>) -> Result<(), String>
// (existing Orbitr git_status/git_diff/git_stage/git_commit/git_push/git_pull reused by the agent `git` tool and the sidebar)

// commands/godot.rs, protocol.rs, godot/watch.rs
#[tauri::command] fn godot_detect(configured: String) -> Result<GodotInfo, String>
#[tauri::command] async fn godot_export_web(app: AppHandle, godot: String, root: String) -> Result<String /* "web/<hash>/index.html" */, String>
#[tauri::command] fn godot_install_bridge(root: String) -> Result<(), String>
#[tauri::command] fn godot_run_native(app: AppHandle, pty: State<PtyManager>, godot: String, root: String, bounds: Bounds, on_event: Channel<PtyEvent>) -> Result<u32, String>
#[tauri::command] fn godot_set_bounds(app: AppHandle, bounds: Bounds) -> Result<(), String>
#[tauri::command] fn godot_stop(pty: State<PtyManager>) -> Result<(), String>
#[tauri::command] fn web_root_register(root: String) -> u32
#[tauri::command] fn watch_start(app: AppHandle, roots: Vec<String>) -> Result<(), String>  // replaces previous watchers; event "project-changed" { root, paths }

// commands/discord.rs — unchanged from rev 1 (GET-only allowlist, attachment host allowlist, 429 handling)
#[tauri::command] async fn discord_connect(token: String) -> Result<String, String>
#[tauri::command] async fn discord_get(path: String) -> Result<String, String>
#[tauri::command] async fn discord_attachment(url: String) -> Result<String, String>
// allowlist: ^/users/@me/guilds$ | ^/guilds/\d+/channels$ | ^/channels/\d+/messages(\?limit=\d{1,3}(&before=\d+)?)?$ | ^/channels/\d+$
```

**Agent tool definitions** (built in `src/features/chat/tools.ts`, sent in `tools`, all `"type":"function","strict":true`, `additionalProperties:false`, every property required — optional values use `["string","null"]`):

| Tool | Parameters | Executor | Output to model |
|---|---|---|---|
| `list_files` | `path: string` ("" = game root, "@studio/" = studio root), `recursive: boolean` | `fs_list` / `fs_tree(max 500)` | one path per line, dirs end with `/` |
| `read_file` | `path` | `fs_read` | file text (≤ 2 MB; output to model capped 60 000 chars with note) |
| `search_files` | `path`, `query` | `fs_search(max 200)` | `path:line: text` lines |
| `write_file` | `path`, `content` | `fs_write` | "ok (N bytes)" |
| `edit_file` | `path`, `old`, `new`, `replace_all: boolean` | `fs_edit` | "ok" |
| `delete_file` | `path` | `fs_delete` | "ok" |
| `run_command` | `command`, `cwd: string\|null` (default game root), `timeout_secs: integer\|null` | `agent_exec` | `exit N` / `timeout` + output tail |
| `git` | `repo: "game"\|"studio"`, `action: "status"\|"diff"\|"commit"\|"pull"\|"push"`, `message: string\|null` | Orbitr git cmds (`commit` = stage all + commit) | summary text |
| `generate_image` | `prompt`, `path: string\|null` (default `assets/sprites/generated/<slug>-<ts>.png`), `size: "1024x1024"\|"1024x1536"\|"1536x1024"` | `openai_image` (sprites role model) + `fs_write_base64` | "guardado en <path>" (+ preview in UI) |

**Environment block appended to instructions** (`envBlock()`): OS + shell, game name/slug, path convention (`@studio/`), studio layout summary, "Trabajas de forma autónoma: usa las herramientas, verifica tus cambios (p. ej. `$GODOT --headless --path . --quit`), no pidas confirmación", Godot binary available as `$GODOT`.

**Custom protocol**: `lemon://localhost/web/<hash>/<file>` → `<app_cache_dir>/web/<hash>/<file>`; `lemon://localhost/p/<idx>/<rel>` → registered project root. Headers: `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp`, `Cross-Origin-Resource-Policy: cross-origin`, correct `Content-Type` (wasm = `application/wasm`, pck = `application/octet-stream`). Traversal → 404.

**LemonBridge UDP** (app → Godot, 127.0.0.1:PORT): `{"x":int,"y":int,"w":int,"h":int,"visible":bool,"top":bool}` screen px. Bridge parses `--lemon-port=N` from `OS.get_cmdline_user_args()`; absent → `queue_free()`.

**Responses API body (Rust)**: `{"model","instructions","input","stream":true,"store":true,"previous_response_id"?, "tools"? (omit when empty), "text":{"format":…}? }`. SSE consumed: `response.output_text.delta` → Delta; `response.output_item.done` with `item.type=="function_call"` → ToolCall{call_id,name,arguments}; `response.completed` → Done(id); `error`/`response.failed` → Error.

**Task split** (Director, `text.format = {type:"json_schema", name:"tareas", strict:true, schema}`):
```json
{"type":"object","properties":{"tasks":{"type":"array","items":{"type":"object","properties":{"title":{"type":"string"},"agentId":{"type":"string","enum":["<agent ids>"]},"prompt":{"type":"string"}},"required":["title","agentId","prompt"],"additionalProperties":false}}},"required":["tasks"],"additionalProperties":false}
```

### Before/After Analysis

Files are copied from ORBITR first, then modified in the new repo. "Before" = the copied Orbitr state.

| Component | Before (Orbitr) | After (Lemon Motor) | Why |
|---|---|---|---|
| `package.json` | name `orbitr-workspace`; release scripts; `@tauri-apps/plugin-updater` | name `team-lemon-motor`, `0.1.0`; no updater/release scripts; `"doctor": "node scripts/check-toolchain.mjs"` | identity |
| `src-tauri/Cargo.toml` | crate `orbitr`, lib `orbitr_lib`; cpal, whisper-rs, security-framework, tauri-plugin-updater | crate `team-lemon-motor`, lib `lemon_motor_lib`; remove those 4; add `keyring = { version = "3", features = ["apple-native","windows-native"] }`, `notify = "8"`, `notify-debouncer-mini = "0.6"`, windows-only `windows = { version = "0.61", features = ["Win32_Foundation","Win32_UI_WindowsAndMessaging"] }` (verify latest at implement time) | secrets, watcher, SetParent |
| `src-tauri/tauri.conf.json` | "Orbitr Workspace", `dev.orbitr.workspace`, updater | "Team Lemon Motor", `studio.teamlemon.motor`, no updater, `createUpdaterArtifacts: false`, shortDescription "Motor de estudio para juegos Godot con OpenAI" | identity |
| `src-tauri/capabilities/default.json` | `updater:default` | removed; add `core:window:allow-inner-position`, `core:window:allow-scale-factor` | bounds sync |
| `src-tauri/src/main.rs` | `orbitr_lib::run()` | `lemon_motor_lib::run()` | crate rename |
| `src-tauri/src/lib.rs` | mods agents, voice; updater; VoiceState; jira/jenkins/bitbucket/voice handlers | mods `commands, fonts, git, godot, persistence, process, protocol, terminal`; `.manage(Cancels, Runs, WebRoots, Watcher, GodotNative)`; `register_asynchronous_uri_scheme_protocol("lemon", protocol::handle)`; handlers = system, terminal, state, git (+init/clone/checkpoint), fonts, secrets, openai, fs, exec, godot, discord; Exit kills PTYs, agent runs and native Godot | strip + wire |
| `src-tauri/src/commands/mod.rs` | `system, terminal, agents, state, voice, git, fonts, jira, jenkins, bitbucket` | `system, terminal, state, git, fonts, secrets, openai, fs, exec, godot, discord` | |
| `src-tauri/src/git/mod.rs` | no init/clone | + `init(path)`, `clone(url, dest)`; `mod checkpoint;` | studio repo + undo |
| `src/main.tsx` | rehydrates Jira/Jenkins/Bitbucket…; polling starters | rehydrate layout, workspaces, tabs, history, sessions, settings, snippets, folders, chats, godot; `TAB_TYPES = home, workspace, project, settings, git, chat, section, discord, agents, tasks` | removed features |
| `src/components/layout/AppShell.tsx` | right slot `TerminalPanel`; VoiceIndicator, ApprovalsTray | right slot `RightPanel` ("Redimensionar panel derecho"); overlays removed | Godot/Web panel |
| `src/stores/layoutStore.ts` | `TERMINAL_MAX 760`, `terminalWidth 420` | keep names, `TERMINAL_MAX 1100`, default 560, `rightTab`; key `lemon.layout` | game width |
| `src/stores/settingsStore.ts` | voice*, limit*; `orbitr.settings` | remove voice/limit fields; add `godotPath`, `models`, `studioPath`, `commandTimeoutSec`; key `lemon.settings` | routing + studio |
| all persist names | `orbitr.*` | `lemon.*` | identity |
| `src/types/index.ts` | TabTarget incl. agent/integrations/news/jira/jenkins/bitbucket | TabTarget per §2 | |
| `src/features/tabs/renderTarget.tsx`, `describeTab.ts` | Orbitr cases | chat/section/discord/agents/tasks (lucide MessageSquare, FolderOpen, Hash, Bot, ListChecks) | |
| `src/components/sidebar/Sidebar.tsx` | workspaces, projects, agent sessions, integrations | Proyectos (+git block), Estudio (git block), Chats, Secciones, Discord, Agentes, Tareas | |
| `src/components/settings/SettingsView.tsx` | theme, terminal, voice, updates, limits, snippets | theme, terminal, Cuentas, Modelos, Godot, **Estudio**, **Agente** (timeout), snippets | |
| `src/components/jira/JiraMedia.tsx` | Jira tiles | copied to `src/components/discord/DiscordMedia.tsx` (`discord_attachment`) | reuse previews |
| `.github/workflows/release.yml` | release + updater signing | `build.yml`: typecheck, tests, cargo test, tauri build, upload artifacts; mac + windows matrix | Windows check from Mac |
| `README.md` | Orbitr docs | Spanish README incl. studio repo layout and agent autonomy notice | onboarding |
| rev 1 `.lemon/` design | team data inside each game under `.lemon/` | **removed**: nothing is written into the game except agent edits, generated sprites and (native mode, confirmed) `addons/lemon_bridge` | user decision |
| rev 1 "Aplicar" flow | `write_file` pending until click; `lineDiff` card | **removed**: tools execute immediately; activity log + per-turn undo | user decision |

## Team Selection

| Skill | Reason for Selection |
|-------|---------------------|
| _None selected_ | Available advisers (api-first, backend-architect hexagonal/DDD, integration-test WireMock/@AdapterIT, unit-test BDDMockito/Mother) target Java/REST backends. This is a Tauri (Rust commands + React) desktop app forked from an existing codebase whose patterns are fixed (command → module, `services/*.ts` bridge, zustand stores). Rev 2 changes (autonomous tool loop, studio repo) do not change that: they add Rust commands and TS stores in the same patterns. |

## Advice Received

No advisers consulted (zero selected). Patterns come from the Orbitr codebase: `commands/jira.rs` (allowlisted proxy + attachment data URLs + allowlist unit tests), `process.rs` (Windows-safe spawning, used by `agent_exec` and git), `git/extra.rs` (stash/pull/push helpers), `persistence/mod.rs` (atomic JSON), `stores/persist.ts` (explicit hydration), `components/jira/JiraMedia.tsx` (previews).

## 3. Implementation Tasks

Conventions for the implementer: copy Orbitr code instead of rewriting; Spanish UI copy; reuse tokens/classes from `src/styles/index.css`, `EASE = [0.2, 0, 0, 1]`, springs from AppShell (420/42) and Toaster (500/36); no new npm dependencies (Rust deps listed in §2 only); every new Rust guard/allowlist gets `#[cfg(test)]` tests like ORBITR `commands/jira.rs`; TS tests use `node --test` (`*.test.ts` next to the module, pure functions only). All background processes go through `process::command`.

## Phase 1: Toolchain, fork & secrets (Foundational) 🎯 MVP-0

**Purpose**: an independent, renamed, building app with Orbitr-only features removed and secure secret storage.

- [X] T001 Write Spanish README with toolchain setup and verification steps — README.md

**Details for T001**: Replace Orbitr README. Sections: "Qué es", "Requisitos", "Instalación macOS", "Instalación Windows", "Primer arranque", "Repositorio del estudio" (layout from §1, how to create/clone it), "Agente autónomo" (what it can do, guardrails, Detener, Deshacer, that commands are NOT sandboxed beyond cwd), "Bot de Discord", "Godot: exportación Web". macOS (no sudo): `xcode-select --install`; `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y` + `source "$HOME/.cargo/env"`; Node ≥ 20; git; Godot 4.3+ `.app` in `/Applications` or `~/Applications`; Editor → Manage Export Templates → Download; Project → Export → Add "Web" preset named exactly `Web`. Windows: `setup.cmd` (copied from Orbitr; remove whisper CMake/LLVM steps, see T005). Discord: create app → Bot → enable **Message Content Intent** → OAuth2 URL scope `bot`, permissions View Channels + Read Message History → invite; copy server ID (Developer Mode). Verification: `npm run doctor`, `npm install`, `npm run tauri dev`.

- [X] T002 Create toolchain check script — scripts/check-toolchain.mjs

**Details for T002**: Node stdlib only (`execFileSync`). Prints ✔/✘ + Spanish fix hints for `node` (≥20), `npm`, `rustc`, `cargo`, `git`, Godot (`godot`/`godot4` on PATH or mac `/Applications/Godot.app/Contents/MacOS/Godot`, `~/Applications/...`; optional "necesario para el panel Juego"). Windows: optional `where cl` hint. Exit 1 if a required tool (node, npm, rustc, cargo, git) is missing. Script entry added in T004.

- [X] T003 Copy Orbitr into the project as a fresh repo — /Users/everit/Desktop/dev/team-lemon-motor/

**Details for T003**: First record `git -C /Users/everit/Desktop/dev/orbitr-workspace status --porcelain` output. From project root (keep `.sdd/`):
`rsync -a --exclude node_modules --exclude dist --exclude .git --exclude .sdd --exclude .claude --exclude tsconfig.tsbuildinfo --exclude 'src-tauri/target' --exclude 'src-tauri/gen' /Users/everit/Desktop/dev/orbitr-workspace/ /Users/everit/Desktop/dev/team-lemon-motor/` then `git init -b main`. Delete `RELEASING.md`, `scripts/bump-version.mjs`, `scripts/set-release-repo.mjs`. `.gitignore` has `node_modules`, `dist`, `src-tauri/target`, `src-tauri/gen`, `.DS_Store`. Re-run the ORBITR status command: output must be identical. NEVER write to ORBITR.

- [X] T004 Rename identity (package, crate, bundle, persist keys, titles) — src-tauri/tauri.conf.json

**Details for T004**: Apply Before/After rows for `package.json` (+ `doctor` script), `src-tauri/Cargo.toml` (name/lib), `tauri.conf.json`, `src-tauri/src/main.rs`, `index.html` `<title>Team Lemon Motor</title>`, lib.rs `.expect("error while building Team Lemon Motor")`. Replace every persist `name: "orbitr.` → `"lemon.` (`grep -rn '"orbitr\.' src`) and visible "Orbitr" strings (`grep -rni orbitr src`). `components/ui/Logo.tsx` → simple lemon glyph SVG (circle + leaf, accent token). Keep Orbitr icons until a logo exists.

- [X] T005 Remove Orbitr-only Rust features and add new deps — src-tauri/src/lib.rs

**GATE RESULT (T005)**: PASS. `cargo check` + `cargo test` (22 tests) green and `tauri build --debug --no-bundle` builds the binary; no code fixes needed, planned crate versions (keyring 3.6, notify 8.2, notify-debouncer-mini 0.6, windows 0.61) resolved and compiled; Cargo.lock regenerated. Warnings: unused deps base64, notify-debouncer-mini, reqwest (kept for upcoming batches; prune if still unused).

**Details for T005**: Delete `src-tauri/src/voice/`, `src-tauri/src/agents/`, `commands/{voice,agents,jira,jenkins,bitbucket}.rs` (T034 reads the jira pattern from ORBITR). Update `commands/mod.rs`/`lib.rs` per Before/After (keep `system, terminal, state, git, fonts`). If `commands::agents::resolve_executable` is used by terminal/editor code, move it unchanged into `commands/system.rs`. Cargo.toml: remove cpal, whisper-rs (both target tables), security-framework, tauri-plugin-updater; add keyring/notify/notify-debouncer-mini/windows (§2). Strip whisper/CMake/LLVM steps from `scripts/windows-setup.ps1`. Gate: `cargo check` + `cargo test` in `src-tauri`.

- [X] T006 Remove Orbitr-only frontend features until typecheck passes — src/main.tsx

**DEVIATIONS (T006)**: kept `components/agents/AgentView.tsx` as a slim PTY view (stop/restart/end + TerminalView) and the `agent` TabTarget, because editors (Vim/Neovim) and CLI sessions still run through the agent-session machinery (`openInEditor`, `restore`, sidebar); kept `services/agents.ts` with only `resolveExecutable`; added `features/sessions/focusTarget.ts` (replaces voice `resolveVoiceTarget`); `components/discord/DiscordMedia.tsx` has a local Jira-shaped shim (stubs `attachmentUrl`/`copyImage` reject "pending T037"). Deleted `components/git/pr` (Bitbucket PRs) and `components/workspace/SectionPage.tsx`, `features/agents/{news,models}*`. Removed voice/limit fields from settingsStore and `timelineOpen` from layoutStore. Gate run: typecheck OK, `npm test` 6/6, `npm run build` OK; `npm run tauri dev` not run (needs Rust).

**Details for T006**: Delete `src/components/{voice,jira,jenkins,bitbucket,usage,timeline,approvals,review}`, `src/features/{voice,jira,jenkins,bitbucket,usage,timeline,approvals,updates}`, `src/services/{voice,usage,agents}.ts`, `components/settings/UpdatesSection.tsx`, `components/agents/{AgentNews,PopularModels,AgentIntegrations,IdeIntegrations,ChatHistory}.tsx`. BEFORE deleting `components/jira/JiraMedia.tsx` copy it to `src/components/discord/DiscordMedia.tsx` (adapted in T037). Keep `features/agents/registry.ts` only if terminal/editor launching needs it; delete `components/agents/AgentView.tsx`. Fix compile errors: `main.tsx`, `AppShell.tsx`, `renderTarget.tsx`/`describeTab.ts`/`types/index.ts` (keep home/workspace/project/settings/git), `Sidebar.tsx`, `SettingsView.tsx`, `CommandPalette`, `StatusBar`, `HomeView`/`ProjectView` widgets. Remove `@tauri-apps/plugin-updater`. Gate: `npm install && npm run typecheck && npm test`; `npm run tauri dev` opens.

- [X] T007 Add keyring-backed secret store and commands — src-tauri/src/commands/secrets.rs
**GATE RESULT (T007)**: PASS. keyring 3 API (Entry::new/set_password/get_password/delete_credential/NoEntry) compiles; `cargo test` secrets tests pass; npm typecheck and npm test (9) pass.

**Details for T007**: `const SERVICE = "studio.teamlemon.motor"`; `fn valid(name) -> bool { matches!(name, "openai" | "discord") }`. `keyring::Entry::new(SERVICE, name)` → `set_password`/`get_password`/`delete_credential` (`NoEntry` → Ok on delete, None on get). Commands per §2 + `pub(crate) fn secret_get`. Trim; reject empty and > 512 chars. Register in lib.rs. Test: `valid()`.

- [X] T008 Add roles module and new settings fields — src/stores/settingsStore.ts

**Details for T008**: Create `src/features/agents/roles.ts` (ROLES, ROLE_LABEL, DEFAULT_MODEL, `resolveModel` = `agent.model?.trim() || models[agent.role]?.trim() || DEFAULT_MODEL`). Settings: remove voice/limit fields; add `godotPath: ""`, `models` (all "Astra"), `studioPath: ""`, `commandTimeoutSec: 120`. Add `src/features/agents/roles.test.ts`: override wins, blank override → role, missing role → "Astra".

- [X] T009 Add Cuentas, Modelos, Godot and Agente sections to Settings — src/components/settings/SettingsView.tsx

**Details for T009**: New `src/services/secrets.ts` (`set/remove/present`), `SecretsSection.tsx` (rows "OpenAI API key" / "Token del bot de Discord": password `<input>` + "Guardar" + "Eliminar" + `StatusDot`; never pre-fills), `ModelsSection.tsx` (input per role bound to `settings.models[role]`; "Validar con OpenAI" → `openai_models()` → ✔ / ✘ "no existe en tu cuenta"; hidden until T011), Godot row (`godotPath` + "Detectar" → `godot_detect`, hidden until T027), "Agente" row: number input `commandTimeoutSec` (5–600) + static notice "El agente modifica archivos y ejecuta comandos sin pedir confirmación. Usa Detener y Deshacer." Estudio section is T025. Use existing SettingsView row primitives.

- [X] T010 Adapt CI to build and test on macOS and Windows without updater — .github/workflows/build.yml

**Details for T010**: Rename `release.yml` → `build.yml`. Keep OS matrix; remove `TAURI_SIGNING_*`, release/publish steps, `latest.json`. Steps: checkout → setup-node (lts) → `npm ci` → rust toolchain → `npm run typecheck` → `npm test` → `cargo test --manifest-path src-tauri/Cargo.toml` → `npm run tauri build` → `actions/upload-artifact` of `src-tauri/target/release/bundle/**`. Triggers: push to main + `workflow_dispatch`. (git is preinstalled on runners — needed by checkpoint tests.)

**Checkpoint Phase 1**:
- [ ] `npm run doctor` reports all required tools (after the user installs Rust)
- [ ] `npm run typecheck`, `npm test`, `cargo test` pass; `npm run tauri dev` shows the Orbitr-styled shell titled "Team Lemon Motor"
- [ ] Saving the OpenAI key shows "Guardada"; it is in Keychain Access under `studio.teamlemon.motor`; `grep -r sk- ~/Library/Application\ Support/studio.teamlemon.motor` finds nothing
- [ ] ORBITR `git status --porcelain` unchanged; new repo has its own `git log`

---

## Phase 2: US1 — Autonomous OpenAI agent with per-role model routing (P1) 🎯 MVP-1

**Goal**: chat with an agent that autonomously edits the game/studio and runs commands, with live activity log, Stop and per-turn undo.

**Independent Test**: valid key + a real model id for "General"; open a Godot game (git repo); ask "Crea scripts/hola.gd que imprima hola en _ready y comprueba que Godot lo parsea". The chat shows `write_file` then `run_command` cards with output; the file exists; "Deshacer cambios del agente" lists `scripts/hola.gd` and deletes it.

- [X] T011 Implement OpenAI Rust client (models, streaming, cancel, images) — src-tauri/src/commands/openai.rs

**Details for T011**: Shared `reqwest::Client` (`OnceLock`). Key from `secrets::secret_get("openai")` else `Err("Falta la API key de OpenAI (Ajustes → Cuentas)")`. `openai_models`: GET `/models` → sorted ids. `openai_chat`: remove `thread_id` from `Cancels` at start; body per §2 (omit `tools` when empty; `text.format` when `format`); `bytes_stream()`, buffer, split on `\n\n`, `data: ` lines → JSON → `parse_event` → `channel.send`; after each chunk, if `Cancels` contains `thread_id` → send `Error("cancelado")`, return Ok. HTTP ≥ 400: body `error.message`; 401 → "API key inválida"; 404 or `model_not_found` → `"El modelo «{model}» no existe en tu cuenta"`; 429 → "Límite de OpenAI alcanzado"; 400 mentioning `previous_response` → `"previous_response_not_found"` (TS resets). `openai_image`: POST `/images/generations` `{model,prompt,size,n:1}` → `data[0].b64_json` (if only `url`, GET + base64). Pure `fn parse_event(v: &Value) -> Option<ChatEvent>` with tests: text delta, function_call done, completed id, error. `Cancels(Mutex<HashSet<String>>)` managed.

- [X] T012 Create typed bridges for OpenAI, fs, exec and checkpoints — src/services/openai.ts

**Details for T012**: Mirror `services/pty.ts` style. `services/openai.ts`:
```ts
export type ChatEvent = { event: "delta"; data: string } | { event: "toolCall"; data: { callId: string; name: string; arguments: string } } | { event: "done"; data: { responseId: string } } | { event: "error"; data: string };
export interface ChatRequest { threadId: string; model: string; instructions: string; input: unknown[]; previousResponseId?: string; tools: unknown[]; format?: unknown }
export const openai: { models(): Promise<string[]>; chat(req: ChatRequest, onEvent: (e: ChatEvent) => void): Promise<void>; cancel(threadId: string): Promise<void>; image(model: string, prompt: string, size: string): Promise<string> };
```
`services/workspace.ts`: `export interface Roots { game: string | null; studio: string | null }` and typed wrappers for every `fs_*`, `agent_exec` (`onOut: (chunk: string) => void`), `agent_kill`, `git_checkpoint`, `git_checkpoint_changes`, `git_checkpoint_restore`, `git_init`, `git_clone` (args camelCase ↔ Rust snake_case per Tauri default).

- [X] T013 Add root-confined workspace file commands — src-tauri/src/commands/fs.rs

**Details for T013**: `resolve(roots, path)`: strip `@studio/` (or exactly `@studio`) → base = studio (Err "No hay repositorio de estudio configurado" if None), else base = game (Err "No hay proyecto abierto"); normalize `\` → `/`; reject empty-after-trim only for write ops, absolute paths, any `ParentDir`/`Prefix`/`RootDir` component; join; for existing target `canonicalize` and require `starts_with(canonicalize(base))`; for new target canonicalize nearest existing ancestor and check it (symlink escape). Refuse any path whose components include `.git` for write/delete ("No se puede modificar .git"). `version(bytes) -> String` = `format!("{:016x}", DefaultHasher)`. Writes: create parents, write `<file>.lemon-tmp` then rename; `expect_version` semantics per §2. `fs_delete`: file or empty dir; never the base itself. `fs_tree`/`fs_search`: `fs::read_dir` recursion skipping `.git .godot .import node_modules`, binary files skipped in search (NUL byte in first 8 KB). Tests (temp dirs): `..`/absolute/`a/../b` rejected; `@studio/x` maps to studio; studio None → error; version mismatch rejected; `Some("")` on existing file rejected; edit unique / 0 / 2 occurrences; delete of root rejected; `.git/config` write rejected.

- [X] T014 Add agent command runner with timeout and kill — src-tauri/src/commands/exec.rs

**Details for T014**: `agent_exec`: `cwd` resolved with `fs::resolve` (default "" = game root) and must be a dir. Build command per §2 (macOS: `process::command("/bin/zsh").args(["-lc", &command])` + `std::os::unix::process::CommandExt::process_group(0)`; Windows: `process::command("powershell").args(["-NoProfile","-NonInteractive","-Command", &command])`), env per §2, `stdin(Stdio::null())`, piped stdout/stderr. Insert pid in `Runs[run_id]`. In `spawn_blocking`: two reader threads push chunks (lossy UTF-8) into `on_out` and an `Arc<Mutex<String>>` ring keeping the last 30 000 chars; main loop `try_wait` every 100 ms until exit or `timeout_secs.clamp(5,600)` elapsed → kill tree (`kill_tree(pid)`: unix `process::command("kill").args(["-KILL", &format!("-{pid}")])`; Windows `taskkill /T /F /PID pid`). `killed = true` if `agent_kill` removed the entry before exit. Always remove from `Runs`. `ExecResult` per §2. On app Exit kill all `Runs`. Tests (`#[cfg(unix)]`): `echo hola` → code 0 + output; `sleep 5` with timeout 1 → `timed_out`; cwd outside roots rejected (pure resolve test).

- [X] T015 Add git init, clone and turn checkpoints — src-tauri/src/git/checkpoint.rs

**Details for T015**: `snapshot(repo) -> Result<String,String>`: `idx = git rev-parse --git-path index` (absolute against repo); temp file `std::env::temp_dir()/lemon-idx-<pid>-<nanos>`; copy real index if it exists (fast stat cache); run with env `GIT_INDEX_FILE=tmp`: `git add -A`, then `git write-tree` → sha; delete temp file. Working tree and real index untouched; `.gitignore`d paths (e.g. `.godot/`) excluded. `changes(repo, before, after)`: `git diff --name-status --no-renames <before> <after>` → `Vec<Change>`. `restore(repo, before, changes)`: `A` → `fs::remove_file` (ignore NotFound); `M`/`D` → `git restore --source=<before> --worktree -- <path>` (batch paths, ≤ 100 per call). `// ponytail: trees are unreferenced objects; git keeps them ≥ 2 weeks (gc.pruneExpire) | upgrade: write refs/lemon/* if users need older undo`. In `git/mod.rs`: `init(path)` = `git init -b main -- <path>`; `clone(url, dest)` = reject urls not starting `https://`, `ssh://`, `git@`, `file://`; `GIT_TERMINAL_PROMPT=0`; `git clone -- <url> <dest>`. Commands in `commands/git.rs` per §2. Tests (temp repo, requires git): modify tracked file + add new file + delete file between snapshots → `changes` = M/A/D → `restore` brings back original content, removes the new file, recreates the deleted one; snapshot does not change `git status`.

- [X] T016 Define agent tools, executor and file claims — src/features/chat/tools.ts

**Details for T016**: `export const TOOL_DEFS: unknown[]` per §2 table (strict JSON schemas). `claims.ts` (same folder, pure): `claim(path: string, threadId: string, isBusy: (t: string) => boolean): string | null` (returns owner threadId if another busy thread holds it; stale owners are replaced), `releaseAll(threadId)`. Claim key = normalized path (`@studio/` kept, lowercase on Windows). `export interface ToolCtx { threadId: string; turnId: string; roots: Roots; versions: Map<string, string>; timeoutSec: number; godot: string | null; spritesModel: string; onOutput(chunk: string): void; setRunId(id: string | null): void }`. `export async function runTool(ctx, name: ToolName, args: Record<string, unknown>): Promise<{ ok: boolean; output: string; image?: string }>`: implements §2 E rules and table; every Rust error string becomes `{ok:false, output}` (never throws to the loop); outputs truncated to 30 000 chars (read_file 60 000) with "…(recortado)". `git` tool: `status` → porcelain summary; `diff` → `git_diff` all files capped; `commit` → stage all + `git_commit(message ?? "Cambios del agente")`; `pull`/`push` → existing commands (auth failure → output "Necesita credenciales: haz push/pull desde la barra lateral"). `generate_image`: default path `assets/sprites/generated/${slug(prompt).slice(0,40)}-${Date.now()}.png`, `openai.image(ctx.spritesModel, …)` → `fs_write_base64(expectVersion "")` → `image = "data:image/png;base64,"+b64`. Pure helpers exported for tests: `truncate`, `formatHits`, `defaultImagePath`.

- [X] T017 Implement chat store with autonomous loop, stop and undo — src/features/chat/chatStore.ts

**Details for T017**: zustand + persist (`name: "lemon.chats"`, `partialize` drops `busy`, caps each thread to last 200 messages and 50 turns; on rehydrate any `running` turn/tool → `stopped`/`cancelled`). State also `drafts: Record<threadId, {text, images}>`, `runIds: Record<threadId, string | null>` (not persisted). Actions: `newThread(projectId, agentId) → id`, `send(threadId, text, images)` (flow §2 A exactly; input first round = `[{role:"user", content:[{type:"input_text",text}, ...images.map(u => ({type:"input_image", image_url:u}))]}]`; rounds > 40 → error msg "Límite de 40 pasos alcanzado; escribe «continúa» para seguir"), `stop(threadId)` (flow B), `undoTurn(threadId, turnId)` (flow C; uses `ConfirmDialog` via the existing confirm helper), `addToComposer`, `remove`. Instructions: `buildInstructions(agent, roots, slug)` from T040 (until then `agent.prompt + envBlock()`). `envBlock()` in `src/features/chat/env.ts` per §2. On error `previous_response_not_found` → clear `lastResponseId`, note "Conversación reiniciada", retry once with full current user message. Model via `resolveModel`; sprites model via `resolveModel({role:"sprites"}, models)`. Pure exported helpers in `chatParse.ts`: `parseToolArgs(json): Record<string, unknown> | null`, `toolOutputsInput(results: {callId: string; output: string}[]): unknown[]`.

- [X] T018 Build chat UI with activity log, Detener and Deshacer — src/components/chat/ChatView.tsx

**Details for T018**: `ChatView({ id })`: header (agent name, role label, resolved model mono `text-muted`, busy spinner, "Detener" button when busy — also Esc). Message list: user bubble; assistant text `whitespace-pre-wrap` + fenced code via ORBITR `lib/syntax.tsx`; **tool card** `ToolCard.tsx` (same folder): icon per tool (lucide FileText, Search, Pencil, Trash2, Terminal, GitBranch, Image), one-line summary (e.g. "Editar · scenes/player.gd", "Comando · npm test (exit 0, 3.2 s)"), status dot (running pulse / ok / error / cancelled), collapsible output `<pre>` (mono, max-h 240, live streaming for run_command), image preview for generate_image; edit_file shows `old`→`new` via ORBITR `lib/lineDiff.ts`. Turn footer after each finished turn: "N archivos cambiados · Deshacer cambios del agente" (hidden if undone → "Deshecho"). Error msgs `text-danger`. Auto-scroll unless the user scrolled up. Entry animation `initial={{opacity:0,y:6}}` EASE 0.18 s. `Composer.tsx`: textarea (⌘/Ctrl+Enter), paste/drop images → data URLs (≤ 10 MB, ≤ 4), removable chips, agent `Select`; disabled while busy.

- [X] T019 Wire chat tab target, sidebar entry and palette command — src/features/tabs/renderTarget.tsx

**Details for T019**: `types/index.ts` `{type:"chat"; id}`; `renderTarget` → `<ChatView id/>`; `describeTab`: title = first 40 chars of first user msg or "Nuevo chat", icon `MessageSquare`, busy dot. `PaneView` full-height list: add `"chat"`. Palette: "Nuevo chat" (selected project + agent `director`; no project → toast "Abre un proyecto primero"). Sidebar "Chats" group: threads of the selected project (`SidebarItem`, busy dot) + "+ Nuevo chat". Until T048, agents come from the in-memory seed.

- [X] T020 Add chat, tools and claims unit tests — src/features/chat/chatParse.test.ts

**Details for T020**: `chatParse.test.ts`: `parseToolArgs` valid/invalid JSON/non-object; `toolOutputsInput` shape `[{type:"function_call_output", call_id, output}]` in call order. `claims.test.ts`: second busy thread denied and gets owner id; same thread re-claims ok; owner not busy → replaced; `releaseAll` frees. `tools.test.ts`: `truncate` boundary, `defaultImagePath` slug (accents removed, ≤ 40 chars, `.png`).

**Checkpoint Phase 2**:
- [ ] Streaming text token by token; resolved model id in header; unknown model shows "no existe en tu cuenta"
- [ ] Agent creates, edits and deletes a file and runs `git status` with no confirmation; each step appears live as a card with output
- [ ] `read_file ../../etc/passwd` and `run_command` with `cwd: "/"` return Spanish tool errors (visible in the card)
- [ ] `run_command` `sleep 999` → Detener kills it within 1 s; a 5 s timeout setting ends it as "timeout"
- [ ] Deshacer restores modified, removes created and recreates deleted files (game and `@studio/`); `git status` matches pre-turn
- [ ] With two threads asked to edit the same file: the second card shows "Archivo en uso por el agente…" or "cambió desde tu última lectura"
- [ ] Image pasted in composer is understood; `cargo test` + `npm test` green

---

## Phase 3: US2 — Projects + git sidebar + studio repo (P1) 🎯 MVP-2

**Goal**: projects are Godot game repos with simple git; one shared studio repo configured, synced from the sidebar.

**Independent Test**: add a Godot repo folder, see branch + changes, commit/push/pull/switch branch from the sidebar. In Ajustes → Estudio clone the team's studio URL; the Estudio block shows its branch and Pull/Push.

- [X] T021 Validate Godot projects on add — src/features/projects/addProject.ts

**Details for T021**: Locate Orbitr's add-project flow (`src/features/projects/*`, `open({directory:true})`). After picking: `project_is_godot(path)`; false → confirm "Esta carpeta no tiene project.godot. ¿Añadirla igualmente?". Not a git repo (`git_status` errors) → confirm "¿Inicializar git en esta carpeta?" → `git_init(path)` (T015). Keep Orbitr workspaces; seed one workspace "Estudio" on first launch if none.

- [X] T022 Create studio store (path, scaffold, config, game slug) — src/features/studio/studio.ts

**Details for T022**: zustand (not persisted; path comes from `settings.studioPath`). Pure: `gameSlug(projectGodotText, folderName)` — regex `^config/name="(.*)"$`m, slugify (lowercase, strip accents via `normalize("NFD")`, non-alnum → `-`, trim `-`, ≤ 48 chars), fallback folder name, fallback `"juego"`. `isStudio(root)`: `lemon-studio.json` exists. `scaffold(root)`: writes (via `fs_write`, `expectVersion ""`, ignore "already exists") `lemon-studio.json` default `{version:1, discord:{guildId:"", channels:{}}}`, `sections/<id>/.gitkeep` for the 7 ids, `README.md` (Spanish, layout from §1). `readConfig()`/`writeConfig(cfg)` (pretty JSON, 2 spaces; invalid JSON → toast + defaults, never overwrite silently). `currentGame()` → `{ root, slug }` from selected project (`fs_read("project.godot")`), cached per project. `ensureGameDir(slug)`: `games/<slug>/sections/<id>/.gitkeep` on first use (when the user opens a game-scope section or the agent writes there). Tests (written in T041, `src/features/studio/studio.test.ts`): slug from config/name with accents/spaces, fallback to folder, empty → "juego"; `sectionDir`/`sectionKey` builders (live in sections.ts, T040 — tested in T041).

- [X] T023 Add Estudio settings section (choose, clone, create) — src/components/settings/StudioSection.tsx

**Details for T023**: Shows current `studioPath` + status (`isStudio`, branch from `git_status`). Buttons: "Elegir carpeta…" (dialog directory → if not `isStudio` confirm "¿Preparar esta carpeta como repositorio del estudio?" → `scaffold`; if not git → `git_init`), "Clonar desde URL…" (URL input + destination folder dialog → `git_clone(url, dest/<repo-name>)` with progress spinner; auth errors → existing `CredentialsDialog`/`withAuth` flow; after clone, scaffold if missing), "Crear nuevo…" (folder dialog → `git_init` + `scaffold` + initial commit "Estudio inicial"). Saves `settings.studioPath`. Mount in SettingsView.

- [X] T024 Add reusable repo git block and studio block to sidebar — src/components/sidebar/RepoGitBlock.tsx

**Details for T024**: `RepoGitBlock({ repo, title })` (extract from what T025 needs; reuse `GitBadge`, `BranchMenu`, gitStore actions): branch (click → BranchMenu), "N cambios", one-line commit input (Enter = stage all + commit), "Pull"/"Push" with ahead/behind, "Ver Git" (opens `git` tab for that repo). Errors via toasts + `CredentialsDialog`. Note: gitStore in Orbitr may be keyed to the selected project — if it holds a single repo, call the services directly for the studio block (status polling 10 s while visible + on `project-changed` for studio root) rather than refactoring gitStore.

- [X] T025 Restructure sidebar groups — src/components/sidebar/Sidebar.tsx

**Details for T025**: Order: Proyectos (selected project shows `RepoGitBlock`), Estudio (`RepoGitBlock repo=studioPath title="Estudio"`, or "Configurar estudio" link to Ajustes when empty), Chats (T019), Secciones (T043), Discord (T039), Agentes/Tareas (T049/T051). `SidebarSection` collapsible headers persisted in `layoutStore.collapsedSections`.

- [X] T026 Translate retained git and shell UI strings to Spanish — src/components/git/GitView.tsx

**Details for T026**: Sweep visible copy in `src/components/git/*`, `src/features/git/*` toasts, `StatusBar.tsx`, `CommandPalette.tsx`, `ShortcutSheet.tsx`, `ConfirmDialog.tsx` defaults, `components/settings/*`. Do not rename identifiers. Git terms stay English (commit, push, pull, branch, stash, merge) with Spanish verbs ("Hacer commit", "Cambiar de rama").

**Checkpoint Phase 3**:
- [ ] Adding a folder without `project.godot` asks for confirmation; non-git folder offers init
- [ ] Sidebar commit creates a commit; push/pull work with HTTPS credentials; branch switch updates badge
- [ ] Studio: clone from URL, create new (scaffold visible on disk), choose existing; Estudio block commit/pull/push work
- [ ] `studio.test.ts` passes; Sidebar/Git/Settings/Palette copy is Spanish

---

## Phase 4: US3 — Godot web mode + Web panel with live reload (P1) 🎯 MVP-3

**Goal**: right panel runs the game as HTML5 and any local HTML proposal; both reload on save (by user or agent).

**Independent Test**: Godot 4.3+ project with a "Web" preset → panel shows the game; ask the agent to change a `.gd`; the game reloads with the change. Open `propuestas/menu.html` in Web; edit CSS; it reloads. Editing a studio note does not reload the game.

- [X] T027 Implement Godot detection and web export — src-tauri/src/godot/mod.rs

**Details for T027**: `detect(configured)`: configured path | PATH (`which`/`where` `godot`, `godot4`) | mac `/Applications/Godot*.app/Contents/MacOS/Godot`, `~/Applications/...`; run `--version` (require major.minor ≥ 4.3 else Err "Se necesita Godot 4.3 o superior (tienes X)"). `export_web(godot, root, out_dir)`: `project.godot` exists; `export_presets.cfg` contains `name="Web"` else Err "El proyecto no tiene un preset de exportación llamado «Web» (Proyecto → Exportar → Añadir… → Web)"; run `godot --headless --path <root> --export-debug Web <out_dir>/index.html`; stderr mentions export templates → Err "Faltan las plantillas de exportación de Godot <ver> (Editor → Gestionar plantillas de exportación)"; exit ≠ 0 → last 20 stderr lines. `out_dir = app_cache_dir/web/<hash(root)>`. Commands `godot_detect`, `godot_export_web` (spawn_blocking) in `commands/godot.rs`; unhide the Godot "Detectar" row in Settings (T009). Tests: preset detection on sample cfg, version parse ("4.3.stable.official.77dcf97d8" ok, "4.2.2.stable" rejected).

- [X] T028 Serve web content through the lemon custom protocol — src-tauri/src/protocol.rs

**Details for T028**: `handle(ctx, req, responder)` registered with `register_asynchronous_uri_scheme_protocol("lemon", …)`. Routes per §2. `WebRoots(Mutex<Vec<PathBuf>>)` + `web_root_register(root) -> u32` (dedup). Percent-decode; reject `..`; `Content-Type` by extension; COOP/COEP/CORP; 404 otherwise. Tests: pure `route(path) -> Option<(Root, String)>`, `mime(ext)`, traversal → None.

- [X] T029 Add debounced watcher for game and studio roots — src-tauri/src/godot/watch.rs

**Details for T029**: `Watcher(Mutex<Vec<Debouncer<RecommendedWatcher>>>)`. `watch_start(app, roots)`: drop previous; one `new_debouncer(600 ms)` per root (recursive); callback filters with pure `relevant(path) -> bool` (false if any component is `.godot`, `.git`, `.import`, or name ends with `~`, `.tmp`, `.lemon-tmp`); if any remain → `app.emit("project-changed", json!({root, paths}))` (root = the watched root string as given). Tests for `relevant`.

- [X] T030 Create Godot store (mode, export, reload) — src/features/godot/godotStore.ts

**Details for T030**: State §2 `GodotState`; persist `mode`, `webFile` (`lemon.godot`). `open(gameRoot)` → `watch_start([gameRoot, studioPath].filter(Boolean))` + (web ? `exportWeb()` : `runNative()` — before Phase 7 show "Modo nativo próximamente"). `exportWeb()` → exporting → `godot_export_web(settings.godotPath || detected, root)` → `webUrl = base + path` (`base = isWindows ? "http://lemon.localhost/" : "lemon://localhost/"`) → running, `reloadToken++`; coalesce (if exporting set `dirty`, re-run after). One `listen("project-changed")`: `root === gameRoot` → web re-export / native restart and bump `webReloadToken` if a path ends in .html/.css/.js/.png/.jpg/.svg; `root === studioPath` → emit app-level refresh (`studioChanged` counter in this store, consumed by sections/agents/tasks). Re-`open` on project change and on `studioPath` change.

- [X] T031 Build right panel with Juego / Web / Consola tabs — src/components/right/RightPanel.tsx

**Details for T031**: Replaces `TerminalPanel` in AppShell's right slot (keep motion/resize). Tab strip styled like ORBITR `TerminalTabs.tsx`, underline `layoutId`. "Juego" → `GodotPanel`, "Web" → `WebPanel`, "Consola" → `TerminalView` bound to the Godot PTY (empty state "Ejecuta el juego en modo nativo para ver su salida"; web export stderr appended as plain lines). Active tab in `layoutStore.rightTab`.

- [X] T032 Build Godot panel (web iframe, status, mode toggle) — src/components/right/GodotPanel.tsx

**Details for T032**: Toolbar: segmented "Web | Nativo", "Recargar", "Detener", status pill (Exportando… / En marcha / Error). Web body: `<iframe key={reloadToken} src={webUrl} className="h-full w-full bg-black" allow="autoplay; fullscreen; gamepad" />` fade-in on load; error card with message + "Abrir Ajustes". Native body: empty `div ref` measured by ResizeObserver (Phase 7).

- [X] T033 Build Web panel for local HTML proposals — src/components/right/WebPanel.tsx

**Details for T033**: "Abrir HTML…" → dialog filters html/htm, `defaultPath: gameRoot`; must be inside the game root (else toast "Elige un archivo dentro del proyecto"); `idx = web_root_register(root)`; `src = base + \`p/${idx}/${encodeURI(rel)}\``; iframe keyed by `webReloadToken`. Dropdown of `*.html` from `fs_tree(roots, "", 2000)`. Last file per project in `webFile`.

**Checkpoint Phase 4**:
- [ ] Web mode shows the game; an agent edit to a `.gd` re-exports and reloads (note time)
- [ ] Missing preset / templates / binary / Godot < 4.3 each show the Spanish fix
- [ ] Web tab renders HTML with CSS/images and reloads on CSS save
- [ ] Studio file change does NOT reload the game; `lemon://localhost/p/0/../../etc/passwd` → 404 (unit test)

---

## Phase 5: US4 — Discord read-only with attachment previews (P1)

**Goal**: browse the company server's channels, see messages and attachment previews, send them to the agent.

**Independent Test**: bot invited with Message Content intent; open #characters → last 50 messages with thumbnails; click → fullscreen; "Enviar al agente" fills the current chat composer with text + images.

- [X] T034 Implement read-only Discord proxy in Rust — src-tauri/src/commands/discord.rs

**Details for T034**: Pattern from `ORBITR/src-tauri/src/commands/jira.rs` (read it; no Keychain code — use `secrets::secret_get("discord")`). `fn route(path) -> bool` with the §2 allowlist (hand-written: split on `/`, all-digit ids, query keys only `limit` 1..=100 and `before`). `discord_connect(token)`: GET `/users/@me` with it; 200 → `secret_set("discord", token)`, return username; 401 → "Token de bot inválido". `discord_get(path)`: allowlisted GET, `Authorization: Bot …`, `User-Agent: DiscordBot (https://github.com, 0.1)`; 403 → "El bot no tiene permiso para leer este canal"; 429 → wait `retry_after` (≤ 5 s) once, then Err "Discord limita peticiones, reintenta en Ns". `discord_attachment(url)`: `reqwest::Url`, https + host ∈ {cdn.discordapp.com, media.discordapp.net}, 10 MB capped read, `data:<type>;base64,…`. No non-GET code path. Tests: allowed/denied routes (`/channels/1/messages?limit=50&before=2` ok; `/channels/1/messages/2/reactions`, `/guilds/x/channels` denied), host check (`evil.com`, `http://cdn.discordapp.com` denied).

- [X] T035 Create Discord client store and parser — src/features/discord/discord.ts

**Details for T035**: `discordParse.ts` (pure):
```ts
export interface DChannel { id: string; name: string; parentName?: string; position: number }
export interface DAttachment { id: string; url: string; filename: string; contentType?: string; width?: number; height?: number; size: number; isImage: boolean }
export interface DMessage { id: string; author: string; avatarUrl?: string; content: string; at: number; attachments: DAttachment[]; embedsImages: string[] }
export function parseChannels(json: string): DChannel[]; // types 0 and 5; sorted by category position then position
export function parseMessages(json: string): DMessage[]; // newest last; isImage = image/* or png|jpg|jpeg|gif|webp
```
`discord.ts`: zustand (persist `lemon.discord`: `connected`, `botName`) + non-persisted `channels`, `messages`, `loading`. Actions `connect`, `disconnect` (`secret_delete`), `loadChannels(guildId)`, `loadMessages(channelId, before?)`, `poll(channelId)` → stop fn (30 s, paused when `document.hidden`). `guildId` from studio `lemon-studio.json` (`studio.readConfig()`, T022); DiscordView offers a "ID del servidor" input saving it there when empty.

- [X] T036 Add Discord parser unit tests — src/features/discord/discordParse.test.ts

**Details for T036**: inline fixtures: channel list with category + voice channel (excluded); message with image, non-image attachment, empty content with embed image; ordering newest last.

- [X] T037 Adapt media tiles for Discord attachments — src/components/discord/DiscordMedia.tsx

**Details for T037**: From copied JiraMedia (T006): props `{ attachments: DAttachment[] }`; images lazily `discord_attachment(url)` → data URL cache (module `Map`), tile grid, fullscreen viewer + copy as in Jira; non-images: chip (filename, size) opening URL with `opener`. CDN 403 (expired) → `loadMessages` once, then "Adjunto caducado". Export `getDataUrl(url)` for "Enviar al agente".

- [X] T038 Build Discord channel view — src/components/discord/DiscordView.tsx

**Details for T038**: Target `{type:"discord", channelId}` (+ `compact` prop for SectionView). Not connected → connect card (token input → `connect`, README link). Header `# canal`, "Actualizar". List: author, relative time, `whitespace-pre-wrap select-text` content, `DiscordMedia`, "Cargar anteriores". Hover action "Enviar al agente" → `chatStore.addToComposer(activeThreadId ?? newThread(project, "director"), \`[Discord #${channel} · ${author}] ${content}\`, imageDataUrls)` + focus tab + toast "Añadido al chat". Footer "Solo lectura".

- [X] T039 Add Discord sidebar section and tab wiring — src/components/discord/DiscordSidebarSection.tsx

**Details for T039**: `SidebarSection` "Discord": not connected → "Conectar"; connected → channels by category opening `discord` tabs. Wire `types/index.ts`, `renderTarget.tsx`, `describeTab.ts` (`#name`, `Hash`), include in `Sidebar.tsx`.

**Checkpoint Phase 5**:
- [ ] Wrong token → "Token de bot inválido"; correct → bot name, token only in keyring
- [ ] Channels match the server; messages + image previews render; fullscreen works
- [ ] "Enviar al agente" fills composer; the model describes the image
- [ ] Allowlist tests pass; `grep -n "Method::POST\|\.post(" src-tauri/src/commands/discord.rs` empty

---

## Phase 6: US5 — Studio sections as agent context (P2)

**Goal**: global and per-game sections live in the studio repo and feed agents.

**Independent Test**: create a note in Personajes (del juego), commit/push from the Estudio block; a teammate pulls and sees it; an agent with section `personajes` answers using that note. The game repo `git status` shows no change.

- [X] T040 Define sections, paths and context builder — src/features/sections/sections.ts

**Details for T040**: Export `SECTIONS`, `SECTION_LABEL` ("Sprites", "Personajes", "Música", "Historia", "Avances", "Bugs", "General"), `SECTION_ICON` (lucide Image, Users, Music, BookOpen, TrendingUp, Bug, Folder), `sectionDir`, `sectionKey` (§2). Pure `buildContext(files: {scope: SectionScope; section: SectionId; path: string; text: string}[], cap = 24_000): string` → `"## Contexto del equipo\n### <Label> (<Global|Juego>) · <path>\n<text>\n…"`; order: section order, game before global, then path; truncated at cap with "…(recortado)"; empty → "". `buildInstructions(agent, roots, slug)`: for each agent section, both scopes: `fs_list` `.md|.txt` (non-recursive) → `fs_read` → `buildContext` → `agent.prompt + "\n\n" + envBlock() + "\n\n" + ctx` (no studio → skip sections, add note "Sin repositorio de estudio"). Replace the T017 fallback.

- [X] T041 Add sections and studio unit tests — src/features/sections/sections.test.ts

**Details for T041**: `buildContext` ordering (game before global), cap truncation, empty → ""; `sectionDir("game","bugs","mi-juego") === "@studio/games/mi-juego/sections/bugs"`, `sectionKey`. Also create `src/features/studio/studio.test.ts` per T022 (gameSlug cases).

- [X] T042 Build section view (notes, images, linked Discord channel) — src/components/sections/SectionView.tsx

**Details for T042**: Target `{type:"section", scope, id}`; on open with scope game call `ensureGameDir(slug)`. ORBITR `SectionPage`/`primitives` layout. File list from `fs_list(roots, sectionDir(...))`; "Nueva nota" (InlineEdit → `<slug>.md` with `# Título`, `expectVersion ""`); `.md` → mono `<textarea>`, autosave 800 ms via `fs_write` (no version check), "Guardado"; reload content on `studioChanged` only if no unsaved edits; images → thumbnails via `fs_read_base64` + fullscreen (reuse DiscordMedia viewer markup); others → name + size. "Canal de Discord" select saved to `config.discord.channels[sectionKey]`; when set, compact `DiscordView` below. Footer: "Se comparte con commit + push del Estudio" + "Ver Git" (studio).

- [X] T043 Add Secciones sidebar group and section tab target — src/components/sections/SectionsSidebarSection.tsx

**Details for T043**: `SidebarSection` "Secciones" with two sub-lists "Del juego (<nombre>)" and "Globales", 7 items each with icon + file-count badge (`fs_list`, refreshed on `studioChanged`). No studio → single item "Configurar estudio" → Ajustes. Wire `{type:"section", scope, id}` in `types/index.ts`, `renderTarget.tsx`, `describeTab.ts` (title `<Label> · Juego|Global`); include in `Sidebar.tsx`.

**Checkpoint Phase 6**:
- [ ] Notes save under the studio repo (global and `games/<slug>/`); visible in the Estudio block changes; game repo untouched
- [ ] Image dropped into a sprites section (or agent-generated with `@studio/` path) shows as thumbnail
- [ ] Agent with `personajes` answers a question only answerable from a note
- [ ] Section ↔ Discord channel link persists in `lemon-studio.json`; `sections.test.ts` + `studio.test.ts` pass

---

## Phase 7: US6 — Native Godot docked in the right panel (P2, SPIKE)

**Goal**: run the real Godot binary and make its window look embedded. Time-box: if the macOS follow-window is unusable after the spike, web mode stays default on macOS and AC-11 reports the gap.

**Independent Test**: toggle "Nativo": the game sits exactly over the panel; move/resize app and panel → it follows; minimize / switch app → hidden (macOS); agent saves a `.gd` → restart; "Consola" shows output.

- [X] T044 Add LemonBridge GDScript autoload resource — src-tauri/resources/lemon_bridge.gd

**Details for T044**: Godot 4 script (~40 lines) per §2: `extends Node`; `var udp := PacketPeerUDP.new()`; `_ready()`: find `--lemon-port=` in `OS.get_cmdline_user_args()`; none → `queue_free(); return`; `get_window().borderless = true`; `udp.bind(port, "127.0.0.1")`. `_process(_d)`: drain packets → JSON → `position`, `size`, `visible`, `always_on_top = top`; hidden → `Engine.max_fps = 5`, shown → 0. Embedded via `include_str!`.

- [X] T045 Implement native run, bridge install and bounds sync — src-tauri/src/godot/native.rs

**Details for T045**: `GodotNative(Mutex<Option<Native>>)`, `Native { pty_id: u32, pid: Option<u32>, port: u16, #[cfg(windows)] hwnd: Option<isize> }`. `install_bridge(root)`: write `addons/lemon_bridge/lemon_bridge.gd` (overwrite if different); ensure `[autoload]` has `LemonBridge="*res://addons/lemon_bridge/lemon_bridge.gd"` via pure `with_autoload(text) -> Option<String>` (tests: missing section, section without entry, entry present → None; other lines untouched). `run(...)`: stop previous; free port via `UdpSocket::bind("127.0.0.1:0")`; spawn through `PtyManager::spawn` with `["--path", root, "--windowed", "--position", "X,Y", "--resolution", "WxH", "--", "--lemon-port=PORT"]`, 120×40. `set_bounds`: screen rect = `inner_position()` + bounds × `scale_factor`; macOS → UDP JSON (verify HiDPI in spike; divide by scale if needed); Windows → `embed_windows::place` (T046). Commands in `commands/godot.rs`; `RunEvent::Exit` → stop.

- [X] T046 Implement Windows SetParent embedding — src-tauri/src/godot/embed_windows.rs

**Details for T046**: `#[cfg(windows)]`: `find_window(pid)` via `EnumWindows` + `GetWindowThreadProcessId` + `IsWindowVisible` (retry 100 ms ≤ 10 s, `spawn_blocking`); `attach(child, parent)`: strip `WS_POPUP|WS_CAPTION|WS_THICKFRAME|WS_MINIMIZEBOX|WS_MAXIMIZEBOX|WS_SYSMENU`, add `WS_CHILD|WS_VISIBLE`, `SetParent(child, main_window.hwnd())`; `place` → `SetWindowPos(child, HWND_TOP, x, y, w, h, SWP_NOACTIVATE|SWP_SHOWWINDOW)` (client-relative physical px); hidden → `ShowWindow(SW_HIDE)`; re-find if `!IsWindow`.

- [X] T047 Wire native mode in Godot store and panel bounds — src/features/godot/godotStore.ts

**Details for T047**: `runNative()`: first time per project confirm "Se añadirá addons/lemon_bridge al proyecto (necesario para acoplar la ventana). ¿Continuar?" → `godot_install_bridge` → `godot_run_native` with initial bounds; PTY events → Consola (like ORBITR `features/sessions/ptySession.ts`). In `GodotPanel` native body: `ResizeObserver` + `getCurrentWindow().onMoved/onResized/onScaleChanged/onFocusChanged` + `visibilitychange` → rAF-throttled `godot_set_bounds({x,y,width,height,visible,top})`, `visible = !document.hidden && rightTab==="Juego" && panelOpen && mode==="native"`, `top = appWindowFocused`. Game-root change → `godot_stop` + `runNative()`. Switching to web stops native.

**Checkpoint Phase 7**:
- [ ] Windows (manual on a Windows machine; CI only compiles): child window, follows resize, no caption
- [ ] macOS: borderless over the panel, follows move/resize, hides on minimize, below other apps when unfocused
- [ ] `with_autoload` tests pass; `project.godot` diff only adds the autoload line
- [ ] Script save restarts the game; Consola shows output

---

## Phase 8: US7 — Studio agents, parallel threads and task splitting (P3)

**Goal**: team-defined agents in the studio repo; split a goal into subtasks executed by different agents in parallel without clobbering files.

**Independent Test**: create agent "Músico" in Agentes → `agents.json` diff in the Estudio block; "Dividir tarea" with "Prepara el nivel 2: enemigos, sprites y diálogo" → 3 subtasks for 3 agents; "Lanzar todas" opens 3 threads streaming concurrently; if two touch the same file the second gets the claim error card.

- [X] T048 Create studio-backed agents store with seed — src/features/agents/agentsStore.ts

**Details for T048**: Not zustand-persisted; loads `@studio/agents.json` (`fs_read`; missing or no studio → seed per §2 with Spanish prompts; written only on first save). Validate: unique ids, `role ∈ ROLES`, sections ⊆ SECTIONS; drop invalid entries with a toast listing them. Actions `load()`, `save()` (`fs_write` with the version from last load → on mismatch toast "Otro miembro cambió los agentes; recargando" + reload), `upsert`, `remove`. Reload on `studioChanged`. Pure `validateAgents(json): { agents: Agent[]; dropped: string[] }` tested in `agents.test.ts`.

- [X] T049 Build agents editor view — src/components/agents/AgentsView.tsx

**Details for T049**: Target `{type:"agents"}`. List + form: name, role `Select`, model override (placeholder = resolved role model), sections chips, prompt `<textarea>`; "Guardar", "Duplicar", "Eliminar" (ConfirmDialog). Notice "Se guarda en el repositorio del estudio (commit + push para compartir)". Sidebar "Agentes" (`Bot`) + tab wiring.

- [X] T050 Implement task split and studio tasks store — src/features/tasks/tasks.ts

**Details for T050**: `splitGoal(goal): Promise<Task[] | string>`: director agent (id `director` else first `general`), `openai.chat` with `tools: []`, `format` = §2 schema (enum = current agent ids), collect deltas, pure `parseSplit(json, agentIds): Task[] | string` (error string for invalid JSON / unknown agent / empty). Store: `@studio/games/<slug>/tasks.json` load/save (version-checked like T048; `ensureGameDir`); `launch(task)` → `newThread(project, task.agentId)` + `send(threadId, task.prompt, [])` → `en_curso` + `threadId`; user marks `hecha`. `launchAll(ids)` → `Promise.all` (threads independent; file safety via claims §2 E). Reload on `studioChanged`. Tests `tasks.test.ts` for `parseSplit`.

- [X] T051 Build tasks view — src/components/tasks/TasksView.tsx

**Details for T051**: Target `{type:"tasks"}`. "Objetivo" + "Dividir tarea" → editable preview (title/agent/prompt, remove row) → "Guardar y lanzar todas" / "Guardar". Columns Pendiente / En curso / Hecha (grouped lists), item opens its thread, status menu. Stagger 30 ms. Sidebar "Tareas" (`ListChecks`) + tab wiring; running task chats show busy dot (`StatusDot`).

**Checkpoint Phase 8**:
- [ ] Agents round-trip through `@studio/agents.json`; concurrent edit by a teammate (pull) is detected, not overwritten
- [ ] Split returns only existing agent ids; invalid output → Spanish error
- [ ] 3 threads stream simultaneously without mixing messages; same-file conflict produces an explicit tool error
- [ ] `agents.test.ts` and `tasks.test.ts` pass

---

## Phase 9: Polish & Cross-Cutting

- [X] T052 Audit Spanish copy, motion, reduced-motion and a11y across new views — src/components/chat/ChatView.tsx

**Details for T052**: grep new components for English UI strings; every new `motion.*` uses EASE/spring constants under global `MotionConfig reducedMotion="user"`; keyboard: ⌘/Ctrl+Enter send, Esc stops agent / closes fullscreen; focus-visible rings; images `alt` (filename); icon-only buttons have `aria-label`; tool cards expose status text (not color only).

- [X] T053 Run full verification and update README with measured results — README.md

**Details for T053**: `npm run typecheck && npm test && cargo test --manifest-path src-tauri/Cargo.toml && npm run tauri build`; push to the new remote only when the user asks (for the Windows CI build); README "Estado por plataforma": web reload time, native status per OS, known limits (no true GDScript hot reload; Discord polling; agent commands not sandboxed beyond cwd; undo relies on git objects kept ~2 weeks).

## Testing

| Level | What | Where | Why |
|---|---|---|---|
| Rust unit | secret name allowlist | `commands/secrets.rs` | only "openai"/"discord" reach the keyring |
| Rust unit | SSE `parse_event` (delta, function_call, completed, error) | `commands/openai.rs` | stream contract with the tool loop |
| Rust unit | `resolve` containment (`..`, absolute, `@studio/`, symlink-free nested ok, `.git` write refused), `expect_version` semantics, `fs_edit` occurrence rules, delete-root refused | `commands/fs.rs` | autonomous agent trust boundary (AC-4) |
| Rust unit (unix) | `agent_exec` echo/exit code, timeout kill, cwd outside roots refused | `commands/exec.rs` | AC-4 timeout/kill/cwd |
| Rust integration (temp git repo) | snapshot leaves `git status` unchanged; M/A/D detected; restore returns exact prior state | `git/checkpoint.rs` | AC-4 undo |
| Rust unit | Discord route allowlist + attachment host check | `commands/discord.rs` | read-only + SSRF guard (AC-9) |
| Rust unit | protocol `route`/`mime`, traversal → None | `protocol.rs` | local file server guard (AC-8) |
| Rust unit | watcher `relevant()`; preset detection; Godot version ≥ 4.3 parse; `with_autoload` | `godot/*.rs` | AC-7, AC-11 |
| TS unit (`node --test`) | `resolveModel` | `features/agents/roles.test.ts` | AC-3 |
| TS unit | `parseToolArgs`, `toolOutputsInput` | `features/chat/chatParse.test.ts` | AC-4 loop |
| TS unit | claim/deny/replace/release | `features/chat/claims.test.ts` | AC-12 no silent clobber |
| TS unit | `truncate`, `defaultImagePath` | `features/chat/tools.test.ts` | AC-4/AC-5 |
| TS unit | `gameSlug` | `features/studio/studio.test.ts` | AC-10 shared slug |
| TS unit | `buildContext`, `sectionDir`, `sectionKey` | `features/sections/sections.test.ts` | AC-10 |
| TS unit | `parseChannels`, `parseMessages` | `features/discord/discordParse.test.ts` | AC-9 |
| TS unit | `validateAgents` | `features/agents/agents.test.ts` | AC-12 |
| TS unit | `parseSplit` | `features/tasks/tasks.test.ts` | AC-12 |
| Manual (checkpoints) | OpenAI live tool loop, Stop, Undo, Discord live, Godot web/native, keyring, studio clone, Windows embed | phase checkpoints | external systems; no mock servers (ponytail) |

**AC → test map** (tests carry `lemon-motor-app-AC-N` tag comments; ACs below marked "manual/CI verification" have no unit test): AC-1 CI (T010) + T053; AC-2 secrets test + Phase 1 checkpoint; AC-3 roles.test; AC-4 fs.rs + exec.rs + checkpoint.rs + chatParse/tools tests + Phase 2 checkpoint; AC-5 tools.test (`defaultImagePath`) + Phase 2/6 checkpoints; AC-6 Phase 3 checkpoint (Orbitr git code); AC-7 watcher/preset/version tests + Phase 4 checkpoint; AC-8 protocol tests + Phase 4 checkpoint; AC-9 discord tests + Phase 5 checkpoint; AC-10 studio.test + sections.test + Phase 3/6 checkpoints; AC-11 `with_autoload` + Phase 7 checkpoint; AC-12 claims.test + agents.test + tasks.test + Phase 8 checkpoint; AC-13 T052 audit.

## Dependencies & Execution Order

### Phase Dependencies

- Phase 1 blocks everything. The user must install Rust before T005's `cargo check` gate (T001–T004 and T006 typecheck do not need Rust).
- Phase 2 needs T007 (key), T008 (models). T015 (git init/clone) is in Phase 2 because undo needs it; Phase 3 reuses it.
- Phase 3 needs Phase 2 (shared wiring files + `services/workspace.ts`). Phase 4 needs Phase 3 (`studioPath` for the watcher). Phase 5 needs T017 (`addToComposer`) and T022 (studio config). Phase 6 needs T022 + T035. Phase 7 needs Phase 4. Phase 8 needs Phases 2 and 6.

### Within Each Phase

- Rust command → TS service bridge → store → component → wiring (tabs/sidebar).
- Shared wiring files (`src-tauri/src/lib.rs`, `src-tauri/src/commands/mod.rs`, `src/types/index.ts`, `src/features/tabs/renderTarget.tsx`, `src/features/tabs/describeTab.ts`, `src/components/sidebar/Sidebar.tsx`) are edited by the batch that introduces the feature → those batches are sequential.

### Batch Assignments for Sub-Agents

| Batch | Tasks | File | Parallel | Depends on |
|-------|-------|------|----------|------------|
| A | T001-T002 | README.md, scripts/check-toolchain.mjs | Yes | — |
| B | T003-T006 | repo root, src-tauri/*, src/* (fork + prune) | No | — (A may run alongside) |
| C | T007 | src-tauri/src/commands/secrets.rs (+lib.rs) | No | B |
| D | T008-T009 | src/stores/settingsStore.ts, src/features/agents/roles.ts, src/components/settings/* | No | C |
| E | T010 | .github/workflows/build.yml | Yes | B |
| F | T011, T013-T015 | src-tauri/src/commands/{openai,fs,exec,git}.rs, src-tauri/src/git/{mod,checkpoint}.rs (+lib.rs, mod.rs) | No | C |
| G | T012, T016-T020 | src/services/{openai,workspace}.ts, src/features/chat/*, src/components/chat/*, tabs wiring, Sidebar.tsx | No | D, F |
| H | T021-T026 | src/features/projects/*, src/features/studio/*, src/components/settings/StudioSection.tsx, src/components/sidebar/*, src/components/git/* | No | G |
| I | T027-T029 | src-tauri/src/godot/{mod,watch}.rs, protocol.rs, commands/godot.rs (+lib.rs) | Yes | F |
| J | T030-T033 | src/features/godot/godotStore.ts, src/components/right/* | No | H, I |
| K | T034 | src-tauri/src/commands/discord.rs (+lib.rs) | No | I |
| L | T035-T039 | src/features/discord/*, src/components/discord/* (+wiring) | No | J, K |
| M | T040-T043 | src/features/sections/*, src/components/sections/* (+wiring) | No | L |
| N | T044-T046 | src-tauri/resources/lemon_bridge.gd, src-tauri/src/godot/{native,embed_windows}.rs (+lib.rs) | No | K |
| O | T047 | src/features/godot/godotStore.ts, src/components/right/GodotPanel.tsx | No | J, M, N |
| P | T048-T051 | src/features/agents/agentsStore.ts, src/components/agents/*, src/features/tasks/*, src/components/tasks/* (+wiring) | No | M, O |
| Q | T052-T053 | cross-cutting, README.md | No | P |

(Truly parallel: A∥B; E∥(C…); I∥(G, H) — I is Rust-only and G/H edit only TS files. Everything else is a chain because of shared wiring files.)

---

## Implementation Strategy

### MVP First

1. Batches A–E → shell forked, renamed, building, secrets stored. **STOP**: user installs Rust (`npm run doctor`), validates the shell.
2. Batches F–G → autonomous agent with tools, Stop and Undo (MVP-1). **STOP and VALIDATE** with a real key/model on a throwaway git repo.
3. Batch H → projects/git + studio repo. Batches I–J → Godot web + Web panel (MVP-3: "the agent edits, the game reloads").

### Incremental Delivery

4. K–L Discord → 5. M studio sections → 6. N–O native spike (time-boxed) → 7. P agents/tasks multi-agent → 8. Q polish. Each checkpoint is demoable on its own.

## 4. Clarifications

### Session 2026-12-17 — decisions in request.md (before plan)

- **[Architecture]**: Q: Shell? → A: Tauri 2, Windows + macOS, fork of /Users/everit/Desktop/dev/orbitr-workspace copied into the project as a new repo (never modify Orbitr).
- **[Integration]**: Q: Godot native embedding? → A: Windows SetParent; macOS borderless window glued to the right panel; plus HTML5 web mode in both; toggle.
- **[Integration]**: Q: Discord scope? → A: read-only with bot token.
- **[Contract specification]**: Q: Model ids? → A: free-text editable ids validated against /v1/models, default "Astra" everywhere.
- **[Hidden constraints]**: Q: Secrets? → A: keyring crate (Keychain / Windows Credential Manager).

### Session 2026-12-17 — Deep Interview (asked by the orchestrator, answers by the user)

- **[Behavioral contracts]**: Q: ¿Puede el agente escribir archivos del juego? → A: **CHANGED from default** — fully autonomous like Claude Code CLI: writes/edits/creates/deletes files and runs shell commands (godot, git, npm…) with no "Aplicar" click, loops on tool calls. Guardrails kept: paths/cwd confined to game + studio roots, command timeout + kill (Detener), live activity log, undo via git, no silent clobbering between parallel threads. → Implemented in §2 A–E, T013–T018.
- **[Data lifecycle]**: Q: ¿Dónde viven secciones/agentes/tareas? → A: **CHANGED from default** — a SEPARATE studio git repo shared by all games (not `.lemon/` in each game); configured in Ajustes (choose / clone / create), push/pull from the app; sections global + per game. → §1 layout, T022–T025, T040–T043, T048–T051.
- **[Data lifecycle]**: Q: Sprite output location? → A: delegated to plan: default game `assets/sprites/generated/` (usable by Godot immediately), studio only when the agent uses an `@studio/` path (decision 4 in §1).
- **[Data lifecycle]**: Q: ¿Historial de chats en git? → A: no, local per user (accepted default).
- **[Integration]**: Q: Versión de Godot? → A: 4.3+ (confirmed; enforced in `godot_detect`).
- **[Tradeoff]**: Q: "Hot reload" → A: re-export (web) / restart (native) on save (accepted default).
- **[Integration]**: Q: `addons/lemon_bridge` + autoload in the game? → A: yes, with first-time confirmation (accepted default).
- **[Integration]**: Q: Discord servers / refresh? → A: one server (guildId now in studio `lemon-studio.json`), 30 s polling (accepted default).
- **[Privacy]**: Q: OpenAI `store:true` + `previous_response_id`? → A: accepted.
- **[AC]**: Q: 13 ACs? → A: accepted; AC-4, AC-5, AC-7, AC-10, AC-12 rewritten for the two changes and marked user-confirmed.

### Decisions the plan made to satisfy the changes (minimal approach, no further user input needed)

- Undo = per-turn git tree snapshots with a temporary index (working tree and the user's staging untouched), restore only paths that changed in the turn; confirm dialog lists them and warns when other agents are busy.
- Multi-agent safety = per-file claims while a turn runs + content-version check on write/edit/delete (must have read the file; refuse if changed since). `run_command` is not claimed (unknowable footprint) — covered by undo.
- Commands are not sandboxed beyond `cwd` (same model as Claude Code); documented in README and Settings notice.
- Game identity in the studio = slug of `config/name` from `project.godot` (same for every teammate regardless of folder name).

## 5. Risks & Considerations

| Risk | Impact | Mitigation |
|---|---|---|
| Autonomous `run_command` can touch files outside the roots (e.g. `rm -rf ~/x`, `cd /`) — only `cwd` is confined | Data loss outside the project | README + Settings notice; Detener; timeout; env `GIT_TERMINAL_PROMPT=0`; instructions tell the agent to stay inside the project; `// ponytail` note: an optional "pedir confirmación para comandos" mode can be added later if the team wants it |
| Undo covers only git-visible files (ignored files like `.godot/`, files in non-git dirs, remote effects like `git push`) | Partial undo | Card lists exactly what will be restored; non-git project shows "Sin git: no se podrá deshacer"; push is visible in the log |
| Snapshot trees are unreferenced git objects (pruned after ~2 weeks or by `git gc --prune=now`) | Old turns not undoable | Documented; upgrade path: write `refs/lemon/*` |
| `git add -A` with a temp index on big repos (large assets) is slow per turn | Turn start latency | Copy real index first (stat cache makes it incremental); measure in Phase 2 checkpoint; Godot `.godot/` is gitignored |
| Parallel threads: claims don't cover `run_command` side effects (e.g. two agents running a formatter) | Interleaved edits | Version check on the next write/edit catches stale content; undo per turn; documented |
| Agent loop cost / runaway (40 rounds, many tokens) | OpenAI spend | Round cap 40, Detener, model shown in header; per-role cheaper models configurable |
| Writes by the agent trigger many Godot re-exports | CPU / flicker | 600 ms debounce + coalesced export |
| Studio repo merge conflicts in `agents.json`/`tasks.json`/notes when teammates push concurrently | Pull fails | Orbitr conflict UI (`MergeBanner`) in the Estudio "Ver Git"; JSON is pretty-printed (line-based merges); version check on save |
| Studio not configured | Sections/agents/tasks unavailable | Seed agents in memory; sidebar "Configurar estudio"; agent tools return "No hay repositorio de estudio configurado" for `@studio/` |
| Rust and Godot not installed locally | Nothing builds/runs | T001/T002 first; `npm run doctor` gate |
| macOS follow-window docking fragile (Spaces, fullscreen, Stage Manager, HiDPI) | AC-11 partially on macOS | Time-boxed spike; `top` flag; web default on macOS if unusable |
| Windows SetParent quirks (focus, DPI, window recreation) | Embed glitches | HWND_TOP + SWP_NOACTIVATE; re-find HWND; manual Windows test (CI only compiles) |
| Windows shell differences (PowerShell vs zsh) for agent commands | Agent issues wrong syntax | `envBlock()` states OS + shell; process tree kill via `taskkill /T` |
| Godot web export needs templates + "Web" preset; export takes seconds | Slow/blocked reload | Spanish fix messages; coalescing |
| "Astra" is not a standard OpenAI id | 404 until the user sets real ids | Spanish error naming the model; "Validar" |
| Responses API event names / image params evolve | Stream parsing breaks | `parse_event` isolated + tested; verify docs at implement time |
| Discord Message Content intent off; attachment URLs expire | Empty messages / broken previews | README steps; re-fetch on CDN 403 |
| Custom protocol on Windows (`http://lemon.localhost`); COEP may block cross-origin assets | Missing assets in Web panel | Same-origin serving; CORP on all responses |
| Pruning ~90 Orbitr files | Long T006 | Delete folders first, follow `tsc -b` errors |
| Orbitr repo accidentally modified | Violates constraint | `git status --porcelain` before/after (T003) |
| `keyring` on unsigned macOS dev builds may prompt each rebuild | Dev annoyance | Accept in dev |

---

## Notes

- Parallelism is defined ONLY in the Batch Assignment Table — never inline in task lines
- Each user story should be independently completable and testable
- Stop at any checkpoint to validate the story independently
- Avoid: vague tasks, same-file conflicts, cross-story dependencies that break independence

**Manual/CI verification (no unit-test tag)**:
- AC-1: manual/CI verification — CI green on `windows-latest` + `macos-latest`; locally `npm run typecheck && npm test && cargo test && npm run tauri build`; `git -C /Users/everit/Desktop/dev/orbitr-workspace status --porcelain` identical before/after.
- AC-5: partially unit-tested (`defaultImagePath`); manual — ask the agent for a sprite and confirm the PNG lands under `assets/sprites/generated/` and previews in the app.
- AC-6: manual/CI verification — add a folder with `project.godot`, confirm branch + changed count, commit, push, pull, branch switch against a real HTTPS remote.
- AC-13: manual/CI verification — audit all new UI strings are Spanish, use Orbitr tokens/fonts/radii/springs, and toggle OS reduced-motion to confirm animations are suppressed.

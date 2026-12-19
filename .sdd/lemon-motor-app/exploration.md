# Exploration: Team Lemon Motor (Tauri desktop app based on Orbitr)

**Feature ID**: lemon-motor-app
**Status**: 🔄 Discovery Phase
**Created**: 2026-12-17
**Goal**: Explore Orbitr (Tauri 2 + React) as scaffold for a Godot-oriented game-engine workspace powered by OpenAI, with embedded Godot view, Discord integration, and git-backed team sections.

---

## Objective

Build "Team Lemon Motor", a desktop game-engine workspace for a game studio that works in Godot, powered by OpenAI. Scaffold it from Orbitr (same stack, design system, motion, and Tauri shell). Targets: Windows AND macOS, via Tauri (decision confirmed by coordinator after this exploration started).

Required capabilities (from request.md):
- Left sidebar: projects + git (commit, push, pull, branches; simple UX).
- Center: prompts/agent chat, OpenAI (ChatGPT) only for now. Per-task model routing (default model "Astra" everywhere; sprite design e.g. "Astra 6.3"). Configurable/splittable agents, multi-agent task division.
- Right: Godot project running LIVE with hot reload, shown INSIDE the app window. Also a fast HTML5/web mode. Toggle between both.
- Web panel: open local HTML+CSS files to preview proposals.
- Workspace sections: sprites, characters, music, story, progress, bugs, general. All git-backed so the team shares them, and usable as agent context.
- Settings: OpenAI API key stored securely (never in git).
- Discord: bot token (free), read company channels (e.g. #characters, bugs), show attachments with previews, let the agent see images (vision).
- UI copy in Spanish. Minimal code, no speculative abstractions, prefer native/platform features and deps already in use.

---

## User Requirements

### Task:

Create the new Team Lemon Motor app at /Users/everit/Desktop/dev/team-lemon-motor by adapting Orbitr (/Users/everit/Desktop/dev/orbitr-workspace). Keep Orbitr's look, motion, layout system and Tauri plumbing. Replace its agent-CLI/Jira/Jenkins/Bitbucket focus with OpenAI, Godot, Discord, and git-backed team sections. Exploration only: no code changes yet.

### Architecture:

Orbitr is a Tauri 2 app: a Rust backend (src-tauri) exposes `#[tauri::command]` functions over IPC; a React 19 + TypeScript frontend (src) uses zustand stores persisted through Rust file I/O, framer-motion for motion, Tailwind v4 tokens, and xterm.js for terminals.

- Shell: Tauri 2 (`tauri`, `tauri-build`, `@tauri-apps/cli`), window `titleBarStyle: Overlay` on macOS, `decorations: false` plus custom caption buttons on Windows (tauri.windows.conf.json).
- Frontend: React 19.3, Vite 8, TypeScript 7 (tsc -b), Tailwind CSS 4 via `@tailwindcss/vite`, zustand 5, framer-motion 14, lucide-react, @xterm/* 6 (xterm, fit, search, serialize, webgl, web-links), @fontsource Inter + JetBrains Mono.
- Package manager: npm (package-lock.json present). pnpm also installed globally, but the project uses npm. Scripts: `dev` (vite), `build` (tsc -b && vite build), `typecheck`, `test` (node --test 'src/**/*.test.ts'), `tauri`, `set-release-repo`, `release:version`.
- Rust crate `orbitr` (lib `orbitr_lib`): tauri 2 (feature macos-private-api), tauri-plugin-dialog/opener/notification/updater/process, serde, portable-pty 0.9 (PTY engine), cpal 0.18 + whisper-rs 0.16 (local voice), reqwest 0.13 (rustls), base64, thiserror. macOS-only: security-framework 3 (Keychain), whisper-rs metal. Windows-only: winreg 0.55.
- Main/renderer split: Rust commands in `src-tauri/src/commands/*.rs` delegate to modules (`git/`, `terminal/`, `agents/`, `voice/`, `persistence/`, `fonts/`); frontend wrappers live in `src/services/*.ts` (`invoke` calls) and `src/features/*` (business logic). Blocking work runs via `tauri::async_runtime::spawn_blocking`.
- Persistence: `commands/state.rs` (state_load/state_save/state_remove) writes JSON files to `app_data_dir/state/<key>.json` via `persistence/mod.rs` (atomic temp+rename, strict key alphabet). Frontend `services/persistence.ts` + `stores/persist.ts` (`createJSONStorage`, `skipHydration: true`) hydrate zustand stores explicitly before first render.
- Secure storage: NONE cross-platform. Jira/Jenkins/Bitbucket tokens use macOS Keychain via `security-framework` (service names "orbitr-jira", etc.). On non-macOS, `keychain` mod returns `Err("... needs the macOS Keychain")`, so these integrations do not work on Windows. Git HTTPS credentials go through git's credential helper (git credential approve; GCM).
- Git: no libgit2. Wraps the system `git` CLI through `src-tauri/src/process.rs::command()` (sets CREATE_NO_WINDOW on Windows and refreshes PATH from the registry). Args passed without a shell; user paths always after `--`; GIT_TERMINAL_PROMPT=0.
- Terminals and agents: Orbitr does NOT call any LLM API. It spawns agent CLIs (Claude Code, Codex, Gemini CLI, OpenCode, Copilot CLI, ...) in PTYs (`terminal/manager.rs`, `commands/terminal.rs` pty_spawn/write/resize/kill, streamed via Tauri Channel) and reads their on-disk transcripts (`agents/timeline.rs`, `agents/chats.rs`, `agents/usage.rs`, `agents/changes.rs`). Declarative agent registry: `src/features/agents/registry.ts` (AgentDefinition: executable, resumeArgs, install per OS, icon).
- UI layout: `components/layout/AppShell.tsx` = left Sidebar (animated width, drag resize), center `CenterWorkspace` (recursive split-pane tree of tabbed panes, `stores/paneTree.ts`, `stores/tabStore.ts`), right TerminalPanel (animated width). Bottom StatusBar. Overlays: CommandPalette, QuickOpen, ShortcutSheet, Toaster, ConfirmDialog, WelcomeTour, FloatingTerminal.
- Integrations that are structurally close to what we need: Jira (read-only REST, attachments as data URLs, image preview tiles with copy and fullscreen, `components/jira/JiraMedia.tsx`) is the closest analogue for Discord attachments and previews. Jenkins/Bitbucket show the "connect with token in Keychain + allowlisted routes" pattern.
- State stores: `stores/layoutStore.ts` (sidebar/terminal widths, collapsed sections), `stores/workspaceStore.ts` (workspaces with hue, projects keyed by id with path), `stores/settingsStore.ts` (typed Settings + DEFAULT_SETTINGS, persisted as `orbitr.settings`), `stores/sessionStore.ts`, `stores/historyStore.ts`, `stores/focusStore.ts`, `stores/toastStore.ts`, `features/git/gitStore.ts`, `features/theme/*`.

### Selected Context:
- /Users/everit/Desktop/dev/orbitr-workspace/package.json: npm scripts and exact dependency versions (Tauri 2, React 19, Vite 8, Tailwind 4, framer-motion 14, zustand 5, xterm 6).
- /Users/everit/Desktop/dev/orbitr-workspace/src-tauri/Cargo.toml: Rust deps; the crate name is orbitr, lib orbitr_lib; cfg-target split for macOS and Windows.
- /Users/everit/Desktop/dev/orbitr-workspace/src-tauri/tauri.conf.json: identifier dev.orbitr.workspace, Overlay titlebar on macOS, CSP null, updater endpoint on GitHub, macOS signingIdentity "-", createUpdaterArtifacts.
- /Users/everit/Desktop/dev/orbitr-workspace/src-tauri/tauri.windows.conf.json: Windows-only window config (decorations false, shadow).
- /Users/everit/Desktop/dev/orbitr-workspace/src-tauri/capabilities/default.json: Tauri ACL permissions for the main window (core window ops, dialog, opener limited to https/http, notification, updater, process restart).
- /Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/lib.rs: Builder setup, plugin list, full generate_handler! list, RunEvent::Exit kills PTYs and voice. Template for the new command registry.
- /Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/process.rs: Windows-safe Command wrapper (CREATE_NO_WINDOW, registry PATH refresh). Copy as-is for git and godot spawns.
- /Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/persistence/mod.rs: atomic JSON file state store. Copy as-is.
- /Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/commands/state.rs: state_load/state_save/state_remove over app_data_dir. Copy.
- /Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/commands/jira.rs: Atlassian REST proxy with strict allowlist, Keychain token (macOS only), attachment fetch capped at 10 MB, data-URL and file save. Pattern for Discord proxy and attachment handling; the keychain mod is the Windows gap.
- /Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/commands/git.rs and src-tauri/src/git/{mod,parse,branches,extra,remote}.rs: git CLI wrapper (status, log, diff, stage, commit, push/pull, branches, worktrees, stash, flow, remotes, credentials). Core of the "projects + git" sidebar.
- /Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/terminal/manager.rs, mod.rs, shells.rs, utf8.rs: portable-pty engine. Relevant for running the Godot process or a headless godot command with streamed output.
- /Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/voice/*: local Whisper voice input (not needed for v1; reference only).
- /Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/agents/mod.rs, chats.rs, timeline.rs, usage.rs, changes.rs: reading Claude Code transcripts (agent history, usage, file changes). Reference for chat history and "changes" views; OpenAI chat will need new storage.
- /Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/commands/fonts.rs and src-tauri/src/fonts/mod.rs: system font enumeration (optional).
- /Users/everit/Desktop/dev/orbitr-workspace/src/styles/index.css: Tailwind v4 @theme tokens (colors, fonts, radii, shadow-pop), body/terminal styling, reduced-motion media query, term-heading utility, code colours. Copy as the design foundation.
- /Users/everit/Desktop/dev/orbitr-workspace/src/features/theme/themes.ts: 224-line theme catalogue (midnight, graphite, ocean, paper, ...), each with UI colours and xterm palette. Copy.
- /Users/everit/Desktop/dev/orbitr-workspace/src/features/theme/applyTheme.ts: writes theme tokens onto :root, dark/light class, window background, system dark/light follow. Copy.
- /Users/everit/Desktop/dev/orbitr-workspace/src/components/layout/AppShell.tsx: three-column shell (animated sidebar/terminal widths with spring slide, drag handles, focus mode, overlay stack). Basis for the new layout (left sidebar, center chat, right Godot panel). Also WindowControls.tsx, StatusBar.tsx, ResizeHandle.tsx under the same folder.
- /Users/everit/Desktop/dev/orbitr-workspace/src/components/sidebar/Sidebar.tsx and siblings (SidebarSection.tsx, SidebarItem.tsx, FolderedList.tsx, WorkspaceSwitcher.tsx): sidebar with workspaces, projects, sections, filter, context menus, git badge.
- /Users/everit/Desktop/dev/orbitr-workspace/src/components/workspace/*.tsx (SectionNav.tsx, SectionPage.tsx, primitives.tsx, HomeView.tsx, ProjectView.tsx, WorkspaceView.tsx, RecentSessions.tsx): page scaffolding with sticky SectionNav and scroll progress (framer-motion useScroll/useSpring). Basis for the Sprites/Characters/Music/Story/Progress/Bugs sections.
- /Users/everit/Desktop/dev/orbitr-workspace/src/components/panes/*.tsx and src/stores/paneTree.ts, tabStore.ts: split-pane tree with tabs and drag-drop docking. Basis for a multi-panel center or right panel.
- /Users/everit/Desktop/dev/orbitr-workspace/src/components/git/*.tsx (GitPanel, GitView, GitOverview, HistoryView, BranchesView, BranchMenu, DiffView, StashView, WorktreesSection, RemotesSection, CredentialsDialog, MergeBanner, ui.tsx) and src/features/git/*.ts (gitStore, gitRun, withAuth, conflicts): git UI and state. Core of "git" in the left sidebar.
- /Users/everit/Desktop/dev/orbitr-workspace/src/services/git.ts: typed bridge to the Rust git commands and the git types (FileChange, Commit, GitStatus, ...).
- /Users/everit/Desktop/dev/orbitr-workspace/src/components/agents/AgentView.tsx, ChatHistory.tsx, PopularModels.tsx, AgentIntegrations.tsx, IdeIntegrations.tsx, ActivityBadge.tsx, AgentNews.tsx: agent-session UI, model list, activity state. Reference for the chat panel and model picker.
- /Users/everit/Desktop/dev/orbitr-workspace/src/features/agents/registry.ts, launch.ts, agentActions.ts, models.ts, modelsParse.ts, availabilityStore.ts, useAgentAvailability.ts: declarative agent definitions and launch flow; model listing parser. Reference for configurable agents and model routing.
- /Users/everit/Desktop/dev/orbitr-workspace/src/features/sessions/ptySession.ts, src/services/pty.ts: front-end PTY session wrapper (spawn with Channel, write, resize, kill). Useful for Godot process output.
- /Users/everit/Desktop/dev/orbitr-workspace/src/components/terminal/TerminalPanel.tsx and TerminalView.tsx: right-side terminal panel; the Godot panel in v1 would mirror its layout slot.
- /Users/everit/Desktop/dev/orbitr-workspace/src/components/jira/JiraMedia.tsx: attachment image tiles, fullscreen preview, copy-to-clipboard. Direct template for Discord attachment previews.
- /Users/everit/Desktop/dev/orbitr-workspace/src/components/jira/JiraView.tsx, JiraIssueDetail.tsx, JiraConnect.tsx, JiraAccountRow.tsx, JiraSidebarSection.tsx, JiraBits.tsx, JiraEditors.tsx: connect-with-token flow, issue list/detail, sidebar section. Template for Discord (channels list, message list, token connect).
- /Users/everit/Desktop/dev/orbitr-workspace/src/features/jira/jira.ts, jiraParse.ts (+ test): frontend client and parsing for Jira REST data and attachments (IMAGE_REF). Template for the Discord client.
- /Users/everit/Desktop/dev/orbitr-workspace/src/components/settings/SettingsView.tsx, ThemePicker.tsx, SnippetsSection.tsx, UpdatesSection.tsx, SystemThemeDialog.tsx: Settings page. Place the OpenAI key field and Discord token field here.
- /Users/everit/Desktop/dev/orbitr-workspace/src/stores/settingsStore.ts: typed Settings + defaults + persistence pattern. Add OpenAI model routing and Godot path here.
- /Users/everit/Desktop/dev/orbitr-workspace/src/stores/persist.ts, src/services/persistence.ts: persistence adapter for zustand. Copy.
- /Users/everit/Desktop/dev/orbitr-workspace/src/lib/platform.ts: isMac/isWindows/isTauri, customTitleBar. Copy.
- /Users/everit/Desktop/dev/orbitr-workspace/src/hooks/useWindowDrag.ts, usePlatformInfo.ts, useResize.ts, useGlobalShortcuts.ts: window drag, resize and shortcuts. Copy.
- /Users/everit/Desktop/dev/orbitr-workspace/src/components/ui/*.tsx (Toaster, ConfirmDialog, ContextMenu, Tooltip, Select, IconButton, Kbd, StatusDot, InlineEdit, Breadcrumb, ErrorBoundary, Logo): design-system primitives. Copy.
- /Users/everit/Desktop/dev/orbitr-workspace/src/components/palette/CommandPalette.tsx, src/components/editors/QuickOpen.tsx, src/features/editors/fuzzy.ts: command palette and file quick open. Reuse.
- /Users/everit/Desktop/dev/orbitr-workspace/src/stores/toastStore.ts, src/components/ui/Toaster.tsx: toast system (spring in, fade and slide out).
- /Users/everit/Desktop/dev/orbitr-workspace/src/lib/syntax.tsx, lineDiff.ts, src/components/git/DiffView.tsx: code and diff rendering. Reuse for prompt and file preview.
- /Users/everit/Desktop/dev/orbitr-workspace/src/features/usage/*, src/components/usage/*: Claude plan-limit UI. Likely drop or reuse as OpenAI usage later.
- /Users/everit/Desktop/dev/orbitr-workspace/src/features/voice/*, src/components/voice/*: voice input UI (reference only, v1 drop).
- /Users/everit/Desktop/dev/orbitr-workspace/src/features/timeline/*, src/components/timeline/*: session timeline (reference for chat event log).
- /Users/everit/Desktop/dev/orbitr-workspace/src/features/layout/focusMode.ts, src/components/help/ShortcutSheet.tsx, src/components/onboarding/WelcomeTour.tsx: focus mode, shortcuts sheet, onboarding. Optional reuse.
- /Users/everit/Desktop/dev/orbitr-workspace/scripts/windows-setup.ps1, setup.cmd: one-click Windows build setup (Node, Rust, MSVC, CMake, libclang, LLVM). Reuse for Windows dev onboarding.
- /Users/everit/Desktop/dev/orbitr-workspace/.github/workflows/release.yml: CI matrix macos-latest (aarch64, x86_64) and windows-latest with Tauri updater signing. Reuse; the only Windows build check available from a Mac.
- /Users/everit/Desktop/dev/orbitr-workspace/scripts/bump-version.mjs, scripts/set-release-repo.mjs, RELEASING.md: release tooling. Optional.
- /Users/everit/Desktop/dev/orbitr-workspace/vite.config.ts, tsconfig.json, index.html, src/main.tsx, src/app/App.tsx: build config and entry. Copy.
- /Users/everit/Desktop/dev/orbitr-workspace/src/types/index.ts: domain types (Workspace, Project, AgentSession, TerminalSession, TabTarget). Adapt.
- /Users/everit/Desktop/dev/orbitr-workspace/.sdd/jira-integration/lite-plan.md: example of a prior SDD plan in this repo (format reference only).

### Relationships:
- Frontend component → `features/*` action → `services/*.ts` (`invoke`) → Rust `#[tauri::command]` in `commands/*.rs` → module (`git/`, `terminal/`, `persistence/`) → OS (git CLI, PTY, Keychain, file system).
- PTY: `features/agents/launch.ts` (agentSpawnOptions) → `features/sessions/ptySession.ts` spawnPty → `services/pty.ts` pty.spawn(Channel) → `commands/terminal.rs` pty_spawn → `terminal/manager.rs` PtyManager.spawn (portable-pty) → output events back over Channel → xterm in `components/terminal/TerminalView.tsx`.
- Settings: `stores/settingsStore.ts` (zustand persist) → `stores/persist.ts` → `services/persistence.ts` → `commands/state.rs` state_save → `app_data_dir/state/orbitr.settings.json`.
- Theme: `stores/settingsStore` → `features/theme/applyTheme.ts` → CSS vars on :root (`--color-*`) consumed by Tailwind classes → also `getCurrentWindow().setBackgroundColor`.
- Jira attachment preview: `components/jira/JiraMedia.tsx` → `features/jira/jira.ts` attachmentUrl → `commands/jira.rs` jira_attachment (returns data: URL, max 10 MB) → Keychain token + reqwest.
- Git panel: `components/git/GitPanel.tsx` → `features/git/gitStore.ts` → `services/git.ts` → `commands/git.rs` → `git/*.rs` → system git.
- Layout: `AppShell.tsx` (animated width motion.div with spring) reads `stores/layoutStore.ts`; ResizeHandle updates clamped width (SIDEBAR_MIN/MAX, TERMINAL_MIN/MAX).
- Motion: framer-motion AnimatePresence + motion.div for panels/toasts; EASE = cubic-bezier [0.2, 0, 0, 1] in several views; springs stiffness 420/damping 42 (shell), 500/36 (toast), 260/40 (section progress); global reduced-motion CSS override in index.css.

### Ambiguities:
- Orbitr path: the coordinator message said `desktop/dev/orbitr`. That path does NOT exist. The Orbitr repo is at /Users/everit/Desktop/dev/orbitr-workspace (git repo, last commit f3e7912, package name orbitr-workspace, product "Orbitr Workspace"). This exploration uses that path. Confirm.
- Model names: "Astra" and "Astra 6.3" are not known OpenAI model ids. Treat them as user-editable strings and validate against GET /v1/models before use. Confirm the real model ids the team wants to map (default and per-task).
- Discord: whether the team wants to read attachments only, or also post from the agent. Bot needs "Message Content" privileged intent and channel View/Read History permission.
- Godot version: the user did not say which Godot 4.x version the team uses. Godot is NOT installed on this Mac (`which godot` empty; no /Applications/Godot*.app).
- Windows secret storage: Orbitr's Keychain integrations have no Windows path, so the new app needs a cross-platform store (see Feasibility).

## Feasibility Notes (Tauri, Windows + macOS)

Note on evidence: Orbitr facts above were read from source. Godot, Discord and OpenAI points come from general knowledge and must be confirmed by a short spike before planning commits to them.

**Local toolchain (checked):**
- Node v26.7.0 (/opt/homebrew/bin/node), npm, pnpm present (/Users/everit/.nvm/versions/node/v18.20.4/bin/pnpm, version not checked). Orbitr node_modules and src-tauri/target already exist. Orbitr uses npm (package-lock.json).
- Rust/cargo/rustc: NOT installed (`cargo`, `rustc` not found; no ~/.cargo/bin). Tauri CLI not on PATH (only the npm devDependency in Orbitr). Must install rustup before any Tauri build on this Mac.
- Godot: NOT installed (`which godot` empty; no /Applications/Godot*.app; none in ~/Applications).
- `tree` not installed (used find instead).

**1. Godot native window embedded in the Tauri window (the hardest requirement):**
- Windows: Godot's window is a Win32 HWND in a separate process. Reparenting with SetParent (WS_CHILD, borderless, no caption) into the Tauri HWND (`window.hwnd()` from Tauri) is a known technique. Input, focus and resize can be forwarded by resizing the child to the panel rect on each layout change. Risks: focus/z-order, DPI scaling, Godot re-creating its window. Feasible, needs a spike.
- macOS: NSWindow.addChildWindow only works inside one process, so a Godot process's window cannot be attached as a true child. Godot's own editor "embed game" feature is documented for Windows and Linux, not macOS (to verify). Realistic options on macOS: (a) keep Godot as a borderless floating window positioned over the right panel (visual docking; drags and z-order are fragile); (b) stream frames: Godot writes frames (GDExtension or a Movie/Viewport capture) to a socket or shared memory, React draws them in a canvas, input sent back over IPC. Option (b) is the reliable path, but needs Screen Recording permission only if using ScreenCaptureKit; with an in-game capture it does not.
- Recommended v1: on Windows try SetParent; on macOS use the floating-overlay or frame-stream approach behind one interface. Ship the web (HTML5) mode first, since it works identically on both OSes inside a webview.

**2. Godot run and hot reload:**
- Spawn the binary through the existing PTY engine (`terminal/manager.rs`) or process.rs `command()` (CREATE_NO_WINDOW on Windows, PATH refresh). Use `godot --path <project>` (run) and `godot --headless --path <project> --export-release "Web" <out>` (HTML5 export, needs export templates installed for the same Godot version).
- Hot reload: the Godot editor reloads scripts/resources saved to disk while a project runs from the editor. A plain `godot --path` process does not reload on file change, so a file watcher (notify crate, or chokidar on the JS side) must restart the game or trigger a reload. Verify which path gives "change and see it now" fastest.
- HTML5 mode: Godot 4 web export with threads needs cross-origin isolation (COOP/COEP headers). Serve the export from a Tauri custom protocol or local server with those headers, or export without threads. Render in an iframe/webview in the right panel. Web panel for HTML+CSS proposals: an iframe with a local file served the same way.
- Multi-webview: Tauri 2 supports child webviews (unstable feature) if an embedded webview is needed inside the window; otherwise an iframe is enough for the web panel.

**3. Discord bot:**
- Use the bot token (free). Read messages via REST (`GET /channels/{id}/messages`, Authorization: Bot <token>) or a gateway client. Options: a JS sidecar (discord.js) in the Node/Vite side, or Rust (serenity / twilight) inside src-tauri. Given Orbitr's Rust-proxy-plus-allowlist pattern (commands/jira.rs), prefer Rust REST calls with an allowlist; use the gateway only if live updates are needed.
- Privileged intent "Message Content" must be enabled in the Developer Portal to read message text in guild channels. Bot needs View Channel and Read Message History.
- Attachments: attachment URLs are on cdn.discordapp.com and carry expiring query params. Re-fetch the message if a URL has expired. Fetch bytes through Rust (like jira_attachment, 10 MB cap) to show previews and pass images to the model as base64 (vision). Discord rate limits: respect X-RateLimit headers.
- Token storage: the bot token must not be in git; store it with the same secure store as the OpenAI key (see 5).
- Note: Discord attachment and API behaviour above is from general knowledge; confirm against current Discord docs during the spike.

**4. OpenAI (chat, vision, image generation, per-task models):**
- Use the Responses API or Chat Completions for text. Vision: image input as base64 data URL or https URL. Image generation (sprites, concept art): Images API (the gpt-image family; verify the current model id). The model string is user-editable config per task, validated against GET /v1/models before use.
- Per-task routing: a table {task -> model id} in settings, default "Astra" for all tasks. Model ids "Astra" and "Astra 6.3" are not standard OpenAI ids, so the UI must show the API error clearly for unknown ids.
- API calls go from Rust (reqwest, rustls, already in Cargo.toml) so the key never reaches the JS bundle. Stream responses to the UI over a Tauri Channel (same pattern as pty_spawn).
- Agents: an agent = {name, model, system prompt, tools/sections it can read}. Multi-agent = several chats running in parallel with their own history. Persist chats through state_save (no Claude transcript reader needed).

**5. Secure storage (both OS):**
- Orbitr uses macOS Keychain only (security-framework); Windows has no path, so Jira/Jenkins/Bitbucket fail on Windows. Recommendation: the `keyring` crate (Keychain on macOS, Windows Credential Manager on Windows) for the OpenAI key and Discord token. Avoid Stronghold (tauri-plugin-stronghold is reported as deprecated in Tauri 2 docs; verify). Keep security-framework only if we keep Orbitr's Keychain-based integrations.

**6. Git:** Orbitr wraps the system git CLI (no libgit2). Keep it: the code is already written and tested on Windows (credential helper, PATH fix). Requires git installed on the user's machine. git2 is an alternative only if we must drop the CLI dependency.

**7. Windows-specific gaps already seen in Orbitr:** custom titlebar (decorations false + WindowControls), process.rs CREATE_NO_WINDOW and PATH refresh, Keychain-only secrets, git via CLI with GCM helper. Build is verified only in CI (release.yml windows-latest); local Windows build needs scripts/windows-setup.ps1 on a Windows machine.

## Recommendation

**Fork/copy Orbitr as the scaffold (not from scratch).** The Tauri shell, theme tokens, motion, layout (animated sidebar and panels, resize handles), split-pane center, command palette, toasts, settings persistence, git CLI layer, PTY engine, and Jira-style attachment viewer are directly reusable. Starting fresh would rebuild all of that.

Remove or replace: voice (whisper), usage/limit, Jenkins, Bitbucket, Jira connect and the agent CLI registry (keep the PTY engine for Godot), Claude transcript readers (agents/timeline, changes, usage, chats) and the updater endpoint pointing at Orbitr's GitHub releases. Rename the identifier and product name (dev.orbitr.workspace, "Orbitr Workspace"), and re-key the Keychain service names.

Add new: OpenAI client in Rust (chat + vision + image gen), model-routing settings, agent definitions and multi-agent chat UI, Godot process and embed module (per-OS), web/HTML panel (iframe on a custom protocol), Discord client (REST + attachment fetch), git sidebar sections for the team folders (sprites, characters, music, story, progress, bugs, general), cross-platform secret store (keyring).

Order of work suggested to the planner: (1) fork and rename, get it building on macOS and Windows CI; (2) layout: sidebar, chat center, right panel with tabs (Godot / Web); (3) git sections; (4) OpenAI chat with model routing and key storage; (5) Discord; (6) Godot embed spike per OS, then web-mode live reload.

## Acceptance Criteria

<!-- source: agent-derived -->
(User stated no numbered acceptance criteria. Derived from request.md. Plan phase must confirm all.)
- The app builds and launches on macOS and Windows from one Tauri codebase (CI matrix for both OS).
- Left sidebar lists projects and offers git commit, push, pull, and branch switch for the selected project.
- Center chat sends prompts to OpenAI using a model chosen per task; default model is "Astra" for every task; the model per task is editable in settings.
- The OpenAI API key and Discord bot token are entered in Settings, stored in the OS secure store (not in the repo or plain JSON), and never sent to the frontend bundle.
- The right panel shows the Godot project running inside the app window, with a toggle to an HTML5 web mode; changes on disk appear in the running game without manual restart (or the gap is documented per OS).
- The web panel opens a local HTML/CSS file and renders it.
- Workspace sections (sprites, characters, music, story, progress, bugs, general) map to folders in the git repo and are visible to the agent as context.
- Discord: the app reads messages from a configured channel (e.g., #characters) and shows attachments as previews; images can be sent to the model (vision).
- Visual language (colors, mono font, radii, motion, reduced-motion support) matches Orbitr.

## Selected Code Structure

```text
/Users/everit/Desktop/dev/orbitr-workspace/package.json
/Users/everit/Desktop/dev/orbitr-workspace/vite.config.ts
/Users/everit/Desktop/dev/orbitr-workspace/tsconfig.json
/Users/everit/Desktop/dev/orbitr-workspace/index.html
/Users/everit/Desktop/dev/orbitr-workspace/src/main.tsx
/Users/everit/Desktop/dev/orbitr-workspace/src/app/App.tsx
/Users/everit/Desktop/dev/orbitr-workspace/src/styles/index.css
/Users/everit/Desktop/dev/orbitr-workspace/src/types/index.ts
/Users/everit/Desktop/dev/orbitr-workspace/src/features/theme/themes.ts
/Users/everit/Desktop/dev/orbitr-workspace/src/features/theme/applyTheme.ts
/Users/everit/Desktop/dev/orbitr-workspace/src/components/layout/AppShell.tsx
/Users/everit/Desktop/dev/orbitr-workspace/src/components/layout/ResizeHandle.tsx
/Users/everit/Desktop/dev/orbitr-workspace/src/components/layout/WindowControls.tsx
/Users/everit/Desktop/dev/orbitr-workspace/src/components/layout/StatusBar.tsx
/Users/everit/Desktop/dev/orbitr-workspace/src/components/sidebar/Sidebar.tsx
/Users/everit/Desktop/dev/orbitr-workspace/src/components/workspace/SectionNav.tsx
/Users/everit/Desktop/dev/orbitr-workspace/src/components/workspace/SectionPage.tsx
/Users/everit/Desktop/dev/orbitr-workspace/src/components/workspace/primitives.tsx
/Users/everit/Desktop/dev/orbitr-workspace/src/components/workspace/CenterWorkspace.tsx
/Users/everit/Desktop/dev/orbitr-workspace/src/components/panes/PaneView.tsx
/Users/everit/Desktop/dev/orbitr-workspace/src/components/git/GitPanel.tsx
/Users/everit/Desktop/dev/orbitr-workspace/src/components/git/GitView.tsx
/Users/everit/Desktop/dev/orbitr-workspace/src/components/git/DiffView.tsx
/Users/everit/Desktop/dev/orbitr-workspace/src/components/git/CredentialsDialog.tsx
/Users/everit/Desktop/dev/orbitr-workspace/src/components/jira/JiraMedia.tsx
/Users/everit/Desktop/dev/orbitr-workspace/src/components/agents/AgentView.tsx
/Users/everit/Desktop/dev/orbitr-workspace/src/components/settings/SettingsView.tsx
/Users/everit/Desktop/dev/orbitr-workspace/src/components/ui/*.tsx
/Users/everit/Desktop/dev/orbitr-workspace/src/components/palette/CommandPalette.tsx
/Users/everit/Desktop/dev/orbitr-workspace/src/stores/*.ts
/Users/everit/Desktop/dev/orbitr-workspace/src/services/*.ts
/Users/everit/Desktop/dev/orbitr-workspace/src/features/git/*.ts
/Users/everit/Desktop/dev/orbitr-workspace/src/features/agents/registry.ts
/Users/everit/Desktop/dev/orbitr-workspace/src/features/agents/launch.ts
/Users/everit/Desktop/dev/orbitr-workspace/src/features/sessions/ptySession.ts
/Users/everit/Desktop/dev/orbitr-workspace/src/lib/platform.ts
/Users/everit/Desktop/dev/orbitr-workspace/src/hooks/useWindowDrag.ts
/Users/everit/Desktop/dev/orbitr-workspace/src-tauri/Cargo.toml
/Users/everit/Desktop/dev/orbitr-workspace/src-tauri/tauri.conf.json
/Users/everit/Desktop/dev/orbitr-workspace/src-tauri/tauri.windows.conf.json
/Users/everit/Desktop/dev/orbitr-workspace/src-tauri/capabilities/default.json
/Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/lib.rs
/Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/process.rs
/Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/persistence/mod.rs
/Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/commands/state.rs
/Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/commands/jira.rs
/Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/commands/git.rs
/Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/commands/terminal.rs
/Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/git/*.rs
/Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/terminal/*.rs
/Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/agents/mod.rs
/Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/agents/timeline.rs
/Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/agents/chats.rs
/Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/agents/usage.rs
/Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/agents/changes.rs
/Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/voice/*.rs
/Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/commands/voice.rs
/Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/commands/jenkins.rs
/Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/commands/bitbucket.rs
/Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/commands/agents.rs
/Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/commands/system.rs
/Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/commands/fonts.rs
/Users/everit/Desktop/dev/orbitr-workspace/src-tauri/src/fonts/mod.rs
/Users/everit/Desktop/dev/orbitr-workspace/src-tauri/build.rs
/Users/everit/Desktop/dev/orbitr-workspace/.github/workflows/release.yml
/Users/everit/Desktop/dev/orbitr-workspace/scripts/windows-setup.ps1
/Users/everit/Desktop/dev/orbitr-workspace/setup.cmd
/Users/everit/Desktop/dev/orbitr-workspace/README.md
/Users/everit/Desktop/dev/orbitr-workspace/RELEASING.md
```

Path-level note: `*` entries mean "every file in this folder" in the Orbitr repo. Files marked above under src/components and src/features are selected by name and were NOT all read in this exploration; their descriptions are inferred from file names and grep results.

## Selected Files Tree

```text
/Users/everit/Desktop/dev/orbitr-workspace (source to fork)
├── package.json, vite.config.ts, tsconfig.json, index.html
├── src
│   ├── main.tsx, app/App.tsx, types/index.ts
│   ├── styles/index.css                 (design tokens, reduced-motion)
│   ├── features
│   │   ├── theme/ (themes.ts, applyTheme.ts)
│   │   ├── git/ (gitStore, gitRun, withAuth, conflicts)
│   │   ├── agents/ (registry, launch, agentActions, models)
│   │   ├── sessions/ptySession.ts
│   │   └── jira/ (jira.ts, jiraParse.ts)            (template for Discord)
│   ├── components
│   │   ├── layout/ (AppShell, ResizeHandle, WindowControls, StatusBar)
│   │   ├── sidebar/ (Sidebar, SidebarSection, FolderedList, WorkspaceSwitcher)
│   │   ├── workspace/ (SectionNav, SectionPage, primitives, CenterWorkspace)
│   │   ├── panes/, terminal/, git/, agents/, settings/, ui/, palette/
│   │   └── jira/JiraMedia.tsx                        (attachment previews)
│   ├── services (pty.ts, git.ts, persistence.ts)
│   ├── stores (settingsStore, layoutStore, workspaceStore, tabStore, paneTree, persist)
│   ├── hooks (useWindowDrag), lib (platform.ts, cn.ts, id.ts)
├── src-tauri
│   ├── Cargo.toml, tauri.conf.json, tauri.windows.conf.json, build.rs
│   ├── capabilities/default.json
│   └── src
│       ├── lib.rs, process.rs
│       ├── commands (state, git, terminal, jira [template], agents)
│       ├── git/ (mod, parse, branches, extra, remote)
│       ├── terminal/ (manager, shells, utf8, mod)
│       ├── persistence/mod.rs
│       └── agents/ (chats, timeline, usage, changes: reference only)
├── .github/workflows/release.yml       (macOS + Windows CI matrix)
└── scripts/windows-setup.ps1, setup.cmd
```

Remove or replace in the fork: voice/*, commands/voice.rs, jenkins/*, bitbucket/*, Jira connect UI (keep the JiraMedia pattern), usage/*, timeline/*, the updater endpoint and key references.

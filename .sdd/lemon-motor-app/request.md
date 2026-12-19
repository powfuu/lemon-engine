# Request: Team Lemon Motor (user's words, summarized + decisions)

Build a desktop APP "Team Lemon Motor", based on ORBITR (code at /Users/everit/Desktop/dev/orbitr).
Follow Orbitr's styles, animations, design system, and reuse its stack/structure where sensible.
New app lives in /Users/everit/Desktop/dev/team-lemon-motor (currently empty, not a git repo).

Purpose: game-making engine/workspace for a game studio that works in GODOT, powered by OpenAI.

## Layout
- LEFT sidebar: projects + git (push/pull/commit/branches, simple UX).
- CENTER: prompts / agent chat. ONLY ChatGPT (OpenAI) for now.
- RIGHT: Godot game LIVE with hot reload, to test changes instantly.
  - DECISION: native Godot run (godot binary) but it must appear INSIDE the same app window (embedded/docked, not a separate floating window), AND a fast "web version" mode (HTML5 export in a webview) as well. Toggle between both.
- WEB panel: open local HTML+CSS files to view proposals/mockups.

## Agents / models
- Model routing per task, inspired by Gentleman Programming's agent ecosystem (roles, model per task/phase). E.g. sprite design -> "Astra 6.3", analysis -> X, etc. Default model for everything: "Astra" (treat model ids as user-editable strings sent to OpenAI API).
- Configurable agents: create/split agents as the team wants; multi-agent, divide tasks among agents.
- Settings: input OpenAI API key (store securely, never in git).

## Sections
- Workspace sections: sprites, characters, music, story/lore, progress, bugs, general, etc.
- All of this git-backed so other team members always have access; also serves as context for the editor/agent.

## Discord (VERY important)
- Connect to company Discord server; channels like #characters, bugs, etc.
- Read messages + attachments with previews (images etc.); agent can see attachments (vision) as context.
- DECISION: use a Discord BOT TOKEN (free; respects Discord rate limits). If not viable, read-only fallback.

## Decisions after explore (user, 2026-12-17)
- Orbitr real path: /Users/everit/Desktop/dev/orbitr-workspace. FORK it: copy its code INTO /Users/everit/Desktop/dev/team-lemon-motor as a NEW independent project (new identifier/product name, fresh git repo). NEVER modify orbitr-workspace itself.
- Godot native on macOS: borderless Godot window, always-on-top relative to app, aligned to the right panel and following app move/resize (looks embedded). Windows: real SetParent embed. Plus HTML5 web mode embedded in both.
- Discord: READ-ONLY (read channels, messages, attachments with previews; feed to agent as context; never post).
- Models: free-text editable model ids in Settings, validated against OpenAI /v1/models; default "Astra" everywhere (user-editable).
- Secrets (OpenAI key, Discord bot token): keyring crate (Keychain / Windows Credential Manager).

## Decisions after plan (user, 2026-12-17)
- Agent is AUTONOMOUS, like Claude Code CLI: it writes/edits/creates/deletes game files directly (no "Aplicar" click), runs shell commands (godot, git, etc.) in the project dir, iterates on its own (tool loop). Keep: working dir confined to the open game project + studio repo, a visible live activity log of every tool call, and undo via git.
- Team data (sections + agents config + tasks) lives in a SEPARATE "studio" git repo shared by all games (not .lemon/ inside each game). Each game project links to the studio repo; sections can be scoped per game inside it.
- Godot 4.3+.
- Accepted defaults: chat history local (not in git); hot reload = re-export/restart on save; lemon_bridge addon + autoload added with confirmation the first time; one Discord server, 30 s polling; OpenAI store:true + previous_response_id; the 13 ACs (adjusted for the changes above).

## Constraints
- DECISION (user): desktop shell MUST be TAURI. Targets: Windows AND macOS (embedding Godot, process spawning, secure storage, paths must work on both).
- Respond/UI copy in Spanish.
- User preference: minimal code, no speculative abstractions, prefer native/platform features and already-used deps.

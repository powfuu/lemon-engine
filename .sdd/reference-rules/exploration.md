# Exploration: Reference rules tab

**Feature ID**: reference-rules
**Status**: 🔄 Discovery Phase
**Created**: 2026-12-22
**Goal**: Map how per-project agent rules are stored and injected, and which files a second "reference rules" tab would touch.

---

## Objective

Document the existing agent-rules pipeline (presets, custom library, `agent.json`, prompt injection for API and Codex) and the existing file drop helpers, so a later plan can add (a) built-in written rules that ship in the app, (b) a second tab of enabled reference categories whose dropped files live in the project, (c) those paths in the prompt the agent already receives. No implementation in this phase.

---

## User Requirements

### Task:

Read-only map of agent config, prompt injection, AgentConfigDialog, drag-drop, image/audio generation, tests, and persistence. Conclude with the smallest file set for built-in rules plus a project-stored reference tab included in the existing prompt.

### Architecture:

- `src/features/agentConfig/config.ts` owns the built-in `PRESETS` array, `DEFAULT_CONFIG`, `CONFIG_PATH` (`.lemon/agent.json`), `parseConfig`, and `renderRules` (the only string the model sees as project rules).
- `src/features/agentConfig/store.ts` reads/writes that JSON via `fs.read` / `fs.write` on the game root.
- `src/features/agentConfig/library.ts` is a separate Zustand persist store named `lemon.rules`: the user's personal custom rule sets, not the project file. On save, `activeCustom` snapshots active custom presets into `agent.json`.
- `src/components/agent/AgentConfigDialog.tsx` is one scrollable modal: "Mis reglas", "Incluidas" (PRESETS), notes textarea, protected globs. No tabs. No drag-drop.
- `src/features/chat/chatStore.ts` calls `renderRules` for both engines and prepends it to the model input.
- `src/features/studio/transfers.ts` `dropZone` is the shared OS-file + internal-media drop helper. Chat uses `toAgent`; assets use their own `onDrop` in `AssetBrowser.tsx`.
- Image generation is the API tool `generate_image` in `src/features/chat/tools.ts`. There is no sound/audio generation tool.

### Selected Context:

- `src/features/agentConfig/config.ts` — presets, parse, render, protection globs
- `src/features/agentConfig/store.ts` — load/save `.lemon/agent.json`
- `src/features/agentConfig/library.ts` — `lemon.rules` Zustand persist
- `src/features/agentConfig/config.test.ts` — assertions listed below
- `src/components/agent/AgentConfigDialog.tsx` — dialog UI
- `src/features/chat/chatStore.ts` — API `runTurn` and Codex `runCodexTurn` injection
- `src/features/studio/transfers.ts` — `dropZone`, `local`, `toAgent`
- `src/features/studio/media.ts` — image/video/audio classification (chat attachments, not a type allowlist for drops)
- `src/features/chat/tools.ts` — `generate_image` only
- `src/stores/persist.ts` — file-backed Zustand storage used by `lemon.rules`

### Relationships:

- Dialog open → `loadAgentConfig(root)` → `fs.read(.lemon/agent.json)` → `parseConfig` → local state; also `useRuleLibrary.merge(custom)`.
- Toggle preset id → `cfg.presets` string array (built-in and custom share one list).
- Save → `saveAgentConfig(root, { ...cfg, custom: activeCustom(library.rules, cfg.presets) })` → JSON write.
- Each API turn: `buildInstructions(...) + "\n\n" + renderRules(cfg) + "\n\n" + sessionsPrompt` becomes the Responses `instructions` string (`chatStore.ts` `runTurn`).
- Each Codex turn: `rules = renderRules + sessionsPrompt`, then prompt starts with `<reglas_del_proyecto>\n${rules}\n</reglas_del_proyecto>\n\n${text}`. First Codex turn also prefixes `<contexto_lemon_engine>`.
- `renderRules` always starts with the exact heading `# Reglas del proyecto (obligatorias)` then `Estas reglas las ha fijado el estudio para este proyecto. Tienen prioridad sobre cualquier otra preferencia tuya.` Then `## {preset title}` and `- {rule}` lines, optional `## Notas del equipo para este proyecto`, optional `## Archivos protegidos`.
- Drops: `dropZone(accept)` accepts internal `application/x-lemon-media` or any `Files`. No MIME filter inside `dropZone`. Asset browser separately accepts `Files` or Discord drag and imports via `webkitGetAsEntry`.

### Ambiguities:

- "Built-in written rules" already exist as `PRESETS` in source. Unclear whether the request wants more preset text, a new category type, or markdown files bundled beside the app and copied into the project.
- Reference files: store paths only in `agent.json`, or also copy bytes under something like `.lemon/references/`? The prompt today is text, not file bytes. Including paths means the model must `read_file` them; there is no automatic file attach on the rules path.
- No existing "category" type. Enabling categories would be a new field on `AgentConfig` (parse must ignore unknown keys today — extra JSON fields are dropped).
- `performance` preset exists in `PRESETS` but the completeness test does not list its id (it lists the other seven). Not a functional gap.

## Acceptance Criteria

<!-- source: agent-derived -->

- Built-in rule text that ships with the app is still selected, saved, and parsed through `PRESETS` / `DEFAULT_CONFIG` / `parseConfig` / `.lemon/agent.json`, and still rendered by `renderRules`.
- A second surface in `AgentConfigDialog` can enable reference categories and accept dropped files stored inside the open project (reuse `dropZone` or the asset import path).
- Enabled reference paths appear in the same prompt block both engines already receive (`renderRules` output, or the string concatenated next to it in `runTurn` and `runCodexTurn`).
- `lemon.rules` stays the personal custom-preset library; project reference files are not stored only in that Zustand key.
- Existing `config.test.ts` behaviors (invalid JSON → defaults, unknown preset ids dropped, custom snapshot rendered only when active, protected violations) keep passing.
- Image generation stays the `generate_image` tool; this change does not add audio generation (none exists).

## File:line map

| Path:lines | What |
|---|---|
| `src/features/agentConfig/config.ts:7-122` | `PRESETS`: eight built-in sets (`aaa-steam`, `preserve-design`, `anime`, `dark-fantasy`, `godot4`, `qa`, `performance`, `safety`). Each is `{ id, title, description, rules[] }`. Selected by id membership in `AgentConfig.presets`. |
| `config.ts:124-141` | `AgentConfig` and `DEFAULT_CONFIG` (five presets on, empty notes, protected `art/**`, `assets/**`, `fonts/**`, `themes/**`, `custom: []`). `CONFIG_PATH = ".lemon/agent.json"`. |
| `config.ts:143-157` | `parseConfig`: JSON parse; invalid/empty → `DEFAULT_CONFIG`. Keeps `custom` objects that look like presets. Drops preset ids not in `PRESETS` or that file's `custom`. Unknown top-level keys are ignored. |
| `config.ts:159-175` | `renderRules`: builds the prompt block. Exact prefix: `# Reglas del proyecto (obligatorias)` + sentence that studio rules outrank model preference. Then one `## title` per active preset (built-in and custom), notes section, protected-path section (`NO tienes permiso…` or `permiso explícito` when `allowDesign`). |
| `config.ts:188-208` | `isProtected`, `violations` (M/D only), `mergeLibrary`, `activeCustom`, `newRuleId` (`u-{slug}-{4}`). |
| `src/features/agentConfig/store.ts:6-11` | `loadAgentConfig` reads `CONFIG_PATH`, `parseConfig`, missing file → defaults. `saveAgentConfig` writes pretty JSON + newline. |
| `src/features/agentConfig/library.ts:6-21` | `useRuleLibrary` persist name `lemon.rules`: `rules`, `save`, `remove`, `merge`. App-level, not per project. |
| `src/components/agent/AgentConfigDialog.tsx:15-47` | `RuleEditor`: title, description, one rule per line. |
| `AgentConfigDialog.tsx:49-73` | `RuleCard`: toggle switch, expand rule list. No DnD. |
| `AgentConfigDialog.tsx:77-125` | `AgentConfigDialog`: load on open, merge custom into library, `toggle(id)` on `presets`, save snapshots `activeCustom` into `agent.json`. |
| `AgentConfigDialog.tsx:127-209` | Single column, no tabs: Mis reglas, Incluidas (`PRESETS.map`), notes, protected chips. Reset keeps notes, restores `DEFAULT_CONFIG`. |
| `src/features/chat/chatStore.ts:187-199` | `runCodexTurn`: `rules` = `renderRules(...)` joined with `sessionsPrompt`. Prepended string: `<reglas_del_proyecto>\n` + rules + `\n</reglas_del_proyecto>\n\n` + user text. |
| `chatStore.ts:234-243` | `runTurn` (API): `instructions` = `buildInstructions` + `\n\n` + `renderRules` + `\n\n` + `sessionsPrompt`. Same `renderRules` text, no XML wrapper. |
| `src/features/studio/transfers.ts:13-76` | `projectFile`, `startDrag` (`application/x-lemon-media`), `local(File)`, `dropZone`. Accepts any File or an internal lemon transfer. No extension filter. |
| `transfers.ts:79-108` | `toAgent`: stages non-image files under `.godot/lemon-attachments/` and adds them to the chat composer (max 4 images, 10 files). Chat path, not a project reference library. |
| `src/components/studio/AssetBrowser.tsx:134-192` | Asset drop: Discord drag or `Files`, `webkitGetAsEntry`, `importFiles`. Separate from `dropZone`. |
| `src/features/chat/tools.ts:11,68-70,141-148,199-200` | Tool name `generate_image`. `generateImage` calls `openai.image(spritesModel, prompt, size)` and `fs.writeBase64`. No audio/sound tool. |
| `src/features/chat/toolFormat.ts:18` | Default image path `assets/sprites/generated/${slug}-${now}.png`. |
| `src/features/agentConfig/config.test.ts:6-14` | Presets unique; each has title, description, ≥6 rules; required ids except `performance` is not in the id list. |
| `config.test.ts:17-20` | Defaults include `aaa-steam` and `preserve-design` and a non-empty `protected`. |
| `config.test.ts:23-29` | Empty and `{nope` → `DEFAULT_CONFIG`. Unknown preset `inventado` dropped; notes and `art/**` kept. |
| `config.test.ts:32-40` | `renderRules` contains chosen titles, notes, globs, `NO tienes permiso`, and `permiso explícito` when `allowDesign`. |
| `config.test.ts:43-52` | Glob match; violations are only M and D on protected paths (adds ignored). |
| `config.test.ts:57-66` | Custom preset in JSON is parsed and rendered only if its id is in `presets`. |
| `config.test.ts:69-77` | `mergeLibrary` does not overwrite local edits or copy built-in ids; `activeCustom` filters; `newRuleId` shape. |

## Selected Code Structure

```text
- src/features/agentConfig/config.ts
- src/features/agentConfig/config.test.ts
- src/features/agentConfig/store.ts
- src/features/agentConfig/library.ts
- src/components/agent/AgentConfigDialog.tsx
- src/features/chat/chatStore.ts
- src/features/chat/tools.ts
- src/features/chat/toolFormat.ts
- src/features/studio/transfers.ts
- src/features/studio/media.ts
- src/features/studio/attachments.ts
- src/components/studio/AssetBrowser.tsx
- src/stores/persist.ts
```

## Selected Files Tree

```text
src/
├── components/
│   ├── agent/AgentConfigDialog.tsx
│   └── studio/AssetBrowser.tsx
├── features/
│   ├── agentConfig/
│   │   ├── config.ts
│   │   ├── config.test.ts
│   │   ├── library.ts
│   │   └── store.ts
│   ├── chat/
│   │   ├── chatStore.ts
│   │   ├── toolFormat.ts
│   │   └── tools.ts
│   └── studio/
│       ├── attachments.ts
│       ├── media.ts
│       └── transfers.ts
└── stores/persist.ts
```

## 10-line conclusion

1. Built-in rules already ship as `PRESETS` in `config.ts` and are on by default via `DEFAULT_CONFIG.presets`.
2. Selection is a string-id list; save writes `.lemon/agent.json`; `parseConfig` drops unknown ids and bad JSON.
3. `lemon.rules` (Zustand) is only the personal custom library; active customs are copied into `agent.json` `custom` on save. Project truth is `agent.json`.
4. Both engines call `renderRules`. API concatenates it into `instructions` after `buildInstructions`. Codex wraps it in `<reglas_del_proyecto>`.
5. The exact prepended rules text starts with `# Reglas del proyecto (obligatorias)\nEstas reglas las ha fijado el estudio para este proyecto. Tienen prioridad sobre cualquier otra preferencia tuya.`
6. `AgentConfigDialog` has no tabs and no drop target. Sections are custom cards, preset cards, notes, protected paths.
7. Reuse `dropZone` from `transfers.ts` (any `Files`, plus internal media). Do not reuse `toAgent` if files must stay as project references rather than chat attachments.
8. Image gen is `generate_image` → `openai.image` → PNG under the project. No sound generation request path exists.
9. Tests in `config.test.ts` lock parse tolerance, render text, protection, and custom snapshot. A new field needs a parse + render test there.
10. Smallest change set: `config.ts` (new optional field + render paths), `store.ts` only if the write path changes, `AgentConfigDialog.tsx` (second tab + `dropZone` + `fs.write` into the project), `config.test.ts`. `chatStore.ts` stays untouched if the new text is inside `renderRules`. `library.ts` stays untouched.

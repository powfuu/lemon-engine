# lemon-codex-engine — Asistente con la cuenta de ChatGPT (vía Codex)

## Goal
Second assistant engine: the user's ChatGPT plan through OpenAI's official Codex CLI. API key stays the default.

## Acceptance Criteria
- lemon-codex-AC-1: `codex exec` / `exec resume` args confine writes to game (+ studio) folder, never ask for approval, prompt via stdin, no dangerous bypass.
- lemon-codex-AC-2: status detects install, ChatGPT sign-in and the plan's model list from Codex's local cache.
- lemon-codex-AC-3: Codex JSONL events map to chat messages (assistant text, command cards, file edit cards, errors); conversation continues across turns (session resume).

## Implementation
1. `src-tauri/src/commands/codex.rs`: find_codex, codex_status, codex_login, codex_run (streams JSONL), codex_kill.
2. `src/features/chat/codexEvents.ts`: event → chat op mapper.
3. `chatStore.runCodexTurn`: same snapshots/undo as the API engine; `codexSession` per thread.
4. Settings → Cuentas → Motor del asistente (`EngineSection`), Codex model picker in the chat header.
5. Friendly errors for plan limits / unsupported model / not signed in.

## Result
### AC Verification
| AC | Status | Evidence |
|----|--------|----------|
| AC-1 | PASS | codex.rs `new_thread_args_confine_writes_and_read_prompt_from_stdin`, `resume_args_continue_the_session` |
| AC-2 | PASS | codex.rs `parses_login_models_and_default_model` |
| AC-3 | PASS | src/features/chat/codexEvents.test.ts (4 tests) |

### Tests
Ran: tsc clean, npm test 56/56, cargo test 80/80, real end-to-end `cargo test codex_real -- --ignored` (two turns, edits inside a temp Godot project, resume) OK, debug build OK.
Not run: clicking through the UI (user asleep); Windows (Codex path candidates untested there).

### Notes
- Tests and implementation were written together (no separate RED run) — done autonomously overnight.
- Lemon Engine never reads Codex credentials; it only launches the official CLI.
- Image generation (sprites) still requires the API key.

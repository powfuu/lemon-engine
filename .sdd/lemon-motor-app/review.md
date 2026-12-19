# Review — lemon-motor-app

## Gates
- Typecheck (tsc --noEmit): PASS
- npm test: PASS (37/37)
- cargo test: PASS (63/63)
- **AC tag coverage gate: FAILED** — no test file contains `lemon-motor-app-AC-N` tags for AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-11, AC-12, AC-13. Tagged: AC-7, AC-8, AC-9, AC-10.
  Plan's test table already maps tests to ACs (fs.rs/exec.rs/checkpoint.rs -> AC-4, roles.test.ts -> AC-3, claims/agents/tasks tests -> AC-12, tools.test.ts -> AC-4/5); most fix is adding `// lemon-motor-app-AC-N` tags. AC-1 (build/CI), AC-2 (keyring), AC-6, AC-11, AC-13 are largely manual/non-unit — tag closest tests or mark non-testable in plan.
- Coverage tooling: not detected — 90% gate skipped.

## Open question (batch M): null game root + @studio paths
Verified: `resolve()` in src-tauri/src/commands/fs.rs selects the base from `split()` — `@studio/...` uses only `roots.studio`, so a null/empty game root is accepted for studio paths; non-studio paths return "No hay proyecto abierto". Correct.

## Trust-boundary spot checks
- fs resolve: rejects absolute, `:` (drive/ADS), `..`; canonicalizes nearest existing ancestor (symlink escape guarded); backslashes normalized. OK.
- Discord: host allowlist cdn.discordapp.com / media.discordapp.net, https only, no userinfo/port, 10 MB cap, tested. OK.
- Gates/tests cover exec timeout/cwd, checkpoint undo, protocol traversal per plan table.

## Minor
- `resolve_write` `.git` refusal is case-sensitive (`c == ".git"`); on macOS/Windows case-insensitive FS, `.GIT/config` bypasses it. Use `eq_ignore_ascii_case`.
- Version hash uses `DefaultHasher` (SipHash, not stable across Rust releases); fine for in-session conflict detection only.

## Not exhaustively reviewed
Full read of chat tool loop, bridge-install confirmation and clone URL allowlist was not done in this pass; re-review after fix cycle recommended.

## Fix round 1
- `src-tauri/src/commands/fs.rs`: `.git` write/delete refusal now case-insensitive (`eq_ignore_ascii_case`); test extended with `.GIT/config`, `sub/.Git/x`, `.Git/x`.
- AC tags: added numeric `lemon-motor-app-AC-N` tags next to existing semantic tags — AC-4 (fs.rs, exec.rs, checkpoint.rs, chatParse, tools tests), AC-5 (defaultImagePath test), AC-3 (roles.test), AC-12 (claims, agents, tasks tests), AC-2 (secrets.rs tests), AC-11 (native.rs `with_autoload` tests, godot urls.test). AC-10 already tagged.
- AC-1, AC-5 (end-to-end), AC-6, AC-13 marked in plan.md as "manual/CI verification" with exact checks; not tagged on tests that do not exercise them.
- Still pending from review: full read of chat tool loop, bridge-install confirmation, clone URL allowlist.

## Round 2

### Gates
- tsc --noEmit: PASS · npm test: PASS (0 fail) · cargo test: PASS (63/63)
- AC tag gate: PASS (AC-2,3,4,5,7,8,9,10,11,12 tagged; AC-1, AC-6, AC-13 and AC-5 e2e marked manual/CI in plan.md — accepted as non-unit-testable).
- Coverage tooling not detected — skipped.

### Round-1 fixes confirmed
- `.git` write/delete refusal is case-insensitive (fs.rs, tests include `.GIT/config`, `sub/.Git/x`).
- AC tags present; manual/CI marks in plan.md.

### Findings

**HIGH — lemon:// protocol serves arbitrary absolute paths** — `src-tauri/src/protocol.rs:39-49, 97`.
`route()` rejects `..`, `\`, NUL, but not a leading `/` (or `%2F`) in `rel`. `/p/0//etc/passwd` or `/p/0/%2FUsers/x/.ssh/id_rsa` yields `rel="/etc/passwd"`, and `base.join(rel)` with an absolute path *replaces* the base (Rust `Path::join`). On Windows a `C:` drive component does the same. Any HTML opened in the Web panel (agent-generated proposals, Discord-sourced HTML) is same-origin with `lemon://` and can `fetch()` any readable file. Fix: reject `rel.starts_with('/')` and any component containing `:`; better, canonicalize and require `starts_with(base)` (also covers symlinks). Add tests for `/p/0//etc/passwd` and `/p/0/%2Fetc%2Fpasswd`.

**MEDIUM — `web_root_register` accepts any path from the frontend** — `src-tauri/src/commands/godot.rs:22-31`. Registers e.g. `/` as a served root. Only frontend-callable, but combined with untrusted HTML in the same webview it widens exposure. Restrict to the open project / studio roots.

**MEDIUM — Windows exec: post-exit `kill_tree` uses a possibly-reused PID, and reader join can hang** — `src-tauri/src/commands/exec.rs:132-138`. On Windows `taskkill /T /PID <exited pid>` cannot find orphaned grandchildren (no job object), and a background grandchild holding stdout/stderr keeps `r.join()` blocked forever, so the tool call never returns (Stop still kills via `agent_kill` only if the PID is tree-reachable). On Unix the process-group kill is correct. Fix: Windows Job Object (KILL_ON_JOB_CLOSE) or join with timeout.

**LOW — OpenAI cancel only observed on next chunk** — `src-tauri/src/commands/openai.rs:164-168`. A stalled stream ignores Stop until a byte arrives or the 60s+ client timeout. Frontend `r.stopped` still ends the loop after `openai.chat` resolves, so the UI can sit "running". Use `tokio::select!` with a cancel notifier.

**LOW — claims case-folding only on Windows** — `src/features/chat/claims.ts:3-8`. macOS default FS is case-insensitive too; `Player.gd` vs `player.gd` bypass the claim. Lowercase on macOS as well (or always).

**LOW — undo of an older turn silently overwrites later turns' edits** — `src/features/chat/chatStore.ts:280-316`. The confirm dialog warns about other busy agents but not about later completed turns that touched the same files. Add a warning when a later non-undone turn exists.

**LOW — Stop window before `setRunId`** — `src/features/chat/tools.ts:114-117` / `chatStore.ts:272-279`. If Stop fires after `runTool` begins but before the runId is stored, the command is not killed and runs to timeout (≤600s). Check `r.stopped` right after spawning / store runId before invoke.

### Verified OK
- Secrets: no command returns the OpenAI or Discord secret (`secret_present` returns bool; `discord_connect` takes token in, returns username only). No logging of secrets (only `eprintln!` is in a terminal test helper, manager.rs:284). OpenAI errors redact the key (`map_error`, openai.rs:65) and use `without_url()`; Discord token only in header, errors are static strings.
- Chat loop: 40-round cap (chatStore.ts:52,140-145); Stop sets flag + `openai_cancel` + `agent_kill`, marks running tools cancelled; `releaseAll` runs unconditionally after `runTurn` (errors caught at :249); turn closes with after-snapshot so undo restores exactly `before`→`after` changes.
- Bridge: `godot_install_bridge` only invoked after `confirmDialog` accept (godotStore.ts:113-121); `godot_run_native` refuses without bridge (godot.rs:60-62). (The agent's shell can still edit anything — accepted per user decision on autonomy.)
- git_clone: prefix allowlist https/ssh/git@/file (no `ext::`), `--` before url/dest, prompts disabled. `file://` only clones local repos (low risk; user-initiated from Settings only). Branch/ref inputs: `validate_ref` / `validate_new_branch` reject leading `-`; `exists()` uses `refs/heads/<name>` so option-like names never reach git as flags.
- exec: cwd via `resolve()` (confined to game/studio roots), timeout clamped 5..600s, process group kill on Unix, `kill_all` on `RunEvent::Exit` (lib.rs:130-133).
- Discord: GET only, route allowlist with numeric IDs and bounded query, CDN host allowlist, no redirects, 10 MB cap.

### Verdict
One HIGH (protocol absolute-path read). Fix before commit.

## Fix round 2

- HIGH protocol.rs: `route()` rejects leading `/` (post-decode), empty segments, `..`, `:`-segments, `\`, NUL; `handle()` uses `safe_join` (canonicalize + `starts_with(canonical root)`, blocks symlinks). Tests: `/p/0//etc/passwd`, `%2Fetc%2Fpasswd`, `C:/Windows/x`, `a/../../x`, symlink escape.
- MEDIUM godot.rs `web_root_register`: Rust does not track open roots, so it canonicalizes and refuses `/`, home, and any dir without `project.godot`/`lemon-studio.json` in itself or an ancestor. Test added.
- MEDIUM exec.rs: Windows Job Object (KILL_ON_JOB_CLOSE) per run; `TerminateJobObject` on timeout/kill/exit, handle closed by `run_blocking`; taskkill fallback if job setup fails. Reader join now bounded to 2s (all platforms). Cargo features added: Win32_Security, Win32_System_JobObjects. NOT compiled on Windows (cannot build here) — verify in Windows CI. Residual: grandchildren spawned before the child is assigned to the job could escape (tiny window).
- LOW openai.rs: stream loop polls cancel flag every 250 ms via `tokio::select!` (added direct `tokio` dep, already in lockfile).
- LOW claims.ts: lowercase keys on Windows and macOS.
- LOW chatStore undo: confirm text warns when later non-undone turns changed files.
- LOW Stop before runId: `setRunId` kills immediately if the thread is already stopped.
- Gates: typecheck PASS, npm test 37/37, cargo test 66/66, cargo check PASS.

## Round 3 review

Gates: typecheck PASS, npm test 37/37 (0 fail), cargo test 66/66, cargo check PASS, `tauri build --debug --no-bundle` PASS (macOS). Windows code not compiled.

Fix round 2 verification:
- protocol.rs:35-61 route()+safe_join — VERIFIED. `%5C` decodes to `\` -> rejected (l.40); `%252F` decodes once to literal `%2F` filename (no second decode) -> harmless; unicode/fullwidth slashes are just filename chars, not separators; trailing dots (`...`, `a.`) and Windows case variance are neutralized by canonicalize + `starts_with(canonical root)` (l.57-60), both sides canonical so case/`\\?\` prefix match. No bypass found.
- godot.rs:36-44 allowed_web_root — ACCEPTED. Ancestor check only walks UP, so a parent of a Godot project (e.g. home) is not allowed; home and `/` explicitly refused. Residual LOW: any subdir of a project (incl. `.git/`) can be served to the webview, and if someone keeps `project.godot`/`lemon-studio.json` in a high ancestor (e.g. home), everything under it qualifies. Acceptable for a local, user-driven panel.
- exec.rs:57-81 job_for / :39-55 kill_tree — API usage matches windows 0.61 signatures (CreateJobObjectW(Option<*const SECURITY_ATTRIBUTES>, PCWSTR)->Result<HANDLE>; SetInformationJobObject(HANDLE, class, *const c_void, u32)->Result<()>; AssignProcessToJobObject/TerminateJobObject/CloseHandle -> Result<()>; HANDLE(*mut c_void)). No concrete compile error spotted; Windows CI still required. No handle leak on failure path (l.75-77) or success (closed l.185-189).
  - LOW exec.rs:84-88 vs 185-189: kill_run removes the entry then calls TerminateJobObject outside the lock; run_blocking may concurrently CloseHandle the job (l.188), so kill_tree can hit a closed/reused handle value. Tiny window; fix by closing the job only after confirming no in-flight kill (e.g. keep handle in an Arc / close under the map lock).
  - LOW (known): child assigned to job after spawn; use CREATE_SUSPENDED or spawn-time job inheritance if it matters.
- openai.rs:166-175 select! — VERIFIED; `stream.next()` is cancel-safe, cancel checked every 250 ms.
- claims.ts:4-8 — VERIFIED (Windows|Mac lowercased).
- chatStore.ts:309 undo warning, :190-192 setRunId kill-if-stopped — VERIFIED.

Regressions: none found.

Verdict: PASS with 2 LOW findings (warning). Remaining requirement: compile/test on Windows CI.

## Fix round 3
- exec.rs (Windows): `Run.job` is now `Arc<Mutex<isize>>`; TerminateJobObject and CloseHandle both run under that lock (close zeroes it, kill falls back to taskkill if 0). Run no longer Copy; kill_tree takes `&Run`.
- exec.rs: grandchild-escape window documented with a `ponytail:` comment (std cannot expose the main thread to resume a CREATE_SUSPENDED child).
- godot.rs allowed_web_root: refuses any `.git`/`.godot`/`.import` path component (case-insensitive); nearest project marker must be within 8 levels. Tests added.
- Windows code still not compiled locally.

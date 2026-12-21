---
name: stitch-orchestrate
description: Coordinate Stitch generation or editing through the official Stitch CLI first and the browser-backed Stitch Orchestrator as a fallback, resolve screen references, monitor jobs and recover uncertain outcomes.
---

# Orchestration

Coordinate Google's official Stitch CLI (`stitch`, npm `@google/stitch`) with the local Stitch Orchestrator Streamable HTTP MCP gateway (`http://127.0.0.1:27831/mcp`).

1. **Select the provider before mutation:** check `stitch status --json` (`authenticated`) and the project's `projectType` from `stitch find projects --json`.
   - **Stitch CLI (primary):** inventory, metadata, export, and generation or editing on `DESIGN_V2` canvas projects through the Stitch agent (`stitch create message`).
   - **Browser path (fallback):** use `browser_prepare_prompt` / `browser_submit_prompt` when the CLI is missing or unauthenticated, when the user asks for the browser, or when a step needs the Stitch web UI.
   - **Official MCP (fallback):** inventory and metadata when the CLI is unavailable, and classic `PROJECT_DESIGN` generation (`generate_screen_from_text`, `edit_screens`, `generate_variants`; these fail on `DESIGN_V2`).
   - Never switch providers automatically after an ambiguous or timed-out mutation.
2. **CLI generation:** start a separate conversation per task (`stitch create conversation --title "<task>" --project <id> --json`), then send the supplied prompt once: `stitch create message "<prompt>" --conversation <conversation-id> --wait --wait-timeout 300 --project <id> --json`. Read `data.responseText` and `data.screens[]`. The turn is non-interactive and cannot be streamed.
3. **CLI screen references:** the Stitch agent resolves plain-text `@node_<id>` references to canvas nodes. Map each `@NNNN` reference in a prompt to exactly one node ID from `stitch find nodes` before sending; with the default `strict` policy, stop on a missing or ambiguous match. Preserve the rest of the prompt verbatim.
4. **CLI timeouts and unknown outcomes:** treat a `TIMEOUT`, a killed or interrupted command, a lost response or non-JSON output after `stitch create message` as an unknown outcome: the turn may be running or done. Do not resend and do not switch providers. Poll `stitch get conversation <conversation-id> --project <id> --json` until `state` is `IDLE` or `ARCHIVED`, then read `stitch find messages --conversation <conversation-id> --project <id> --json` and `stitch find nodes`. Cancel with `stitch stop conversation` only when the user asks. A definite failure before the message was accepted (for example an authentication, permission or quota error with `success: false`) sent nothing: report it, and use the browser fallback only if the user agrees.
5. **Browser fallback: check the tab and ask before opening a closed project:** call `browser_get_status` with `includeOpenProjects: true` (or handle `TAB_CLOSED` from `browser_prepare_prompt` / `browser_submit_prompt`, which default to `openIfMissing: false`). If the target project tab is not open, ask whether to open `https://stitch.google.com/projects/<projectId>` or let the user open it. After confirmation, call `browser_open_project` (`openIfMissing: true`, `activate: true`).
6. **Coordinate cooperatively:** acquire a reservation via `project_acquire_lock` before CLI or browser mutations, with a TTL that covers the wait plus reconciliation, and release it with `project_release_lock` once the outcome is confirmed. Keep it held while a CLI outcome is unknown. Gateway locks are cooperative and cannot technically block direct CLI, MCP or manual browser edits.
7. **Browser fallback: prepare or explicitly submit:** preserve prompt intent verbatim. Generate and retain a stable `idempotencyKey` before `browser_prepare_prompt` (no Send) or `browser_submit_prompt` (one explicit Send). Default `missingReferencePolicy` to `strict`. Reuse the same `idempotencyKey` if an HTTP response is lost; never generate a new key to retry an uncertain Send.
8. **Wait and reconcile safely:** use `browser_get_job` and bounded `browser_wait_for_generation`. Send is not completion: reconcile browser-observed `node_<id>` screens against `stitch find nodes` (or official MCP `get_project`), then finalize via `browser_reconcile_job`.
9. **Handle uncertainty conservatively:** on `submission_uncertain` or `completion_uncertain`, leave the project lock intact, inspect the canvas inventory, and clear only via `browser_reconcile_job` (`resolveUncertain: true`) with an explicit audited reason.

Do not give UI/UX design advice or creatively edit prompts.

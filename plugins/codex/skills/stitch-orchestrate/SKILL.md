---
name: stitch-orchestrate
description: Coordinate official Stitch MCP and browser-backed execution for Stitch generation or editing, resolve native references, monitor jobs and recover uncertain outcomes.
---

# Orchestration

Coordinate official Stitch MCP with the local Stitch Orchestrator Streamable HTTP MCP gateway (`http://127.0.0.1:47831/mcp`).

1. **Select provider before mutation:** inspect `projectType` (`PROJECT_DESIGN` vs `DESIGN_V2`) via official `get_project`. Use official MCP for inventory, `update_project` metadata, `download_file`, and generation where verified to work. Route `DESIGN_V2` generation/editing or `@NNNN` native-mention prompts to Stitch Orchestrator before dispatch. Never switch providers automatically after an ambiguous or timed-out mutation.
2. **Official long-running calls:** official `generate_screen_from_text`, `edit_screens`, and `generate_variants` calls can take minutes. Never retry them blindly on timeout; poll `get_screen` / `list_screens` instead.
3. **Check open tab & ask before opening closed projects:** call `browser_get_status` with `includeOpenProjects: true` (or handle `TAB_CLOSED` from `browser_prepare_prompt` / `browser_submit_prompt`, which default to `openIfMissing: false`). If the extension is connected but the target Stitch project tab is not open, ask the user whether they want you to open `https://stitch.google.com/projects/<projectId>` in their active browser window or open it themselves. Once the user confirms, call `browser_open_project` (`openIfMissing: true`, `activate: true`) to open the tab through the extension and continue without needing the dashboard.
4. **Coordinate cooperatively:** acquire a reservation via `project_acquire_lock` when coordinating mutations (remember: gateway locks are cooperative and cannot technically block direct Google MCP calls or manual browser edits).
5. **Prepare or explicitly submit:**
   - Preserve supplied prompt intent verbatim; do not creatively rewrite prompts.
   - Generate and retain a stable `idempotencyKey` before calling `browser_prepare_prompt` (no Send) or `browser_submit_prompt` (explicit single Send). Default `missingReferencePolicy` to `strict`.
   - Reuse the exact same `idempotencyKey` if an HTTP response is lost; never generate a new key to retry an uncertain Send.
6. **Wait and reconcile safely:** use `browser_get_job` and bounded `browser_wait_for_generation`. Send is not completion — reconcile browser-observed `node_<id>` screens against official MCP `list_screens` / `get_project`, then finalize via `browser_reconcile_job`.
7. **Handle uncertainty conservatively:** if `submission_uncertain` or `completion_uncertain` occurs, leave the durable project lock intact, inspect Stitch or official MCP inventory, and only clear via `browser_reconcile_job` (`resolveUncertain: true`) with an explicit audited reason.

Do not give UI/UX design advice or creatively edit prompts.

# ADR-0001: Baseline v0.4.0 reconciliation and M1–M3 scope adjustments

- **Status:** Proposed (pending maintainer review)
- **Date:** 2026-12-09
- **Context:** Local audit of the v0.4.0 extension source, existing specifications, and installed official Stitch MCP schemas.

## 1. Confirmed capabilities and discrepancies with M0 specs

### Title references (`@{Exact screen title}`)
- **Spec statement:** `docs/PROTOCOL.md` asked to test whether title references were implemented before advertising them.
- **Observed evidence:** `apps/extension/core.js` parses both `@NNNN` and `@{Exact screen title}`, extracts the first whitespace token as the autocomplete query, matches the full normalized label, and `keep-literal` restores the complete raw token. Covered by `apps/extension/tests/core.test.js` and `apps/extension/tests/content.test.js`.
- **Decision:** Document `@{Exact screen title}` as implemented in v0.4.0 while keeping `@NNNN` as the primary recommended reference format for agent prompts.

### Companion iframe origin allowlist
- **Observed evidence:** `apps/extension/manifest.json` and `apps/extension/panel-model.js` depend on two origins: `https://stitch.google.com/projects/*` and `https://app-companion-430619.appspot.com/projects/*` (Stitch's embedded editor iframe).
- **Decision:** Document this two-origin requirement explicitly in `docs/ARCHITECTURE.md` and `SECURITY.md`. Never widen host permissions beyond verified Stitch origins; fail closed with `EDITOR_UNAVAILABLE` / `STITCH_UI_CHANGED` if Google changes the companion iframe host.

### Missing-reference policy enum mismatch
- **Discrepancy:** `apps/extension/content.js` uses `strict | keep-literal | send-literal`. `docs/PROTOCOL.md` proposed `strict | literal-review | literal-allow-submit`.
- **Decision:** Standardize v1 protocol and extension on `strict | keep-literal | send-literal` (default `strict` for agent/MCP requests, `keep-literal` for manual popup UI) to avoid unnecessary translation tables and drift.

## 2. M1–M3 engineering proposals

### SQLite storage driver for M3 gateway
- **Observation:** The local development runtime is Node `v25.9.0` while CI targets Node 22 LTS. Native addons such as `better-sqlite3` frequently break across Node major versions on Windows when prebuilt binaries lag behind releases.
- **Proposal:** Evaluate Node's built-in `node:sqlite` (WAL mode, zero native compilation) as the primary candidate for M3, falling back to `better-sqlite3` only if `node:sqlite` lacks a required feature or fails Node 22 LTS stability/performance gates. Confirm in M3 before locking dependencies.

### Leaner initial MCP tool surface in M3
- **Observation:** `docs/PROTOCOL.md` lists 15 MCP tools. Every tool schema consumes prompt context across Claude Code, Codex and Antigravity.
- **Proposal:** Start M3 with 11 focused tools:
  - `browser_get_status` (includes connected sessions and active target summary)
  - `browser_open_project` (covers opening or activating an allowed project tab)
  - `browser_prepare_prompt`
  - `browser_submit_prompt`
  - `browser_get_job` (supports optional event tail / cursor parameter)
  - `browser_wait_for_generation`
  - `browser_cancel_job`
  - `browser_reconcile_job` (covers resuming observation + inventory reconciliation)
  - `project_acquire_lock`
  - `project_release_lock`
  - `doctor_run`
- Add `browser_list_sessions`, `browser_activate_project`, `browser_get_job_events`, or `browser_resume_monitoring` as standalone tools only if real agent workflows demonstrate clear benefit.

### Performance and observability sequencing
- **Proposal:** Keep M1–M3 focused on functional correctness, crash/uncertain-state safety, bounded deadlines, and basic local latency/RSS measurements. Defer Prometheus `/metrics`, 500-client K6 stress workloads, 24-hour soak runs, and GitHub Pages benchmark history to M7 / post-alpha.

## 3. Milestone structure

The existing M0–M8 sequence in `docs/IMPLEMENTATION-PLAN.md` requires no reordering. Gate M1 start on enabling the `main` repository rulesets and merging the sanitized v0.4.0 import PR.

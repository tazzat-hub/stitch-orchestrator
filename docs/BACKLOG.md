# Implementation backlog

Actionable engineering backlog derived from [`docs/IMPLEMENTATION-PLAN.md`](IMPLEMENTATION-PLAN.md), [`docs/ARCHITECTURE.md`](ARCHITECTURE.md), [`docs/PROTOCOL.md`](PROTOCOL.md), [`docs/RECOVERY.md`](RECOVERY.md), and [`docs/adr/0001-baseline-reconciliation-and-scope.md`](adr/0001-baseline-reconciliation-and-scope.md).

## Pre-M1 — Preparation and security gates

- [x] Clone repository and verify toolchain, local v0.4.0 archive SHA-256, and existing skill.
- [x] Audit repository and organization GitHub settings (permissions, runners, secrets metadata, rulesets).
- [x] Sanitize and import v0.4.0 extension into `apps/extension/` with reproducible test script (46/46 passing).
- [x] Add read-only CI workflows for extension tests (`Extension tests`) and workflow security (`actionlint` + `zizmor`).
- [x] Apply repository `main` rulesets (`main-required-pr-and-ci` + `main-maintainer-review`), enable `dependabot_security_updates`, enable `delete_branch_on_merge`, disable `has_wiki`.
- [ ] Merge `feat/m1-baseline-import` PR after CI passes and add `Extension tests` + `Workflow security` to `main-required-pr-and-ci`.
- [ ] Capture and PR 5 sanitized live v0.4.0 screenshots on a disposable Stitch project *(requires browser capture)*.
- [ ] Run manual `design-previews.yml` workflow dispatch on `main` to verify the `ubuntu-24.04` fix *(optional, maintainer approval)*.

## M1 — Baseline regression and POC A (popup-independent execution)

Depends on: Pre-M1 merged.

- [ ] **M1.1 Live v0.4.0 regression:** Load `apps/extension` unpacked in Chrome; verify manual prepare, clear, missing-ref modes, and explicit single Send on a disposable project.
- [ ] **M1.2 Extract background coordinator:** Move execution orchestration out of `panel.js` into an MV3 service-worker coordinator (`coordinator.js`) with `chrome.storage.local` checkpoints and local per-project lock. Keep `panel.js` as a thin UI client over `chrome.runtime` messaging.
- [ ] **M1.3 Offline manual regression:** Verify manual popup works identically without any gateway; closing/reopening popup mid-job preserves state and does not cancel execution.
- [ ] **M1.4 POC A WebSocket harness:** Build a minimal authenticated local WebSocket harness (loopback, expiring pairing code, protocol envelope, 20s heartbeat for MV3 SW keepalive).
- [ ] **M1.5 POC A execution matrix:** Run all 8 scenarios in [`docs/POC-PLANS.md`](POC-PLANS.md#poc-a--popup-independent-execution) and document tab/window focus requirements.

**Exit gate:** Disposable project prepared and explicitly sent once with popup closed, zero duplicate/accidental Sends, manual offline mode intact, traces and focus findings recorded.

## M2 — Generation lifecycle research and official MCP capability matrix (POC B)

Depends on: M1 complete (or runnable in parallel on a separate disposable project once M1.1 passes).

- [ ] **M2.1 Official Stitch MCP matrix:** Test `generate_screen_from_text`, `edit_screens`, `generate_variants`, `get_project`, `list_screens`, `update_project`, and `download_file` on a disposable `DESIGN_V2` project; record client versions, tool names, exact sanitized errors, and `update_project` field behavior.
- [ ] **M2.2 Sanitized Stitch UI instrumentation:** Capture DOM/network/inventory lifecycle traces across start, acceptance, progress, new screen, edited screen, text-only reply, failure, quota, reload, navigation, disconnect, and late completion.
- [ ] **M2.3 Observer contract & fixtures:** Turn sanitized traces into deterministic mock fixtures and define exact terminal-signal confidence and `completion_uncertain` rules.

**Exit gate:** Verified evidence table for official MCP vs browser gaps + deterministic mock lifecycle fixtures with zero false-completion cases, or explicit scope revision if signals cannot be observed reliably.

## M3 — Shared HTTP MCP gateway, protocol package, and durable jobs

Depends on: M1 + M2 exit gates + ADR-0001 confirmed.

- [ ] **M3.1 Monorepo & protocol package:** Initialize pnpm workspace (`packages/protocol`, `apps/gateway`, `apps/cli`), TypeScript config, compiled schema validation, and shared `error-catalog.json` types.
- [ ] **M3.2 Durable SQLite store:** Implement WAL schema using Node 24 LTS built-in `node:sqlite` (fallback to `better-sqlite3` only if concrete testing finds a blocker) for jobs, ordered events, idempotency request hashes, cooperative reservations, and crash-safe Send intent records.
- [ ] **M3.3 Gateway core:** Fastify loopback server (`127.0.0.1:47831`), Host/Origin validation, bearer/pairing auth, Streamable HTTP MCP (`/mcp` via official MCP TypeScript SDK — no stdio), REST (`/api/v1`), replayable SSE (`/api/v1/events`), and authenticated extension WebSocket (`/ws`).
- [ ] **M3.4 Extension gateway client:** Integrate WebSocket client, pairing storage, fencing tokens, command deduplication, event cursor replay, and M2 lifecycle observer into `apps/extension`.
- [ ] **M3.5 Fault-injection & multi-agent suite:** Verify crash before/during/after Send, restart recovery, lock conflicts, uncertain reservation persistence, and concurrent Claude/Codex/Antigravity clients against one gateway.

**Exit gate:** Multiple agents share one local HTTP gateway with popup closed; zero blind retries or duplicate Sends under fault injection.

## M4 — CLI, deterministic init, and offline diagnostics

Depends on: M3 core contracts.

- [ ] **M4.1 CLI daemon lifecycle:** `start`, `stop`, `restart`, `status`, `pair`, `unpair`, `jobs list`, `logs`.
- [ ] **M4.2 Offline `doctor`:** Read-only checks for runtime, gateway reachability, auth, protocol compatibility, pairing, and duplicate MCP registrations (works even when gateway is offline).
- [ ] **M4.3 Idempotent `init`:** Detect existing official Stitch MCP across Claude Code, Codex, and Antigravity (including plugin/project-scoped configs) without overwriting credentials; preview/backup/rollback config edits.

## M5 — Extension UI enhancements and optional dashboard

Depends on: M3/M4 stabilized contracts.

- [ ] **M5.1 Extension popup updates:** Add gateway connection status, pairing flow, remote opt-in toggle & kill switch, remote job visibility, safe cancellation, and dashboard link while preserving the v0.4.0 dark identity.
- [ ] **M5.2 Optional gateway dashboard (`/`):** Local-only authenticated operational UI (health/connections, jobs/details, diagnostics, settings/pairing, reservations, token revocation).

## M6 — Shared orchestration skills and client plugins

Depends on: M3/M4 verified runtime + verified official client plugin manifest formats.

- [ ] **M6.1 Finalize 4 public skills:** Update `stitch-init`, `stitch-doctor`, `stitch-orchestrate`, `stitch-manage` with live verified tool names and CLI commands (strictly orchestration-only).
- [ ] **M6.2 Thin plugin adapters:** Generate Claude Code, Codex, and Antigravity plugin adapters from shared skill sources; verify clean install, HTTP MCP connectivity, and zero duplication with official Stitch MCP in real client versions.

## M7 — Security, reliability, and performance validation

Depends on: M3–M6 complete.

- [ ] **M7.1 Security boundary suite:** Auth, pairing expiry, token revocation, Host/Origin CSRF/DNS-rebinding, draft protection, unsafe-retry prevention, and permission audits.
- [ ] **M7.2 Performance benchmarks:** Measure real latency (REST, MCP, acceptance, WS dispatch, reference resolution, completion detection), idle RSS/CPU, startup, and reconnect against `docs/QUALITY.md` budgets using simulated browser executors (never load-test Google).
- [ ] **M7.3 Supply-chain checks:** Lockfiles, dependency audit, license audit, SBOM, release checksums, and real CI status badges.

## M8 — Public alpha readiness and release

Depends on: M7 passing + public-release security review.

- [ ] Switch local agent GitHub automation from broad personal `gh` credentials to a repository-scoped fine-grained PAT or GitHub App installation (`contents: write`, `pull_requests: write`, `issues: write` on `stitch-orchestrator` only).
- [ ] Enable public-repo GitHub controls immediately upon visibility flip (Secret Scanning, Push Protection, Private Vulnerability Reporting, Fork PR outside-collaborator approval, CodeQL, Dependency Review).
- [ ] Verify release packaging: extension ZIP + `SHA256SUMS.txt` draft release workflow, npm package ownership/install checks, compatibility matrix, and external-PR security test.

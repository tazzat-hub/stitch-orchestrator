# Implementation backlog

Actionable engineering backlog derived from [`docs/IMPLEMENTATION-PLAN.md`](IMPLEMENTATION-PLAN.md), [`docs/ARCHITECTURE.md`](ARCHITECTURE.md), [`docs/PROTOCOL.md`](PROTOCOL.md), [`docs/RECOVERY.md`](RECOVERY.md), and [`docs/adr/0001-baseline-reconciliation-and-scope.md`](adr/0001-baseline-reconciliation-and-scope.md).

## Pre-M1 — Preparation and security gates

- [x] Clone repository and verify toolchain, local v0.4.0 archive SHA-256, and existing skill.
- [x] Audit repository and organization GitHub settings (permissions, runners, secrets metadata, rulesets).
- [x] Sanitize and import v0.4.0 extension into `apps/extension/` with reproducible test script (46/46 passing).
- [x] Add read-only CI workflows for extension tests (`Extension tests`) and workflow security (`actionlint` + `zizmor`).
- [x] Apply repository `main` rulesets (`main-required-pr-and-ci` + `main-maintainer-review`), enable `dependabot_security_updates`, enable `delete_branch_on_merge`, disable `has_wiki`.
- [x] Merge `feat/m1-baseline-import` PR (#2) and add `Extension tests` + `Workflow security` to `main-required-pr-and-ci`.
- [x] Run manual `design-previews.yml` workflow dispatch on `main` (verified passing on `ubuntu-24.04`).
- [ ] Capture and PR 5 sanitized live v0.4.0/v0.5.0 screenshots on a disposable Stitch project *(requires manual browser capture)*.

## M1 — Baseline regression and POC A (popup-independent execution)

Depends on: Pre-M1 merged.

- [x] **M1.1 Live v0.4.0 regression:** Loaded `apps/extension` unpacked in Chrome; verified manual prepare, validation, and no-auto-submit on a disposable `DESIGN_V2` project.
- [x] **M1.2 Extract background coordinator:** Moved execution orchestration out of `panel.js` into MV3 service-worker `coordinator.js` with `chrome.storage.local` checkpoints and local per-project lock.
- [x] **M1.3 Offline manual regression:** Verified 65/65 unit and mocked tests (preserving all 46 v0.4.0 tests); manual popup remains functional offline.
- [x] **M1.4 Authenticated WS client:** Implemented opt-in loopback `gateway-client.js` with first-frame `hello` auth, 20s MV3 heartbeat, exponential backoff, kill switch, and revocation.
- [ ] **M1.5 Live Chrome POC A matrix:** Reload extension v0.5.0 in Chrome, pair with local gateway, and run all 8 live browser scenarios in [`docs/POC-PLANS.md`](POC-PLANS.md#poc-a--popup-independent-execution) (recording tab/window focus requirements).

## M2 — Generation lifecycle research and official MCP capability matrix (POC B)

- [x] **M2.1 Official Stitch MCP matrix:** Tested `create_project`, `get_project`, `list_screens`, `list_design_systems`, `update_project`, `download_file`, `generate_screen_from_text`, `edit_screens`, and `generate_variants` on disposable V1 and `DESIGN_V2` projects (recorded in [`docs/MCP-CAPABILITIES.md`](MCP-CAPABILITIES.md)).
- [x] **M2.2 Observer & deterministic fixtures:** Implemented read-only `apps/extension/observer.js` covering generating, clarifying questions (`Asked N questions`), new `node_<id>` screens, text/edit reconciliation, quota/error alerts, and hidden/navigated tab interruption with 7 unit tests.
- [ ] **M2.3 Live Stitch lifecycle trace calibration:** Verify observer selectors against live `DESIGN_V2` generation runs in Chrome and refine confidence rules if Stitch DOM differs.

## M3 — Shared HTTP MCP gateway, protocol package, and durable jobs

- [x] **M3.1 Monorepo & protocol package:** Initialized Node 24 LTS pnpm workspace with `@stitch-orchestrator/protocol` (Zod schemas + typed `error-catalog.json`).
- [x] **M3.2 Durable SQLite store:** Implemented built-in `node:sqlite` WAL store for jobs, monotonic events, idempotency hashes, cooperative/uncertain locks, hashed credentials, and startup crash recovery.
- [x] **M3.3 Gateway core:** Implemented Fastify loopback server (`127.0.0.1:47831`), Host/Origin validation, Bearer auth (no query tokens), official MCP SDK Streamable HTTP `/mcp` (11 tools, no stdio), REST `/api/v1/*`, replayable SSE `/api/v1/events`, and authenticated `/ws`.
- [x] **M3.4 Extension gateway client:** Wired `gateway-client.js` and `coordinator.js` into `background.js` and `panel.js`.
- [x] **M3.5 Fault-injection & multi-agent suite:** Verified multi-agent official MCP SDK Streamable HTTP execution, mid-Send disconnect `submission_uncertain`, SQLite restart recovery, and security boundaries.

## M4 — CLI, deterministic init, and offline diagnostics

- [x] **M4.1 CLI daemon lifecycle:** Implemented `start`, `stop`, `restart`, `status`, `pair`, `unpair`, `jobs`, `locks`, `logs` in `@stitch-orchestrator/cli`.
- [x] **M4.2 Offline `doctor`:** Read-only offline-capable `doctor` verified against unreachable and live gateways.
- [x] **M4.3 Idempotent `init`:** Implemented dry-run preview and backup-protected `--apply` HTTP MCP registration preserving existing official Stitch MCP credentials.

## M5 — Extension UI enhancements and optional dashboard

- [x] **M5.1 Extension popup updates:** Added compact gateway status badge, pairing code form, remote opt-in toggle, kill switch & unpair, and dashboard link while preserving the v0.4.0 dark identity.
- [x] **M5.2 Optional gateway dashboard (`/`):** Implemented local-only authenticated operational dashboard served by the gateway with strict CSP and zero external CDNs.

## M6 — Shared orchestration skills and client plugins

- [x] **M6.1 Finalize 4 public skills:** Updated `stitch-init`, `stitch-doctor`, `stitch-orchestrate`, `stitch-manage` with implemented CLI commands and MCP tools (orchestration-only).
- [x] **M6.2 Thin plugin adapters:** Implemented `scripts/generate-plugins.mjs` generating `plugins/claude-code`, `plugins/antigravity`, and `plugins/codex` from shared `skills/` with CI `--check` drift gate.
- [ ] **M6.3 Clean client live install test:** Verify plugin/config loading directly inside live Claude Code, Codex, and Antigravity sessions with the running local gateway.

## M7 — Security, reliability, and performance validation

- [x] **M7.1 Security boundary suite:** Verified Host/Origin/auth/no-query-token/pairing-replay/revocation/project-scoping/CSP boundaries in automated gateway tests.
- [x] **M7.2 Performance benchmarks:** Implemented simulated-browser benchmark runner (`apps/gateway/src/bench.ts`) and recorded initial local measurements in `benchmarks/README.md`.
- [x] **M7.3 Monorepo CI & packaging:** Added `.github/workflows/ci.yml` and `scripts/package-extension.mjs` (checksummed staging).
- [ ] **M7.4 Soak, standalone RSS & supply-chain SBOM:** Measure standalone idle daemon RSS, longer soak runs, and generate release SBOM before M8.

## M8 — Public alpha readiness and release

Depends on: M7 passing + public-release security review.

- [ ] Switch local agent GitHub automation from broad personal `gh` credentials to a repository-scoped fine-grained PAT or GitHub App installation (`contents: write`, `pull_requests: write`, `issues: write` on `stitch-orchestrator` only).
- [ ] Enable public-repo GitHub controls immediately upon visibility flip (Secret Scanning, Push Protection, Private Vulnerability Reporting, Fork PR outside-collaborator approval, CodeQL, Dependency Review).
- [ ] Verify release packaging: extension ZIP + `SHA256SUMS.txt` draft release workflow, npm package ownership/install checks, compatibility matrix, and external-PR security test.

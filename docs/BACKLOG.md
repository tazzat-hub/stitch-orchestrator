# Implementation backlog

Actionable engineering backlog derived from [`docs/IMPLEMENTATION-PLAN.md`](IMPLEMENTATION-PLAN.md), [`docs/ARCHITECTURE.md`](ARCHITECTURE.md), [`docs/PROTOCOL.md`](PROTOCOL.md), [`docs/RECOVERY.md`](RECOVERY.md), [`docs/adr/0001-baseline-reconciliation-and-scope.md`](adr/0001-baseline-reconciliation-and-scope.md), and [`docs/adr/0002-localhost-auto-auth-and-one-click-pairing.md`](adr/0002-localhost-auto-auth-and-one-click-pairing.md).

## Pre-M1 — Preparation and security gates

- [x] Clone repository and verify toolchain, local v0.4.0 archive SHA-256, and existing skill.
- [x] Audit repository and organization GitHub settings (permissions, runners, secrets metadata, rulesets).
- [x] Sanitize and import v0.4.0 extension into `apps/extension/` with reproducible test script (46/46 passing).
- [x] Add read-only CI workflows for extension tests (`Extension tests`) and workflow security (`actionlint` + `zizmor`).
- [x] Apply repository `main` rulesets (`main-required-pr-and-ci` + `main-maintainer-review`), enable `dependabot_security_updates`, enable `delete_branch_on_merge`, disable `has_wiki`.
- [x] Merge `feat/m1-baseline-import` PR (#2) and add `Extension tests` + `Workflow security` to `main-required-pr-and-ci`.
- [x] Run manual `design-previews.yml` workflow dispatch on `main` (verified passing on `ubuntu-24.04`).
- [ ] Capture and PR 5 sanitized live v0.5.0 screenshots on a disposable Stitch project *(requires manual browser capture; see [`docs/RELEASE-READINESS.md`](RELEASE-READINESS.md))*.

## M1 — Baseline regression and POC A (popup-independent execution)

- [x] **M1.1 Live v0.4.0 regression:** Loaded `apps/extension` unpacked in Chrome; verified manual prepare, validation, and no-auto-submit on a disposable `DESIGN_V2` project.
- [x] **M1.2 Extract background coordinator:** Moved execution orchestration out of `panel.js` into MV3 service-worker `coordinator.js` with `chrome.storage.local` checkpoints and local per-project lock.
- [x] **M1.3 Offline manual regression:** Verified 67/67 unit and mocked tests (preserving all 46 v0.4.0 tests); manual popup remains functional offline.
- [x] **M1.4 Authenticated WS client:** Implemented opt-in loopback `gateway-client.js` with first-frame `hello` auth, 20s MV3 heartbeat, `chrome.alarms` watchdog, exponential backoff, 1-click localhost pairing, kill switch, and revocation.
- [x] **M1.5 Live Chrome POC A verification:** Verified from a clean slate in Chrome on a disposable `DESIGN_V2` project with popup closed: 1-click pairing, `focusMode: "never"` prepare, idempotency deduplication, `DRAFT_CONFLICT` guard, live `clearExistingDraft: true` submit, and reconnect after gateway restart.

## M2 — Generation lifecycle research and official MCP capability matrix (POC B)

- [x] **M2.1 Official Stitch MCP matrix:** Tested `create_project`, `get_project`, `list_screens`, `list_design_systems`, `update_project`, `download_file`, `generate_screen_from_text`, `edit_screens`, and `generate_variants` on disposable V1 and `DESIGN_V2` projects (recorded in [`docs/MCP-CAPABILITIES.md`](MCP-CAPABILITIES.md)).
- [x] **M2.2 Observer & deterministic fixtures:** Implemented read-only `apps/extension/observer.js` covering generating, clarifying questions (`Asked N questions`), new `node_<id>` screens, text/edit reconciliation, quota/error alerts, and hidden/navigated tab interruption with 7 unit tests.
- [x] **M2.3 Live Stitch lifecycle trace calibration:** Verified live `DESIGN_V2` generation runs in Chrome end-to-end: automatic `generation_observed` wakeup (~22–24s) with exact new canvas `node_<id>`, verified 1:1 against official `StitchMCP` `list_screens` (~15–25s eventual consistency), and clean `browser_reconcile_job` lock release.

## M3 — Shared HTTP MCP gateway, protocol package, and durable jobs

- [x] **M3.1 Monorepo & protocol package:** Initialized Node 24 LTS pnpm workspace with `@stitch-orchestrator/protocol` (Zod v4 schemas + typed `error-catalog.json`).
- [x] **M3.2 Durable SQLite store:** Implemented built-in `node:sqlite` WAL store for jobs, monotonic events, idempotency hashes, cooperative/uncertain locks, hashed credentials, and startup crash recovery.
- [x] **M3.3 Gateway core:** Implemented Fastify loopback server (`127.0.0.1:47831`), `/health` service identity (`service: "stitch-orchestrator"`), Host/Origin/narrow chrome-extension CORS, Bearer auth + loopback dashboard auto-session (`HttpOnly; SameSite=Strict` + `Sec-Fetch-Site` + `X-Stitch-CSRF`), official MCP SDK Streamable HTTP `/mcp` (11 tools, no stdio), REST `/api/v1/*`, replayable SSE `/api/v1/events`, and authenticated `/ws`.
- [x] **M3.4 Extension gateway client:** Wired `gateway-client.js` and `coordinator.js` into `background.js` and `panel.js`.
- [x] **M3.5 Fault-injection & multi-agent suite:** Verified multi-agent official MCP SDK Streamable HTTP execution, mid-Send disconnect `submission_uncertain`, SQLite restart recovery, and security boundaries.

## M4 — CLI, deterministic init, and offline diagnostics

- [x] **M4.1 CLI daemon lifecycle:** Implemented `start`, `stop`, `restart`, `status`, `pair`, `unpair`, `jobs`, `locks`, `logs` in `@stitch-orchestrator/cli` with `/health` service-identity port-conflict protection.
- [x] **M4.2 Offline `doctor`:** Read-only offline-capable `doctor` verified against unreachable, decoy-port, and live gateways.
- [x] **M4.3 Idempotent `init`:** Implemented dry-run preview and backup-protected `--apply` HTTP MCP registration preserving existing official Stitch MCP credentials.

## M5 — Extension UI enhancements and optional dashboard

- [x] **M5.1 Extension popup updates:** Added compact gateway status badge, 1-click localhost connect + manual pairing fallback, remote opt-in toggle, kill switch & unpair, and dashboard link while preserving the v0.4.0 dark identity.
- [x] **M5.2 Optional gateway dashboard (`/`):** Implemented local-only auto-unlocking loopback dashboard (Bearer fallback on LAN) with pending 1-click pairing approval banner, strict CSP, and zero external CDNs.

## M6 — Shared orchestration skills and client plugins

- [x] **M6.1 Finalize 4 public skills:** Updated `stitch-init`, `stitch-doctor`, `stitch-orchestrate`, `stitch-manage` with implemented CLI commands and MCP tools (orchestration-only).
- [x] **M6.2 Thin plugin adapters:** Implemented `scripts/generate-plugins.mjs` generating `plugins/claude-code`, `plugins/antigravity`, and `plugins/codex` from shared `skills/` with CI `--check` drift gate.
- [ ] **M6.3 Clean client live install test:** Verify plugin/config loading directly inside live Claude Code, Codex, and Antigravity sessions with the running local gateway.

## M7 — Security, reliability, and performance validation

- [x] **M7.1 Security boundary suite:** Verified Host/Origin/auth/no-query-token/pairing-replay/revocation/project-scoping/CSP/loopback-CSRF/1-click-pairing boundaries in automated gateway tests.
- [x] **M7.2 Performance benchmarks:** Implemented simulated-browser benchmark runner (`apps/gateway/src/bench.ts`) and recorded real local measurements in `benchmarks/README.md`.
- [x] **M7.3 Monorepo CI & packaging:** Added `.github/workflows/ci.yml` (enforced in `main-required-pr-and-ci`), `.github/workflows/release-artifacts.yml`, and deterministic extension + plugin ZIP packaging (`scripts/package-extension.mjs`).
- [x] **M7.4 Soak, standalone RSS & supply-chain SBOM:** Measured standalone idle daemon RSS (`98.4 MB`), 1,000-request burst, 5-cycle reconnect storm, and 15s 3-client soak (`apps/gateway/src/soak.ts`), added CycloneDX 1.5 SBOM + Apache-2.0-compatible license gate (`scripts/generate-sbom.mjs`), and enforced `pnpm audit --prod --audit-level=high` (`0` vulnerabilities).

## M8 — Public alpha readiness and release

Depends on: M7 passing + manual pre-public gates tracked in [`docs/RELEASE-READINESS.md`](RELEASE-READINESS.md).

- [ ] Switch local agent GitHub automation from broad personal `gh` credentials to a repository-scoped fine-grained PAT or GitHub App installation (`contents: write`, `pull_requests: write`, `issues: write` on `stitch-orchestrator` only).
- [ ] Capture and PR 5 sanitized live extension screenshots for `README.md`.
- [ ] Enable public-repo GitHub controls immediately upon visibility flip (Secret Scanning, Push Protection, Dependency Graph, Dependabot Alerts, Private Vulnerability Reporting, Fork PR outside-collaborator approval, CodeQL, Dependency Review).
- [ ] Verify release packaging, npm package ownership/install checks, live client installs (`M6.3`), and external-PR security enforcement before tagging the first public alpha.

## Post-alpha — Browser canvas inventory

- [ ] **Read-only screen inventory over the paired Chrome extension.** Accept a project ID and optional tab ID, and inspect an already-open authorized Stitch tab. Return observed screen titles, four-digit reference labels, and browser-observed IDs where available. Distinguish loading, partial inventory, and a confirmed empty canvas. If a reference is absent from a partial inventory, callers must treat its existence as unknown before generating a screen. Keep official Stitch MCP `list_screens` as the preferred inventory source and use the browser view when official MCP access is unavailable.

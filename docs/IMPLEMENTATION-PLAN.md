# Implementation plan

M0 covers scope, architecture, proposed contracts, skill drafts and test strategy. It does not include a working runtime.

## M1 — Baseline import and popup-independent execution
- Import exact v0.4.0 source from maintainer's archive/local workspace after privacy, license, assets and dependency audit. Remove private design project IDs from documentation, replace real project names in fixtures. Preserve behavior and record upstream archive digest and sanitization diff. Run the existing Node tests and a live manual smoke test.
- Extract execution coordinator from popup; preserve existing parser/editor validation. Send an authenticated command from a gateway test harness with the popup closed. Open or reuse the target project. Test manual mode offline, popup closure mid-job, lock conflicts and background/focus behavior.
- Acceptance: prepare and explicitly Send once in a disposable project, with no duplicate or accidental Send. Keep reproducible traces and test results. Document any focus requirement; do not use a hidden popup.

## M2 — Generation lifecycle
- Instrument real authenticated Stitch sessions; collect sanitized observations for generation start/terminal, new/edit/text-only, failure/quota, disconnect, reload, multiple tabs. Compare with official MCP inventory.
- Verify actual official MCP capabilities per client/project/version; record DESIGN_V2 gap evidence and supported alternatives. Establish observer confidence, false positives and uncertain-state behavior from evidence. Do not guess selectors or claim unverified outcomes.
- Acceptance: evidence-based lifecycle detection or explicitly documented unresolved states; no false completion in fixtures; safe no-resend across interruption. If this cannot be established, review scope before building the full gateway.

## M3 — Gateway, protocol and persistence
- TypeScript monorepo and pinned runtime, Fastify, MCP SDK HTTP only, authenticated WS, REST/SSE, schemas, durable SQLite jobs/events/idempotency/reservations, version negotiation, bounded waits/recovery. Shared engine local and gateway locks; official cooperation explicit.
- Acceptance: multiple agents, one gateway, popup closed, restart recovery, retry policy and security tests. Fault injection around Send intent. No unexpected mutation.

## M4 — CLI, init and doctor
- Singleton lifecycle, secure setup/pairing, capability detection, config backup/rollback, offline diagnostics, optional authorized same-host browser launch, documented user recovery.
- Acceptance: clean install/re-run/upgrade without duplicated official server or overwritten credentials; read-only doctor; unreachable gateway diagnosis.

## M5 — Interfaces
- Extend the popup and build the optional dashboard after data contracts stabilize. Render actual events and status, support revocation and safe recovery. No redesign before proof.
- Acceptance: popup/dashboard closed operation, accessible controls, honest state, local-only assets.

## M6 — Skills and plugins
- Refine four orchestration-only skills from drafts, generate three adapters from shared source, discover official capabilities, verify install/auth/HTTP/tool discovery and skill triggers in actual Claude Code, Codex and Antigravity versions. No design content.
- Acceptance: clean-client workflow with both MCPs and no conflict or duplicate registration.

## M7 — QA, performance and security
- Unit/property/integration/E2E, protocol, chaos/security, K6 and reproducible benchmarks. GitHub Actions reports, artifacts, history and measured badges. Live Stitch opt-in. Calibrate budgets and document hardware.
- Acceptance: all blocking tests pass; reproducible evidence, known limitations, no fabricated performance numbers, dependency/asset license audit.

## M8 — Public alpha
- Verified packages, extension release, docs, version matrix, checksums, troubleshooting, contribution workflow. New user can init, doctor, authorize browser job, observe completion, retrieve via official MCP. No requirement to open popup or dashboard.
- LAN/Docker/hosted agent integration later, after secure deployment tests. No stdio.

## Parallel work

Agree on contracts and M1/M2 evidence before splitting gateway/extension, independent QA/security/performance and plugin/interface work. Use separate worktrees and PR review. Do not edit shared files concurrently. Keep milestone status and evidence current; no arbitrary schedule or forced design rounds.

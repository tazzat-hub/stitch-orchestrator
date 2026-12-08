# Implementation plan

M0 (this foundation): product scope, architecture, proposed contracts, public skill drafts and test strategy. No runtime claimed.

## M1 — baseline import and popup-independent proof
- Import exact v0.4.0 source from maintainer's archive/local workspace after privacy, license, assets and dependency audit. Remove private design project IDs from documentation, replace real project names in fixtures. Preserve behavior and record upstream archive digest and sanitization diff. Run existing node tests and live manual smoke.
- Extract execution coordinator from popup; preserve existing parser/editor validation. Gateway test harness sends authenticated command while popup closed. Open/reuse project when absent. Prove manual mode offline, popup closure mid-job, conflict lock and background/focus behavior.
- Acceptance: one safe prepare/explicit Send in disposable project, no duplicate or accidental Send, reproducible trace and actual tests. If browser focus required, document; no hidden popup workaround.

## M2 — generation lifecycle proof (critical gate)
- Instrument real authenticated Stitch sessions; collect sanitized observations for generation start/terminal, new/edit/text-only, failure/quota, disconnect, reload, multiple tabs. Inventory correlation with official MCP.
- Verify actual official MCP capabilities per client/project/version; record DESIGN_V2 gap evidence and supported alternatives. Establish observer confidence, false-positive cases and uncertainty semantics. No speculative selectors or claims.
- Acceptance: evidence-based lifecycle detection or explicitly documented unresolved states; no false completion in fixtures; safe no-resend across interruption. If unavailable, stop and review scope before full build.

## M3 — gateway, protocol and durability
- TypeScript monorepo and pinned runtime, Fastify, MCP SDK HTTP only, authenticated WS, REST/SSE, schemas, durable SQLite jobs/events/idempotency/reservations, version negotiation, bounded waits/recovery. Shared engine local and gateway locks; official cooperation explicit.
- Acceptance: multiple agents, one gateway, popup closed, restart recovery, retry policy and security tests. Fault injection around Send intent. No unexpected mutation.

## M4 — CLI, init, doctor
- Singleton lifecycle, secure setup/pairing, capability detection, config backup/rollback, offline diagnostics, optional authorized same-host browser launch, documented user recovery.
- Acceptance: clean install/re-run/upgrade without duplicated official server or overwritten credentials; read-only doctor; unreachable gateway diagnosis.

## M5 — interfaces
- Small focused extension evolution and optional dashboard after data contracts stable. Real event/status rendering, revocation and safe recovery. No redesign required before proof.
- Acceptance: popup/dashboard closed operation, accessible controls, honest state, local-only assets.

## M6 — shared skills and plugins
- Refine four orchestration-only skills from drafts, generate three adapters from shared source, discover official capabilities, verify install/auth/HTTP/tool discovery and skill triggers in actual Claude Code, Codex and Antigravity versions. No design content.
- Acceptance: clean-client workflow with both MCPs and no conflict or duplicate registration.

## M7 — QA, performance and security
- Unit/property/integration/E2E, protocol, chaos/security, K6 and reproducible benchmarks. GitHub Actions reports, artifacts, history and measured badges. Live Stitch opt-in. Calibrate budgets and document hardware.
- Acceptance: all blocking tests pass; reproducible evidence, known limitations, no fabricated performance numbers, dependency/asset license audit.

## M8 — public alpha
- Verified packages, extension release, docs, version matrix, checksums, troubleshooting, contribution workflow. New user can init, doctor, authorize browser job, observe completion, retrieve via official MCP. No requirement to open popup or dashboard.
- LAN/Docker/hosted agent integration later, after secure deployment tests. No stdio.

Parallelism: first align contracts and M1/M2 evidence. Then gateway/extension owner, independent QA/security/performance owner, plugin/interface owner. Separate worktrees, PR review; no concurrent edits to same files. Keep milestone status and evidence current. No arbitrary schedule or forced design rounds.

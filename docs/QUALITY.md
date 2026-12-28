# Quality and performance

These are proposed budgets, not gateway measurements. Benchmark v0.4.0 separately on reproducible runners and preserve regression guarantees. Separate orchestration overhead from Google inference time.

## Proposed budgets

| Metric | Initial budget |
|---|---|
| Lightweight REST p95 | <10 ms |
| Lightweight MCP p95 (excluding browser) | <25 ms |
| Persisted acceptance p95 | <50 ms |
| Local event delivery p95 | <100 ms |
| Idle gateway RSS | <100 MB |
| Idle CPU | <1% of one logical CPU |
| Cold startup | <2 s |
| Completion detection after observable terminal signal | <1 s |
| Reconnect when endpoint reachable | p95 <5 s |
| Tested prompt preservation / exact reference resolution | 100% |
| Unsafe retry / duplicate Send in controlled tests | 0 |
| Unbounded operation waits | 0 |

Use scoped event observers, persistent connections, indexed SQLite transactions, project-aware cache invalidation, efficient serialization, compact responses and progressive skill loading. Measure missing-reference timeouts and repeated mentions before optimizing. Never cache stale chip identities or trade correctness for speed. Track stage timings, p50/p95/p99, throughput, errors, CPU/RSS, startup, reconnect and event recovery; bounded queues/backpressure. Optional Prometheus endpoint with low-cardinality non-private labels.

## Tests

Unit (Vitest), property-based (fast-check), API/WS/SQLite integration, official SDK MCP conformance, schema/compatibility fixtures, Playwright extension/dashboard, K6 HTTP/MCP/SSE workloads, microbenchmarks, security and fault injection. Test Windows/macOS/Linux support as claimed. Validate clean plugin installs in each actual agent; HTTP-only. Use mock Stitch in CI; real browser and Google generation opt-in, disposable project, no secrets for public PRs.

Required regression cases:

- Popup closed throughout, popup close/reopen mid-job, manual mode with gateway offline, missing tab and background/focus behavior.
- Wrong project/frame, ambiguous tab, exact/repeated/missing references, Unicode, blank lines, trailing newline, existing drafts and attachments.
- Manual versus remote lock, duplicate idempotency requests and multiple clients.
- Crash before/during/after Send, gateway termination, service-worker restart, Chrome close/reopen and expired auth.
- Disconnects, replay, event gaps/duplicates, stale events, late completion, quota and UI changes.
- Disk full, database corruption, incompatible protocol, authorization and revocation.

Assert no wrong Send, no blind retry, no false completion, no indefinite waits. Include recovery coverage per error code.

## Workload and reporting

| Workload | Proposed size |
|---|---|
| Idle | 60 minutes |
| Smoke | 1 client |
| Normal | 3 clients |
| Load | 10–50 simulated clients |
| Stress | 100–500 simulated clients |
| Burst | 1,000 lightweight requests |
| Soak | 8–24 hours |
| Prompt and mentions | Up to 100 KB and 100–500 mention occurrences in synthetic fixtures; validate limits |

Also test concurrent event subscribers and reconnect storms. Never stress Google. Capture commit, OS/CPU/runtime, runner, duration, warmup, repetitions, workload, tool versions, percentiles and variance. Benchmark comparable main/PR on equivalent runner, report raw results and artifact links. Proposed regression limits: p95 latency, throughput and RSS 10%; p99 and startup 15%. Calibrate for runner noise. No correctness or security regressions. Do not block a change on a noisy single measurement.

## CI

Run lint, type checks, unit/integration tests and performance smoke on PRs; full regression on the pull request into main; load/recovery nightly; live and soak tests manually; compatibility checks and measured reports for releases. Publish measured history via GitHub Pages and CI artifacts, README badges only real statuses. No fake coverage/performance values. Benchmark report format in benchmarks/README.md.

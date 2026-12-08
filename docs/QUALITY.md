# Quality and performance

All targets below are proposed budgets, not measured gateway results. Baseline v0.4.0 separately, preserving regression guarantees. Benchmark on reproducible runners; distinguish local overhead from Google inference time.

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

Optimize event-driven scoped observers, persistent connections, indexed SQLite transactions, cache invalidation tied to project changes, efficient serialization, compact responses and progressive skills. Benchmark existing missing-reference timeout and repeated mentions; correctness before speed, no caching stale chip identity. Track stage timings, p50/p95/p99, throughput, errors, CPU/RSS, startup, reconnect and event recovery; bounded queues/backpressure. Optional Prometheus endpoint with low-cardinality non-private labels.

## Test layers

Unit (Vitest), property-based (fast-check), API/WS/SQLite integration, official SDK MCP conformance, schema/compatibility fixtures, Playwright extension/dashboard, K6 HTTP/MCP/SSE workloads, microbenchmarks, security and fault injection. Test Windows/macOS/Linux support as claimed. Validate clean plugin installs in each actual agent; HTTP-only. Use mock Stitch in CI; real browser and Google generation opt-in, disposable project, no secrets for public PRs.

Required cases: popup closed from initiation through completion; close/reopen popup mid-job; manual gateway offline; no existing tab; focus/background behavior; wrong project/frame/ambiguous tab; exact/repeated/missing references; Unicode/blank lines/trailing newline; existing draft/attachments; manual vs remote lock; duplicate idempotency request; multiple clients; crash before/during/after Send; kill gateway; service worker restart; Chrome closed/reopened; expired auth; disconnect/replay/gaps/duplicates; stale events; late completion; quota; UI change; disk full/database corruption; incompatible protocol; authorization/revocation. Assert no wrong Send, no blind retry, no false completion, no indefinite waits. Include recovery coverage per error code.

## Workload and reporting

Idle 60 min; smoke 1 client; normal 3 clients; load 10–50 simulated clients; stress 100–500; burst 1000 lightweight requests; soak 8–24h; prompt up to 100KB and 100–500 mention occurrences in synthetic fixtures (limits to validate); concurrent event subscribers and reconnect storms. Never stress Google. Capture commit, OS/CPU/runtime, runner, duration, warmup, repetitions, workload, tool versions, percentiles and variance. Benchmark comparable main/PR on equivalent runner, report raw results and artifact links. Suggested regression gates p95/throughput/RSS 10%, p99/startup 15%, calibrated for noise; zero correctness/security regressions. Do not block on noisy single samples.

CI: PR lint/type/unit/integration and performance smoke; main full regression; nightly load/recovery; manual live/soak; release compatibility and measured results. Publish measured history via GitHub Pages and CI artifacts, README badges only real statuses. No fake coverage/performance values. Benchmark report format in benchmarks/README.md.

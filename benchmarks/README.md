# Benchmarks

Local simulated-browser benchmark runner: [`apps/gateway/src/bench.ts`](../apps/gateway/src/bench.ts).

Run reproducibly after building:

```bash
pnpm build && pnpm bench
```

## Latest recorded local measurement (synthetic browser executor)

- **Date:** 2026-12-09
- **Runtime:** Node.js `v25.9.0` (Windows x64, 16-core AMD Ryzen 7 7840HS)
- **Workload:** Simulated loopback WebSocket browser executor (never touches Google Stitch); 10 warmup + 100 REST `/health`, 5 warmup + 50 Streamable HTTP MCP `browser_get_status`, 50 persisted `browser_prepare_prompt` jobs with SQLite + WS round-trip.
- **Measured results:**
  - Cold gateway startup: `70 ms` (target `< 2,000 ms`)
  - Lightweight REST `/health`: p50 `0.40 ms`, p95 `0.87 ms`, p99 `1.08 ms` (target p95 `< 10 ms`)
  - Lightweight Streamable HTTP MCP: p50 `1.89 ms`, p95 `2.97 ms`, p99 `5.79 ms` (target p95 `< 25 ms`)
  - Persisted job + SQLite + simulated WS round-trip: p50 `2.78 ms`, p95 `5.64 ms`, p99 `8.24 ms` (target p95 `< 50 ms`)
  - Combined single-process RSS (gateway + MCP client + WS simulator): `167.07 MB` (standalone idle gateway RSS to be measured separately in CI/soak).

These are synthetic local orchestration-overhead measurements, not Google Stitch inference timings or multi-hour soak results. See [proposed workloads and budgets](../docs/QUALITY.md).

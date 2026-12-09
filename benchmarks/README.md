# Benchmarks

Local simulated-browser benchmark and soak runners (never touch Google Stitch):

- Microbenchmark & latency smoke: [`apps/gateway/src/bench.ts`](../apps/gateway/src/bench.ts) (`pnpm bench`)
- Standalone daemon RSS, 1,000-request burst, reconnect storm, and multi-client soak: [`apps/gateway/src/soak.ts`](../apps/gateway/src/soak.ts) (`pnpm soak -- --duration-sec=15`)

Run reproducibly after building:

```bash
pnpm build && pnpm bench && pnpm soak -- --duration-sec=15
```

## Latest recorded local measurements (synthetic browser executor)

- **Date:** 2026-12-09
- **Runtime:** Node.js `v25.9.0` (Windows x64, 16-core AMD Ryzen 7 7840HS), `zod` `4.6.7`, built-in `node:sqlite` (WAL mode)
- **Workload A — Latency smoke (`pnpm bench`):** Simulated loopback WebSocket browser executor; 10 warmup + 100 REST `/health`, 5 warmup + 50 Streamable HTTP MCP `browser_get_status`, 50 persisted `browser_prepare_prompt` jobs with SQLite + WS round-trip.
  - Combined single-process RSS (gateway + MCP client + WS simulator): `127.75 MB`
  - Lightweight REST `/health`: p50 `1.39 ms`, p95 `9.23 ms`, p99 `20.60 ms` (budget p95 `< 10 ms`)
  - Lightweight Streamable HTTP MCP: p50 `4.67 ms`, p95 `8.09 ms`, p99 `9.12 ms` (budget p95 `< 25 ms`)
  - Persisted job + SQLite + simulated WS round-trip: p50 `9.76 ms`, p95 `35.89 ms`, p99 `38.81 ms` (budget p95 `< 50 ms`)
- **Workload B — Standalone daemon RSS, burst, reconnect storm & 15s multi-client soak (`pnpm soak -- --duration-sec=15`):** Spawned standalone `apps/gateway/dist/bin.js` child process with file-backed SQLite DB in a temporary data directory.
  - Standalone cold daemon startup: `1,041.05 ms` (budget `< 2,000 ms`)
  - Standalone idle daemon RSS: `98.4 MB` (budget `< 100 MB`)
  - 1,000-request REST `/health` burst (20 concurrent workers): `2,141 req/s`, p50 `8.00 ms`, p95 `15.76 ms`, p99 `32.04 ms`, `0` errors
  - 5-cycle WebSocket reconnect storm: p50 `2.95 ms`, p95 `16.37 ms`, max `16.37 ms` (budget p95 `< 5,000 ms`)
  - 15-second 3-client concurrent MCP soak: `1,288` persisted SQLite + WS jobs (`~86 jobs/s`), p50 `13.58 ms`, p95 `164.02 ms` under saturated 3-client contention, `0` errors, `0` leaked locks, post-soak RSS `268.8 MB` (`+170.4 MB` peak under continuous SQLite WAL writes + stateless MCP allocations before major GC)

These are synthetic local orchestration-overhead measurements on a developer workstation, not Google Stitch inference timings or 8–24 hour production soak runs. See [proposed workloads and budgets](../docs/QUALITY.md).

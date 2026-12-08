# Architecture and decisions

Status: accepted product constraints and proposed implementation choices, not implemented runtime.

## Components

| Component | Responsibility |
|---|---|
| Official Stitch MCP | Inventory, assets, metadata, canvas mutations, generation/editing where supported |
| Shared skills | Initialization, diagnostics, provider selection, coordination and mechanical screen management |
| Plugins | Thin platform adapters for Claude Code, Codex, Antigravity; no bundled browser extension |
| Gateway | Single local Node.js process; HTTP MCP, REST, durable jobs, lock manager, event stream and authenticated browser connection |
| CLI | Deterministic setup, service lifecycle, configuration, pairing and offline diagnostics |
| Extension | MV3 coordinator, existing editor bridge/content scripts, target routing, native mentions, observer, local safety locks |
| Popup | Optional manual composer, settings, connection status; never execution owner |
| Dashboard | Optional operational view, served by gateway; no design editor |

Suggested stack: TypeScript, Node LTS, pnpm workspaces, Fastify, official MCP TypeScript SDK, ws, SQLite WAL, compiled validation, Pino, locally bundled lightweight dashboard, Vitest/fast-check/Playwright/K6. Confirm runtime/SDK versions and platform support before pinning. Preserve current JS extension behavior while migrating; no rewrite merely for language consistency.

## Provider policy

Discover installed official tools, project type, account access and capability evidence. Prefer official supported calls; use browser for DESIGN_V2 generation/editing gaps, native conversational context or native mentions where necessary. Document exact client/version/project type and observed error; never assume a universal V2 limitation. A documented V2 conversation API may not be available in a particular integration. Re-evaluate on capability changes. Decide provider before mutation; never fallback automatically on an uncertain timeout. Official reads can continue during a job but may be stale.

Coordinate official mutations using cooperative project reservation tools. A gateway cannot prevent clients from calling Google directly, or users editing Stitch manually. Detect unexpected inventory/target changes; never advertise global exclusive locking. No proxy in initial scope. Use project/account scope (verified workspace identity if available), not tab ID. When gateway is offline, local manual engine remains available; remote coordination is degraded and must not silently assume global locks.

## Browser execution

Move execution ownership from v0.4.0 popup to extension coordinator. Persist checkpoints; service worker may be terminated, so no in-memory-only truth. Content script and editor bridge perform native editor operations. Explicit tab, frame/document and project verification on every mutation. Open/reuse allowed project URL, deduplicate opens, handle no tabs or multiple matches. Focus only when needed and allowed; test background behavior. Manual and remote routes use same local lock and validation; popup closure does not cancel work. Browser must be running; optional local launcher only with explicit profile/permission, never arbitrary shell or remote launch across machines. Chrome 116 baseline subject to API requirements. Maintain WebSocket with lightweight heartbeat and backoff; no remote activity when disabled.

## Data boundaries

Gateway durable database: job state, event sequence, idempotency request hash, lock/uncertain reservations, observation evidence, timestamps and retention policy. Extension durable storage: paired identity, execution checkpoint and remote settings. Cross-process job identifiers stable. Scope credentials separately for agents, browser pairing and Google. Local project registry optional, never embed personal project IDs. Use platform application-data directories. Google credentials stay in their official client/browser auth mechanisms.

## Decisions

- One monorepo, independently distributed extension, gateway/CLI, plugins and standalone skills.
- HTTP MCP only; default 127.0.0.1:47831. No stdio fallback. If client cannot connect, declare unsupported and document remediation.
- Job acceptance separate from generation; bounded wait plus status/events for agents.
- Event-driven detection over fixed sleeps; evidence-driven observer, no invented selectors.
- Dashboard after validated backend contracts, existing dark extension identity retained.
- LAN optional; secure TLS/auth and explicit exposure; hosted ChatGPT integration deferred pending supported connectivity.

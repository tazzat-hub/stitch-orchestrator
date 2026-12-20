# Architecture and decisions

This document records product requirements and proposed implementation choices. The runtime is not implemented.

## Components

| Component | Responsibility |
|---|---|
| Official Stitch CLI (`@google/stitch`) | Primary direct path: inventory, assets, canvas node metadata, DESIGN_V2 generation/editing through the Stitch agent |
| Official Stitch MCP | Fallback: inventory, assets, metadata, classic (`PROJECT_DESIGN`) generation |
| Shared skills | Initialization, diagnostics, provider selection, coordination and mechanical screen management |
| Plugins | Client adapters for Claude Code, Codex, Antigravity; no bundled browser extension |
| Gateway | One local Node.js process for HTTP MCP, REST, durable jobs, locks, events and authenticated browser connections |
| CLI | Deterministic setup, service lifecycle, configuration, pairing and offline diagnostics |
| Extension | MV3 coordinator, existing editor bridge/content scripts, target routing, native mentions, observer, local safety locks |
| Popup | Optional manual composer, settings, connection status; never execution owner |
| Dashboard | Optional operational view, served by gateway; no design editor |

Suggested stack: TypeScript, Node LTS, pnpm workspaces, Fastify, official MCP TypeScript SDK, ws, SQLite WAL, compiled validation, Pino, locally bundled lightweight dashboard, Vitest/fast-check/Playwright/K6. Confirm runtime/SDK versions and platform support before pinning. Preserve working JavaScript extension behavior during migration. Do not rewrite it just for language consistency.

## Provider selection

Discover the installed official tools, project type, account access and supported operations. Use the official Stitch CLI first (ADR-0003): it covers inventory, metadata, assets and DESIGN_V2 generation, with plain-text `@node_<id>` references. Use the official MCP when the CLI is unavailable, and the browser when neither can perform the step or the user asks for it. Document exact client/version/project type and observed error; never assume a universal V2 limitation. A documented V2 conversation API may not be available in a particular integration. Re-evaluate on capability changes. Decide provider before mutation; never fallback automatically on an uncertain timeout. Official reads can continue during a job but may be stale.

## Coordination

Use cooperative project reservations for official mutations. A gateway cannot prevent clients from calling Google directly, or users editing Stitch manually. Detect unexpected inventory/target changes; never advertise global exclusive locking. No proxy in initial scope. Use project/account scope (verified workspace identity if available), not tab ID. When gateway is offline, local manual engine remains available; remote coordination is degraded and must not silently assume global locks.

## Browser execution

Move execution from the v0.4.0 popup to the extension coordinator. Persist checkpoints so service-worker termination does not erase execution state. Content script and editor bridge perform native editor operations across Stitch's two-origin project layout (`https://stitch.google.com/projects/*` and its companion editor iframe `https://app-companion-430619.appspot.com/projects/*`). Verify tab, frame/document and project for every mutation. Open or reuse an allowed project URL, deduplicate opens and handle missing or ambiguous tabs. Focus only when needed and allowed; test background behavior. Manual and remote routes use same local lock and validation; popup closure does not cancel work. Browser must be running; optional local launcher only with explicit profile/permission, never arbitrary shell or remote launch across machines. Chrome 116 baseline subject to API requirements. Maintain WebSocket with lightweight heartbeat and backoff; no remote activity when disabled.

## Storage and credentials

Gateway durable database: job state, event sequence, idempotency request hash, lock/uncertain reservations, observation evidence, timestamps and retention policy. Extension durable storage: paired identity, execution checkpoint and remote settings. Keep job identifiers stable across processes. Scope credentials separately for agents, browser pairing and Google. Local project registry optional, never embed personal project IDs. Use platform application-data directories. Google credentials stay in their official client/browser auth mechanisms.

## Decisions

- One monorepo, independently distributed extension, gateway/CLI, plugins and standalone skills.
- HTTP MCP only; default 127.0.0.1:27831. No stdio fallback. If client cannot connect, declare unsupported and document remediation.
- Job acceptance separate from generation; bounded wait plus status/events for agents.
- Observe events instead of relying on fixed sleeps. Derive selectors from evidence.
- Dashboard after validated backend contracts, existing dark extension identity retained.
- LAN optional; secure TLS/auth and explicit exposure; hosted ChatGPT integration deferred pending supported connectivity.

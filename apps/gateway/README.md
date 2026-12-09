# Gateway (`@tazzat/stitch-orchestrator-gateway`)

Local Node.js 24 LTS daemon serving Streamable HTTP MCP (`/mcp`), REST (`/api/v1/*`), replayable SSE (`/api/v1/events`), authenticated extension WebSocket (`/ws`), durable `node:sqlite` WAL storage, cooperative project reservations, and an optional local operational dashboard (`/`).

No stdio transport. Loopback (`127.0.0.1:47831`) by default with Host (anti-DNS-rebinding), Origin (anti-CSRF), and Bearer token enforcement.

## Commands

```bash
pnpm --filter @tazzat/stitch-orchestrator-gateway build
pnpm --filter @tazzat/stitch-orchestrator-gateway test
pnpm --filter @tazzat/stitch-orchestrator-gateway bench
```

Start directly or through the CLI (`stitch-orchestrator start`):

```bash
node apps/gateway/dist/bin.js
```

See [architecture](../../docs/ARCHITECTURE.md), [protocol](../../docs/PROTOCOL.md), and [security](../../SECURITY.md).

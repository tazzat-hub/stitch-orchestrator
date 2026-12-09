# Stitch Orchestrator

[![CI](https://github.com/Tazzat-Lab/stitch-orchestrator/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Tazzat-Lab/stitch-orchestrator/actions/workflows/ci.yml)
[![Extension tests](https://github.com/Tazzat-Lab/stitch-orchestrator/actions/workflows/extension-tests.yml/badge.svg?branch=main)](https://github.com/Tazzat-Lab/stitch-orchestrator/actions/workflows/extension-tests.yml)
[![Coverage: pending](https://img.shields.io/badge/coverage-pending-lightgrey)](docs/QUALITY.md)
[![MCP: HTTP](https://img.shields.io/badge/MCP-HTTP-blue)](docs/PROTOCOL.md)
[![Benchmarks: local](https://img.shields.io/badge/benchmarks-local%20synthetic-blue)](benchmarks/README.md)
[![Secret scan](https://github.com/Tazzat-Lab/stitch-orchestrator/actions/workflows/gitleaks.yml/badge.svg?branch=main)](https://github.com/Tazzat-Lab/stitch-orchestrator/actions/workflows/gitleaks.yml)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue)](LICENSE)

Stitch Orchestrator is a browser-backed bridge for Google Stitch. The goal is to let Claude Code, Codex and Antigravity submit prompts through Chrome when their official MCP connection cannot generate or edit DESIGN_V2 screens. The planned gateway uses HTTP MCP and an authenticated browser session. The project complements the official MCP and does not teach UI design.

## Project status

Alpha (in private development). Implemented and verified with 76 automated unit, mock, security, fault-injection, and Streamable HTTP MCP SDK tests:

- Chrome MV3 extension (`apps/extension/`, v0.5.0) with background coordinator, durable checkpoints, opt-in loopback WebSocket client, lifecycle observer, and manual offline popup.
- Shared protocol schemas and error catalog (`packages/protocol/`).
- Local Node 24 LTS gateway (`apps/gateway/`) with Fastify, official MCP SDK Streamable HTTP (`/mcp`, 11 tools), `node:sqlite` WAL store, authenticated `/ws`, replayable SSE, and optional local dashboard (`/`).
- Local CLI (`apps/cli/`) for daemon lifecycle, pairing, offline `doctor`, and idempotent `init`.
- Generated thin plugin adapters (`plugins/`) from shared orchestration-only `skills/`.

Live Chrome end-to-end pairing/POC verification on a disposable `DESIGN_V2` Stitch project, README runtime screenshots, and M8 public-release gates remain before public alpha.

## Intended workflow

1. Install the plugin for Claude Code, Codex or Antigravity.
2. Run the initialization skill to reuse or configure official Stitch MCP, install a shared local gateway, and pair the separately installed Chrome extension.
3. Run read-only diagnostics.
4. Use official MCP for supported operations. Route unsupported generation/editing to the browser executor before dispatch.
5. Track jobs by their persistent IDs, reconcile results and retrieve screen assets through the official MCP.

The extension popup is for manual prompt injection and local controls. Agents use Streamable HTTP MCP; neither popup nor dashboard must be open. Browser-backed execution still requires an available authenticated Chrome session. Remote execution is opt-in.

## Architecture

```mermaid
flowchart TD
  A[Claude Code / Codex / Antigravity] --> S[Shared orchestration skills]
  S --> O[Official Stitch MCP]
  S -->|Streamable HTTP| G[Local gateway]
  C[CLI / optional dashboard] --> G
  G <-->|Authenticated WebSocket| B[Chrome extension coordinator]
  P[Manual popup] --> B
  B --> T[Authenticated Stitch tab]
  O --> D[Stitch project]
  T --> D
```

## Development

Start with [AGENTS.md](AGENTS.md), [architecture](docs/ARCHITECTURE.md), [implementation plan](docs/IMPLEMENTATION-PLAN.md), [protocol](docs/PROTOCOL.md), [preparation checklist](docs/PREPARATION.md), [backlog](docs/BACKLOG.md), and [POC plans](docs/POC-PLANS.md). See [recovery](docs/RECOVERY.md), [security](SECURITY.md), [performance and testing](docs/QUALITY.md), [distribution](docs/DISTRIBUTION.md), and [interface requirements](docs/INTERFACES.md).

Next: verify live v0.4.0 regression on a disposable Stitch project, then test popup-independent execution (POC A) and observe real Stitch generation signals (POC B) before writing completion detection.

Publish performance reports and installation instructions after the corresponding features are implemented and tested. See [benchmark policy](benchmarks/README.md).

Licensed under Apache-2.0; check third-party asset and dependency licenses before import. Independent project; not affiliated with or endorsed by Google, Anthropic or OpenAI.

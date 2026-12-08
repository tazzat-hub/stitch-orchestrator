# Stitch Orchestrator

[![Build: pending](https://img.shields.io/badge/build-pending-lightgrey)](docs/IMPLEMENTATION-PLAN.md)
[![Tests: pending](https://img.shields.io/badge/tests-pending-lightgrey)](tests/README.md)
[![Coverage: pending](https://img.shields.io/badge/coverage-pending-lightgrey)](docs/QUALITY.md)
[![MCP: HTTP](https://img.shields.io/badge/MCP-HTTP-blue)](docs/PROTOCOL.md)
[![Benchmarks: pending](https://img.shields.io/badge/benchmarks-pending-lightgrey)](benchmarks/README.md)
[![Secret scan](https://github.com/Tazzat-Lab/stitch-orchestrator/actions/workflows/gitleaks.yml/badge.svg?branch=main)](https://github.com/Tazzat-Lab/stitch-orchestrator/actions/workflows/gitleaks.yml)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue)](LICENSE)

An unofficial, local-first orchestration bridge for Google Stitch. Its purpose is to bridge generation and editing capability gaps encountered with DESIGN_V2 projects in existing official MCP integrations, not to replace Google Stitch or teach UI design.

**Status: engineering foundation (pre-alpha).** The existing manual Chrome extension v0.4.0 is the migration baseline; its source has not yet been imported here. Gateway, CLI, remote execution, dashboard and agent plugins are planned, not yet installable. No gateway benchmark results exist yet.

## Intended workflow

1. Install the plugin for Claude Code, Codex or Antigravity.
2. Run the initialization skill to reuse or configure official Stitch MCP, install a shared local gateway, and pair the separately installed Chrome extension.
3. Run read-only diagnostics.
4. Use official MCP for supported operations. Route unsupported generation/editing to the browser executor before dispatch.
5. Receive durable job IDs, observe progress, reconcile results, and use official MCP to retrieve screen assets.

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

Start with [AGENTS.md](AGENTS.md), [architecture](docs/ARCHITECTURE.md), [implementation plan](docs/IMPLEMENTATION-PLAN.md) and [protocol](docs/PROTOCOL.md). See [recovery](docs/RECOVERY.md), [security](SECURITY.md), [performance and testing](docs/QUALITY.md), [distribution](docs/DISTRIBUTION.md), and [interface requirements](docs/INTERFACES.md).

The first implementation task is to import and audit the v0.4.0 extension, establish its regression baseline, then prove popup-independent execution and capture real generation lifecycle signals. Do not implement speculative completion selectors.

Performance reports and install instructions will be published only after corresponding implementations and tests exist. See [benchmark policy](benchmarks/README.md).

Licensed under Apache-2.0; check third-party asset and dependency licenses before import. Independent project; not affiliated with or endorsed by Google, Anthropic or OpenAI.

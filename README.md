# Stitch Orchestrator

[![CI](https://github.com/tazzat-hub/stitch-orchestrator/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/tazzat-hub/stitch-orchestrator/actions/workflows/ci.yml)
[![Extension tests](https://github.com/tazzat-hub/stitch-orchestrator/actions/workflows/extension-tests.yml/badge.svg?branch=main)](https://github.com/tazzat-hub/stitch-orchestrator/actions/workflows/extension-tests.yml)
[![Workflow security](https://github.com/tazzat-hub/stitch-orchestrator/actions/workflows/workflow-security.yml/badge.svg?branch=main)](https://github.com/tazzat-hub/stitch-orchestrator/actions/workflows/workflow-security.yml)
[![MCP: Streamable HTTP](https://img.shields.io/badge/MCP-Streamable%20HTTP-blue)](docs/PROTOCOL.md)
[![Benchmarks: local](https://img.shields.io/badge/benchmarks-local%20synthetic-blue)](benchmarks/README.md)
[![Secret scan](https://github.com/tazzat-hub/stitch-orchestrator/actions/workflows/gitleaks.yml/badge.svg?branch=main)](https://github.com/tazzat-hub/stitch-orchestrator/actions/workflows/gitleaks.yml)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue)](LICENSE)

![Stitch Orchestrator side panel with a prepared prompt and verified screen references](docs/store/screenshot-1.png)

<details>
<summary>More screenshots</summary>

| | |
| --- | --- |
| ![Side panel docked next to a Stitch project](docs/store/screenshot-2.png) | ![What the extension checks before you send](docs/store/screenshot-3.png) |
| ![Local gateway dashboard](docs/store/screenshot-4.png) | ![Prepared, held for review and stopped states](docs/store/screenshot-5.png) |

</details>

Try the [interactive demo](https://tazzat-hub.github.io/stitch-orchestrator/) built from the extension and dashboard sources.

Stitch Orchestrator is an open-source, browser-backed Streamable HTTP MCP bridge for Google Stitch. Its skills route agents to Google's official Stitch CLI (`@google/stitch`) first, which reads, renames, moves, exports and generates on `DESIGN_V2` canvases directly. When the CLI is unavailable, or a step needs the Stitch web UI, Claude Code, Codex, and Antigravity can prepare, submit, and monitor Stitch prompts through Chrome instead. The project complements the official Stitch tools and does not teach UI design.

## Project status

Current release: gateway, CLI, protocol and agent plugins 0.2.1, Chrome extension 0.6.1. Version 0.2.1 is the first release published to npm by the trusted-publishing workflow; version 0.2.0 made Google's official Stitch CLI the primary agent path, with the browser path as a fallback ([ADR-0003](docs/adr/0003-official-stitch-cli-primary.md)). Implemented and verified with **124 automated tests** (unit, mock, security, fault-injection, and official MCP SDK Streamable HTTP integration tests) plus live Chrome end-to-end runs on a disposable `DESIGN_V2` project:

- **Chrome MV3 extension (`apps/extension/`, v0.6.1):** background execution coordinator, durable checkpoints, opt-in loopback WebSocket client with 1-click localhost pairing, read-only Stitch lifecycle observer, and offline manual popup.
- **Shared protocol (`packages/protocol/`):** Zod v4 schemas and structured error/recovery catalog.
- **Local Node 24 LTS gateway (`apps/gateway/`):** Fastify loopback server (`127.0.0.1:27831`), official MCP SDK Streamable HTTP (`/mcp`, 11 tools, no stdio), built-in `node:sqlite` WAL store, authenticated `/ws`, replayable SSE, and auto-unlocking loopback operational dashboard (`/`).
- **Local CLI (`apps/cli/`):** daemon lifecycle (`start`/`stop`/`restart`/`status`), `/health` service-identity conflict detection, offline `doctor`, `pair`/`unpair`, and backup-protected idempotent `init`.
- **Shared skills & thin plugins (`skills/`, `plugins/`):** 4 orchestration-only skills compiled into `plugins/claude-code`, `plugins/antigravity`, and `plugins/codex` with CI drift enforcement.
- **Supply-chain & release integrity:** `pnpm audit --prod --audit-level=high` (`0` high/critical advisories), CycloneDX 1.5 SBOM + Apache-2.0-compatible license gate (`pnpm sbom`), deterministic extension/plugin ZIP packaging with `SHA256SUMS.txt` (`pnpm package:release`), and standalone daemon RSS/burst/soak checks (`pnpm soak`).

Remaining pre-public gates are tracked in [M8 release readiness](docs/RELEASE-READINESS.md) (sanitized live README screenshots, repo-scoped agent credentials, live client plugin install verification, and public-only GitHub security toggles).

## Quickstart

See the full [Getting Started guide](docs/GETTING-STARTED.md) for npm/source install, 1-click Chrome pairing, marketplace plugin installation, and troubleshooting.

1. **Start the shared local gateway** (one persistent daemon for all agents):
   ```bash
   stitch-orchestrator start          # after npm install -g @stitch-orchestrator/cli (or node apps/cli/dist/bin.js start)
   ```
2. **Pair the Chrome extension once:** Load the unpacked extension ZIP from GitHub Releases (or `apps/extension/`), open **Local gateway & pairing** in the popup, click **1-click connect (localhost)**, and click **Approve pairing** in the auto-unlocked dashboard (`http://127.0.0.1:27831/`).
3. **Connect your coding agents automatically:**
   ```bash
   stitch-orchestrator init           # dry-run preview
   stitch-orchestrator init --apply   # writes HTTP MCP URL + local bearer auth with timestamped backups
   ```
4. **Install orchestration skills via Marketplace (no ZIP download needed once public):**
   - **Claude Code:** `/plugin marketplace add tazzat-hub/stitch-orchestrator` -> `/plugin install stitch-orchestrator@tazzat-lab-stitch-orchestrator`
   - **Antigravity:** `agy plugin install https://github.com/tazzat-hub/stitch-orchestrator/tree/main/plugins/antigravity`
   - **Codex:** `npx codex-marketplace add tazzat-hub/stitch-orchestrator --plugins`
5. **Set up the official Stitch CLI (recommended):** `npm install -g @google/stitch`, then authenticate in your own terminal with `stitch login` (or set the `STITCH_API_KEY` environment variable; avoid passing keys on the command line).
6. **Verify:** Run `stitch-orchestrator doctor`; it reports the gateway, the browser connection and whether the Stitch CLI is installed and authenticated (`doctor_run` over MCP covers the gateway and browser only). Agents use the Stitch CLI for inventory, metadata, downloads and `DESIGN_V2` generation, and the browser path as a fallback.

The extension popup is for manual prompt preparation and local controls. Agents use Streamable HTTP MCP; neither popup nor dashboard needs to be open. Browser-backed execution requires an available authenticated Chrome session, and remote execution is opt-in.

## Architecture

```mermaid
flowchart TD
  A[Claude Code / Codex / Antigravity] --> S[Shared orchestration skills]
  S --> L[Official Stitch CLI]
  S -.->|fallback| O[Official Stitch MCP]
  S -->|Streamable HTTP| G[Local gateway]
  C[CLI / optional dashboard] --> G
  G <-->|Authenticated WebSocket| B[Chrome extension coordinator]
  P[Manual popup] --> B
  B --> T[Authenticated Stitch tab]
  L --> D[Stitch project]
  O --> D
  T --> D
```

## Development

The GitHub Pages workflow builds the demos from the current extension and dashboard sources. Run `node scripts/generate-pages-demos.mjs` with Node.js 24+ and serve `site/` with a local static server to preview them. The scenario data lives in `scripts/pages-demo-fixtures.mjs`. `pnpm store:screenshots` renders the README and Chrome Web Store images in `docs/store/` from those demos ([how](docs/CHROME-WEB-STORE.md#images)).

- Core docs: [AGENTS.md](AGENTS.md), [architecture](docs/ARCHITECTURE.md), [protocol](docs/PROTOCOL.md), [recovery](docs/RECOVERY.md), [security](SECURITY.md), [quality & performance](docs/QUALITY.md), [distribution](docs/DISTRIBUTION.md), [interfaces](docs/INTERFACES.md).
- Operational records: [backlog](docs/BACKLOG.md), [preparation](docs/PREPARATION.md), [MCP capabilities](docs/MCP-CAPABILITIES.md), [benchmarks](benchmarks/README.md), [release readiness](docs/RELEASE-READINESS.md), [ADR-0001](docs/adr/0001-baseline-reconciliation-and-scope.md), [ADR-0002](docs/adr/0002-localhost-auto-auth-and-one-click-pairing.md).

```bash
pnpm install --frozen-lockfile --ignore-scripts
pnpm build && pnpm typecheck && pnpm test
pnpm package:release
pnpm bench && pnpm soak -- --duration-sec=15
```

Licensed under Apache-2.0. Independent project; not affiliated with or endorsed by Google, Anthropic, or OpenAI.

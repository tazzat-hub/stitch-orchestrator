# ADR-0003: Official Stitch CLI as the primary path, browser and official MCP as fallbacks

- **Status:** Accepted (2026-12-21)
- **Date:** 2026-12-21
- **Context:** Google's official Stitch CLI (`@google/stitch`, observed at `0.14.2`) reads and writes Stitch Canvas (`DESIGN_V2`) projects directly, including generation through the Stitch agent. Stitch Orchestrator's browser path exists because the official Stitch MCP cannot generate or edit on `DESIGN_V2` (see [MCP-CAPABILITIES.md](../MCP-CAPABILITIES.md)).

## 1. Problem

Agents used the official Stitch MCP for inventory, metadata and downloads and the browser extension for every `DESIGN_V2` generation. The browser path needs an open, authenticated Chrome tab, a paired extension and editor automation, and each prompt goes through a draft, a native mention resolution and a Send. The CLI now performs the same operations without a browser.

## 2. Decision

1. Skills route agents to the official Stitch CLI first for inventory (`find nodes`, `find files`), canvas metadata (`set node`, `resize node`), downloads (`get file`) and `DESIGN_V2` generation or editing (`create conversation`, `create message --wait`).
2. Screen references in CLI prompts use plain-text `@node_<id>`, which the Stitch agent resolves. `@NNNN` label prefixes are mapped to exactly one node ID before sending; the `strict` missing-reference policy still stops on a missing or ambiguous match.
3. The browser path stays, unchanged, as a fallback: when the CLI is not installed or not authenticated, when the user asks for the browser, or when a step needs the Stitch web UI.
4. The official Stitch MCP stays as a fallback for inventory and metadata when the CLI is unavailable, and for classic `PROJECT_DESIGN` generation.
5. `stitch-orchestrator doctor` reports the CLI (installed, version, authenticated, auth method) from `stitch --version` and `stitch status --json` only. The check is advisory: it adds a next action and never changes `ok`. No credential is read or stored.
6. The CLI is invoked as a shell tool. Its stdio MCP server (`stitch mcp start`) is not adopted, consistent with the Streamable-HTTP-only rule for this project's gateway.

## 3. Unchanged rules

- Decide the provider before a mutation; never fall back automatically after an ambiguous or timed-out mutation. A CLI turn that times out keeps running: check `get conversation` and the canvas inventory, never resend.
- Cooperative locks (`project_acquire_lock`) cover CLI writes too, and still cannot technically block direct CLI, MCP or manual edits.
- No credentials in chat, logs, fixtures or Git. Authentication happens in the user's own terminal (`stitch login`).

## 4. Consequences

- Faster, browser-free generation and canvas edits for agents with the CLI installed.
- The extension remains the only path for users without CLI access and for web-UI-only steps; its tests and release process are unaffected.
- CLI behavior is integration-specific. Re-probe and update the capability matrix when the CLI version changes.

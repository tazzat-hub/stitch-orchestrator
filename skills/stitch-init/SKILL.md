---
name: stitch-init
description: Initialize Stitch Orchestrator, set up the official Stitch CLI (or reuse official Stitch MCP), connect the HTTP gateway, pair the extension and verify setup.
---

# Initialization

Set up Stitch Orchestrator alongside Google's official Stitch CLI without duplicating servers or exposing credentials in chat.

1. **Inspect current setup (read-only):** run `stitch-orchestrator doctor --json` to detect Node 24 LTS or newer, the official Stitch CLI (`stitchCli`: installed, version, authenticated), any existing local gateway, and existing official Stitch MCP registrations across Claude Code, Codex and Antigravity.
2. **Set up the official Stitch CLI:** if it is missing, install it with `npm install -g @google/stitch` after user confirmation. If it is not authenticated, ask the user to run `stitch login` in their own terminal or set the `STITCH_API_KEY` environment variable (avoid passing keys on the command line, where shell history keeps them); never ask for API keys or cookies in conversation and never print stored credentials. Verify with `stitch status --json` (`authenticated: true`) and a read-only `stitch find projects --limit 5 --json`.
3. **Keep official Stitch MCP optional:** keep any existing official Stitch MCP registration and credentials intact. It is a fallback; do not add it if the CLI works.
4. **Start or reuse the shared local gateway:** run `stitch-orchestrator start` to launch one persistent loopback Streamable HTTP daemon (`http://127.0.0.1:27831/mcp`). Never configure stdio adapters or per-agent daemons.
5. **Register Streamable HTTP MCP safely:** run `stitch-orchestrator init` first for a dry-run preview, then `stitch-orchestrator init --apply` (which creates timestamped backups before editing client config) after user confirmation.
6. **Install and pair the Chrome extension (browser fallback):** load the unpacked extension from `apps/extension/` (or a verified GitHub Release ZIP), open the popup's **Local gateway & pairing** section, and click **1-click connect (localhost)** (approving once in the auto-unlocked local dashboard), or use `stitch-orchestrator pair` to paste a manual one-time code for CLI/LAN setups.
7. **Verify read-only:** run `stitch-orchestrator doctor` and call `doctor_run` over MCP. Report verified, unknown and missing components.

Never generate or mutate a Stitch project during initialization without explicit separate user authorization.

---
name: stitch-init
description: Initialize Stitch Orchestrator, reuse or configure official Stitch MCP, connect the HTTP gateway, pair the extension and verify setup.
---

# Initialization

Set up Stitch Orchestrator alongside official Stitch MCP without duplicating servers or exposing credentials in chat.

1. **Inspect current setup (read-only):** run `stitch-orchestrator doctor --json` to detect Node 24 LTS, any existing local gateway, and existing official Stitch MCP registrations across Claude Code, Codex, and Antigravity.
2. **Reuse official Stitch MCP:** keep existing official Stitch MCP credentials and registration intact. If official Stitch MCP is missing, guide the user through the official Stitch authentication flow outside agent chat; never ask for API keys or cookies in conversation.
3. **Start or reuse the shared local gateway:** run `stitch-orchestrator start` to launch one persistent loopback Streamable HTTP daemon (`http://127.0.0.1:27831/mcp`). Never configure stdio adapters or per-agent daemons.
4. **Register Streamable HTTP MCP safely:** run `stitch-orchestrator init` first for a dry-run preview, then `stitch-orchestrator init --apply` (which creates timestamped backups before editing client config) after user confirmation.
5. **Install and pair the Chrome extension:** load the unpacked extension from `apps/extension/` (or a verified GitHub Release ZIP), open the popup's **Local gateway & pairing** section, and click **1-click connect (localhost)** (approving once in the auto-unlocked local dashboard) — or use `stitch-orchestrator pair` to paste a manual one-time code for CLI/LAN setups.
6. **Verify read-only:** run `stitch-orchestrator doctor` and call `doctor_run` over MCP. Report verified, unknown, and missing components.

Never generate or mutate a Stitch project during initialization without explicit separate user authorization.

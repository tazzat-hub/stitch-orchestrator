---
name: stitch-init
description: Initialize Stitch Orchestrator, reuse or configure official Stitch MCP, connect the HTTP gateway, pair the extension and verify setup.
---

# Initialization

The CLI and adapters may not exist yet. Check installed versions and available tools; do not invent commands or claim successful setup without verification.

1. Detect the client, runtime, existing official Stitch MCP and Orchestrator endpoint.
2. Reuse the official server without replacing credentials or duplicating registration. If authentication is missing, guide the official API key or OAuth flow. Never request secrets in chat.
3. Use the deterministic CLI when implemented. Confirm configuration changes and provide backup and rollback.
4. Connect to the shared daemon over Streamable HTTP only.
5. Guide separate extension installation from a verified GitHub release. Pair securely and enable remote execution only with consent.
6. Run read-only doctor checks. Report verified, unknown and missing components and what to do next.

Never generate or mutate a project during init without separate explicit authorization.

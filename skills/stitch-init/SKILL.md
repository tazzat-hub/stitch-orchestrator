---
name: stitch-init
description: Initialize Stitch Orchestrator, reuse or configure official Stitch MCP, connect the HTTP gateway, pair the extension and verify setup.
---
# Initialization

This is a pre-alpha workflow specification; CLI and adapters may not exist yet. Check installed version and available tools first, do not invent commands or claim setup succeeded.

Discover the client, runtime, existing official Stitch MCP and Orchestrator endpoint. Reuse existing official server without overwriting credentials or duplicate registration. For missing official auth, guide the supported official key/OAuth process; never request secrets in chat. Use deterministic CLI when implemented, confirm configuration changes and backup/rollback. Connect the one shared daemon via Streamable HTTP only. Guide separate extension installation from verified GitHub release, pair securely and enable remote execution only with consent. Run read-only doctor checks, report verified/unknown/missing components and actionable next steps. Never generate or mutate a project during init without explicit separate authorization.

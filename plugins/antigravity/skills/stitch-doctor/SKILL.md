---
name: stitch-doctor
description: Diagnose Stitch Orchestrator and official MCP connectivity, version compatibility, browser availability and recoverable failures without changing configuration.
---

# Diagnostics

Read-only diagnostics for Stitch Orchestrator and official Stitch MCP. Never change configuration, pair credentials, or mutate projects during diagnostics.

1. **If MCP is reachable:** call `doctor_run` and `browser_get_status` (`includeOpenProjects: true`) to inspect gateway version, protocol compatibility, connected Chrome sessions, and active or uncertain project locks.
2. **If MCP is unreachable:** run `stitch-orchestrator doctor --json` from the shell — the CLI diagnoses an offline gateway independently without relying on MCP.
3. **Check official Stitch MCP from your own client:** the local gateway does not hold Google credentials; verify official Stitch MCP directly with a read-only `list_projects` or `get_project` call.
4. **Report accurately:** distinguish a disconnected browser extension from a confirmed closed Chrome process. Surface structured error codes (`GATEWAY_UNAVAILABLE`, `BROWSER_UNREACHABLE`, `PAIRING_REQUIRED`, `SUBMISSION_UNCERTAIN`, `PROJECT_LOCKED`) and the exact next safe action from `docs/RECOVERY.md`.

Never retry uncertain mutations during diagnostics.

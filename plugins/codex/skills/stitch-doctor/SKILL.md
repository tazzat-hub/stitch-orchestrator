---
name: stitch-doctor
description: Diagnose Stitch Orchestrator, the official Stitch CLI and official MCP connectivity, version compatibility, browser availability and recoverable failures without changing configuration.
---

# Diagnostics

Read-only diagnostics for Stitch Orchestrator, Google's official Stitch CLI and official Stitch MCP. Never change configuration, pair credentials, or mutate projects during diagnostics.

1. **If MCP is reachable:** call `doctor_run` and `browser_get_status` (`includeOpenProjects: true`) to inspect gateway version, protocol compatibility, connected Chrome sessions, and active or uncertain project locks.
2. **If MCP is unreachable:** run `stitch-orchestrator doctor --json` from the shell. The CLI diagnoses an offline gateway independently without relying on MCP, and its `stitchCli` field reports whether the official Stitch CLI is installed and authenticated.
3. **Check the official Stitch CLI directly:** `stitch status --json` reports `authenticated`, `authMethod` and `experiments.canvas` (Canvas commands enabled) with the key masked; `verified: false` only means no API call was made. Confirm connectivity with a read-only `stitch find projects --limit 5 --json`. Never print stored credentials.
4. **Check official Stitch MCP only when it is in use:** the local gateway does not hold Google credentials; verify official Stitch MCP from your own client with a read-only `list_projects` or `get_project` call.
5. **Report accurately:** distinguish a disconnected browser extension from a confirmed closed Chrome process, and a missing Stitch CLI from an unauthenticated one. Surface structured error codes (`GATEWAY_UNAVAILABLE`, `BROWSER_UNREACHABLE`, `PAIRING_REQUIRED`, `SUBMISSION_UNCERTAIN`, `PROJECT_LOCKED`) and the exact next safe action from `docs/RECOVERY.md`.

Never retry uncertain mutations during diagnostics.

# CLI (`@stitch-orchestrator/cli`)

Deterministic local CLI for daemon lifecycle, pairing, offline diagnostics, and idempotent client HTTP MCP registration.

## Commands

```bash
node apps/cli/dist/bin.js status
node apps/cli/dist/bin.js doctor --json
node apps/cli/dist/bin.js start
node apps/cli/dist/bin.js pair
node apps/cli/dist/bin.js unpair
node apps/cli/dist/bin.js jobs
node apps/cli/dist/bin.js locks
node apps/cli/dist/bin.js init          # dry-run preview
node apps/cli/dist/bin.js init --apply  # backup + register http://127.0.0.1:27831/mcp
node apps/cli/dist/bin.js update        # check npm for newer CLI/gateway version
node apps/cli/dist/bin.js update --apply # install latest npm CLI and restart local gateway
node apps/cli/dist/bin.js stop
```

`doctor` diagnoses an offline or unreachable gateway independently without calling MCP and performs a non-blocking update check against npm (pass `--no-update-check` or set `STITCH_ORCHESTRATOR_NO_UPDATE_CHECK=1` to stay strictly offline). `init` preserves existing official Stitch MCP servers and credentials.

See [distribution and setup](../../docs/DISTRIBUTION.md).

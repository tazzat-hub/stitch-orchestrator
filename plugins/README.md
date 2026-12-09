# Agent plugins

Generated thin adapters for **Claude Code**, **Codex**, and **Antigravity** from the single shared [`skills/`](../skills/) directory. Do not edit generated skill copies by hand — edit `skills/<name>/SKILL.md` and rerun:

```bash
pnpm plugins:build
```

Verify zero drift in CI:

```bash
node scripts/generate-plugins.mjs --check
```

## Adapters

- `plugins/claude-code/` — `.claude-plugin/plugin.json`, `.mcp.json` (Streamable HTTP only), and generated `skills/`.
- `plugins/antigravity/` — `plugin.json`, `mcp_config.json` (Streamable HTTP only), and generated `skills/`.
- `plugins/codex/` — `codex-mcp.snippet.toml` (`[mcp_servers.stitch-orchestrator]`, Streamable HTTP only) and generated `skills/`.

None of these adapters bundle the Chrome extension, add stdio transport, or duplicate your existing official Stitch MCP registration.

# Distribution and setup

One public monorepo. Separate GitHub Release extension ZIP (Chrome Web Store later); no extension binary inside agent plugins. npm gateway/CLI optional Docker later. Shared portable Agent Skills, generated thin client adapters. All agents connect to same persistent Streamable HTTP daemon. No stdio. Verify actual client manifest formats and authentication mechanisms using current official docs and clean installs; do not publish speculative config as installable. Target Claude Code, Codex, Antigravity; unsupported HTTP client versions must receive clear diagnostics, not stdio fallback.

## Init and doctor

Init discovers OS/runtime/client, existing gateway and official MCP registrations; preserve and reuse existing official configuration, do not replace keys or add duplicate server. Discover tools/capabilities with read-only test. If absent guide official API key/OAuth setup via official interface and secure credential entry outside chat. Install pinned verified gateway/CLI, start or reuse singleton, register HTTP endpoint with secure credential reference, guide separately downloading/installing extension, pair using expiring code, optional local project registry, read-only verification. Idempotent configuration, consent for writes, preview diff, backup/rollback. No automatic billable or project mutation. Report partial readiness; official-only workflows remain possible.

Doctor runs read-only: runtime, daemon/service, loopback/network, auth, protocol, browser pairing/session, project access, official and local MCP capabilities, duplicate registrations, plugin/skill version and lock storage. CLI works if gateway offline; agent checks official MCP from its own client (gateway need not hold official credentials). Separate explicit smoke test for live generation. Error remediation via catalog.

Proposed commands: init, doctor, start, stop, restart, status, pair, unpair, projects list, jobs list, logs, update, uninstall. Commands not implemented yet. Use platform application-data directory and OS secret storage; local config, project registry, database/logs/exports ignored. No private values in examples. Support skills-only, manual extension-only, and full plugin installation.

## Release policy

Independent component versions (extension migration 0.5.x; gateway/CLI/plugins first 0.1.x; protocol v1) with compatibility matrix. Build extension ZIP, per-client plugin archives, checksums and release manifest; publish npm only after package ownership and install tests. Preserve Apache-2.0 license, audit dependencies/assets, unofficial disclaimer. CI should validate skills, manifest and packaging against real client versions, clean install/upgrade/uninstall. Do not publish until release gates in IMPLEMENTATION-PLAN.md pass.

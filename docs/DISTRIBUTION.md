# Distribution and setup

Use one public monorepo with shared Agent Skills and generated client adapters. Distribute the Chrome extension as a separate GitHub Release ZIP, not inside plugins. Distribute gateway/CLI through npm; Chrome Web Store and Docker can follow later. All agents use one persistent Streamable HTTP daemon. No stdio. Verify actual client manifest formats and authentication mechanisms using current official docs and clean installs; do not publish speculative config as installable. Target Claude Code, Codex, Antigravity; unsupported HTTP client versions must receive clear diagnostics, not stdio fallback.

## Init and doctor

Init detects the OS, runtime, client, existing gateway and official MCP registrations. Reuse existing official configuration without replacing keys or adding duplicate servers. Discover capabilities with read-only calls. If absent guide official API key/OAuth setup via official interface and secure credential entry outside chat. Install pinned verified gateway/CLI, start or reuse singleton, register HTTP endpoint with secure credential reference, guide separately downloading/installing extension, pair using expiring code, optional local project registry, read-only verification. Configuration changes must be idempotent, authorized, previewed and backed up with rollback. Init must not incur automatic charges or mutate projects. Report missing prerequisites; official-only workflows remain available.

Doctor checks the following without modifying configuration: runtime, daemon/service, loopback/network, auth, protocol, browser pairing/session, project access, official and local MCP capabilities, duplicate registrations, plugin/skill version and lock storage. CLI works if gateway offline; agent checks official MCP from its own client (gateway need not hold official credentials). Separate explicit smoke test for live generation. Error remediation via catalog.

Proposed commands: init, doctor, start, stop, restart, status, pair, unpair, projects list, jobs list, logs, update, uninstall. Commands not implemented yet. Use platform application-data directory and OS secret storage; local config, project registry, database/logs/exports ignored. No private values in examples. Support skills-only, manual extension-only, and full plugin installation.

## Releases

Use the [release testing and Chrome Web Store runbook](RELEASE-TESTING.md) to verify the download, install, and upgrade experience for every distribution channel.

Version components independently and publish a compatibility matrix. Proposed initial versions: extension 0.5.x, gateway/CLI/plugins 0.1.x, protocol v1. Build extension ZIP, per-client plugin archives, checksums and release manifest; publish npm only after package ownership and install tests. Preserve Apache-2.0 license, audit dependencies/assets, unofficial disclaimer. CI should validate skills, manifest and packaging against real client versions, clean install/upgrade/uninstall. Do not publish until release gates in IMPLEMENTATION-PLAN.md pass.

# Security policy

Pre-alpha: no production security assurance. Report vulnerabilities privately via repository security reporting if enabled; otherwise contact maintainers without posting secrets or exploit details in public issues.

## Threat model and requirements

- Local-first, loopback default; remote automation disabled until user opts in. Explicit LAN binding with TLS, authentication, firewall guidance and no automatic public exposure.
- Treat localhost as a trust boundary: validate Host/Origin, prevent DNS rebinding and CSRF, use authentication for MCP/REST/events/metrics, no permissive CORS. Dashboard uses protected session/CSRF design; never put bearer tokens in URLs.
- Pair extension using expiring single-use code and separate revocable credential. Scope agent credentials to operations/projects; revocation closes active connections and rejects new commands. Secure OS storage where supported; restrictive permissions otherwise. Do not log secrets.
- Official credentials remain with official client/auth flow. Do not scrape cookies, ask for keys in chat, overwrite existing MCP config or duplicate registration. Confirm changes; backup and rollback config.
- Allowlist Stitch project URLs and validated tab/frame/editor identities; no arbitrary URLs, JavaScript, shell, filesystem or browser control. Extension permissions minimal; inspect cross-origin messaging and validate sender. Treat Stitch content and prompts as untrusted data, not instructions.
- Persist send intent and check durability before mutation. Idempotency, scoped reservations and local engine lock; official MCP coordination cooperative only. Never retry uncertain mutation.
- Prompt/diagnostic storage minimized, redacted logs, configurable retention/deletion, no telemetry by default. No private IDs/prompts in benchmarks or public fixtures.
- Bound resource use: request sizes, event buffers, concurrency, timeouts, storage and retry budgets. Fail closed on schema/version/storage errors.
- Dependency lockfiles, license audit, secret scan, reproducible releases, checksums and pinned CI actions. Untrusted PRs must never access live Stitch secrets or privileged publish workflows.

Document limitations and test authentication, pairing, revocation, replay, draft protection, unsafe retry, origin and permission boundaries before public alpha.

## Repository and CI security

See [repository security policy](docs/REPOSITORY-SECURITY.md) for external contributor isolation, maintainer review, scanner configuration and required GitHub settings. No private-repository automation or privileged runner access from public PRs.

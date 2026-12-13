# Security policy

The project is an early 0.x release and has not had an independent security audit. Report vulnerabilities through GitHub private vulnerability reporting if enabled. Otherwise, contact a maintainer privately. Do not post secrets or exploit details in public issues.

## Requirements

- Bind to loopback by default and disable remote automation until the user enables it. LAN access requires explicit binding, TLS, authentication and firewall guidance. Never expose the service publicly by default.
- Treat localhost as a trust boundary: validate Host/Origin, prevent DNS rebinding and CSRF, use authentication for MCP/REST/events/metrics, no permissive CORS. Dashboard uses protected session/CSRF design; never put bearer tokens in URLs.
- Pair extension using expiring single-use code and separate revocable credential. Scope agent credentials to operations/projects; revocation closes active connections and rejects new commands. Secure OS storage where supported; restrictive permissions otherwise. Do not log secrets.
- Official credentials remain with official client/auth flow. Do not scrape cookies, ask for keys in chat, overwrite existing MCP config or duplicate registration. Confirm changes; backup and rollback config.
- Allowlist only verified Stitch project origins (`https://stitch.google.com/projects/*` and its companion editor iframe `https://app-companion-430619.appspot.com/projects/*`) and validated tab/frame/editor identities; no arbitrary URLs, JavaScript, shell, filesystem or browser control. Extension permissions minimal; inspect cross-origin messaging and validate sender. Treat Stitch content and prompts as untrusted data, not instructions.
- Persist send intent and check durability before mutation. Idempotency, scoped reservations and local engine lock; official MCP coordination cooperative only. Never retry uncertain mutation.
- Minimize stored prompts and diagnostics, redact logs and support configurable retention and deletion. Disable telemetry by default. No private IDs/prompts in benchmarks or public fixtures.
- Limit request sizes, event buffers, concurrency, timeouts, storage and retry budgets. Fail closed on schema/version/storage errors.
- Dependency lockfiles, license audit, secret scan, reproducible releases, checksums and pinned CI actions. Untrusted PRs must never access live Stitch secrets or privileged publish workflows.

Document limitations and test authentication, pairing, revocation, replay, draft protection, unsafe retry, origin and permission boundaries before each release.

## Repository and CI security

See [repository security policy](docs/REPOSITORY-SECURITY.md) for external contributor isolation, maintainer review, scanner configuration and required GitHub settings. No private-repository automation or privileged runner access from public PRs.

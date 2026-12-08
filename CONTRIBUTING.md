# Contributing

Read AGENTS.md and the implementation plan. Contributions must address orchestration, not design guidance. Open an issue with reproduction, affected client/extension/gateway versions, expected vs observed result, sanitized trace and proposed test. Never attach Google credentials, real prompts, personal project IDs or sensitive screenshots.

Use small branches/PRs with tests and documentation. Record provider capability evidence and distinguish mocked from live tests. For state/protocol changes update schemas, error catalog, compatibility notes and fault-injection cases. Preserve prompt correctness and safe failure semantics before optimizing. No live generation in ordinary CI; explicitly authorize disposable-project tests. No published benchmarks without raw reproducible measurements. Follow SECURITY.md for vulnerabilities.

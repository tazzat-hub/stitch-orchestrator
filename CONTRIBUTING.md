# Contributing

Read [AGENTS.md](AGENTS.md) and the [implementation plan](docs/IMPLEMENTATION-PLAN.md). Contributions should address orchestration rather than design guidance.

For bug reports, include reproduction steps, affected client/extension/gateway versions, expected and observed behavior, a sanitized trace and a suggested regression test. Never attach Google credentials, real prompts, personal project IDs or sensitive screenshots.

Keep PRs small and include tests and documentation. Record evidence for provider capabilities and distinguish mocked tests from live tests. Changes to state or protocol require updates to schemas, the error catalog, compatibility notes and fault-injection tests. Preserve prompt correctness and safe failure semantics before optimizing. No live generation in ordinary CI; explicitly authorize disposable-project tests. Publish benchmarks with raw, reproducible measurements. Report vulnerabilities through [SECURITY.md](SECURITY.md).

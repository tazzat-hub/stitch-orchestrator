# Contributing

Read [AGENTS.md](AGENTS.md) and the [implementation plan](docs/IMPLEMENTATION-PLAN.md). Contributions should address orchestration rather than design guidance.

## Branches

```
feature branch ──PR (squash)──▶ stage ──PR (merge commit)──▶ main ──▶ v* tag (admin) ──▶ release
```

- Start every branch from `stage` and open the pull request into `stage`. Dependabot does the same.
- `main` accepts pull requests only from `stage`; the `flow` CI job fails any other. Merge `stage` into `main` with **Create a merge commit**, never squash, so the two branches keep the same history.
- Every pull request needs the maintainer's approval (code owner). Only admins merge into `stage` and `main`, create `v*` tags and run Store publishing; GitHub Pages deploys from `main`.
- The rules live as JSON in [`.github/rulesets/`](.github/rulesets/); see [Repository security](docs/REPOSITORY-SECURITY.md#branch-rules).

## Reports and pull requests

For bug reports, include reproduction steps, affected client/extension/gateway versions, expected and observed behavior, a sanitized trace and a suggested regression test. Never attach Google credentials, real prompts, personal project IDs or sensitive screenshots.

Keep PRs small and include tests and documentation. Record evidence for provider capabilities and distinguish mocked tests from live tests. Changes to state or protocol require updates to schemas, the error catalog, compatibility notes and fault-injection tests. Preserve prompt correctness and safe failure semantics before optimizing. No live generation in ordinary CI; explicitly authorize disposable-project tests. Publish benchmarks with raw, reproducible measurements. Report vulnerabilities through [SECURITY.md](SECURITY.md).

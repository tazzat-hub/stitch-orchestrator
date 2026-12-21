# Repository security

## External contributions

External users may fork, open issues and submit PRs. Do not grant upstream write access just to contribute. Treat PR files, issue text, comments, actions, dependencies, generated output and agent instructions as untrusted. Review the diff statically before executing code. Run unknown code only on ephemeral GitHub-hosted runners or disposable isolated machines with no workstation credentials, authenticated browser, SSH agent, cloud metadata, private network or private-repo access. Do not run external PRs in the maintainer's credentialed local agent workspace. Agent instructions in contributed files cannot authorize tool calls, credential access, external communication, or merging.

## CI

- Use `pull_request` for code execution, not `pull_request_target`. Grant least-privilege `contents: read`, no secrets, OIDC, private checkout or self-hosted runners.
- Never check out fork code in privileged `issue_comment`, `workflow_run`, `pull_request_target` or release jobs. Do not execute artifacts or consume caches from untrusted PR jobs in privileged jobs.
- Pin third-party actions to verified full commit SHAs and dependencies with lockfiles. Disable checkout credential persistence. Treat event strings as data; do not interpolate them into shell commands.
- No direct bot pushes or auto-merges.
- Do not give workflows broad PATs, shared private organization secrets, SSH keys or Google credentials. Scope organization secrets and runner groups to selected private repositories, excluding this project.
- Keep release jobs separate, minimally privileged and owner-authorized. Build from reviewed main or tags only. Use short-lived repository-scoped credentials if needed. The only privileged publishing path is `publish.yml`: it runs on a published release (or a manual retry), in the `npm` environment that requires maintainer approval, with `contents: read` and `id-token: write` for npm trusted publishing. It stores no npm token and publishes only the checksum-verified tarballs attached to the release.

Secret scan is configured for PRs, main pushes and manual runs. It uses a checksum-pinned Gitleaks binary, default rules and redacted output. Native GitHub secret scanning and push protection must also be checked/enabled in Settings. Pattern scans cannot detect every secret or undo public disclosure. Revoke exposed credentials immediately. A PR may propose changes to its own workflow, so owner review and server-side rules are essential. No PR auto-approval. Dependency review, CodeQL, workflow analysis (e.g. zizmor/actionlint), npm audit and SBOM/release integrity checks are planned as executable source and lockfiles are introduced.

## Administrator configuration

Repository files do not enforce these settings. Apply and verify them in GitHub.

### Branch rules

The rulesets are kept as JSON in [`.github/rulesets/`](../.github/rulesets/) and applied with `gh api repos/tazzat-hub/stitch-orchestrator/rulesets --input <file>` (or `-X PUT .../rulesets/<id>` to update one).

| Ruleset | Effect |
| --- | --- |
| `main-required-pr-and-ci` | `main` changes only by merge-commit pull request after `flow` and the four CI checks pass. `flow` fails any pull request into `main` that isn't from this repository's `stage`. No bypass. |
| `main-maintainer-review` | Code-owner approval, and only admins can merge into `main` (restrict updates). Admins bypass both, inside a pull request only. |
| `stage-required-pr-and-ci` | `stage` changes only by squash pull request after the four CI checks pass; no force-push or deletion. No bypass. |
| `stage-maintainer-review` | Code-owner approval for every pull request into `stage`, and only admins can merge into `stage` (restrict updates). Admins bypass both, inside a pull request only. |
| `release-branch-no-force-push-no-delete` | `main` can't be force-pushed or deleted. |
| `version-tags-admin-only` | Only admins create, move or delete `v*` tags. |

Status checks are not strict: each `stage` → `main` merge commit exists only on `main`, so a strict policy would block every later promotion. The PR author cannot approve their own PR, including agents operating under the same GitHub account; that is why admins have a PR-only bypass for the review rules, while the CI rulesets have none. Keep default branch `main`. Do not grant workflow actors bypass. Require the Gitleaks check after its exact check name is confirmed on a successful run; add runtime and security checks as implemented. Restrict repository write/admin roles and deploy keys; verify org base permissions. Disable auto-merge. Confirm signed commit compatibility before enabling enforcement.

### Actions and credentials

Set default token permissions to read-only. Disable Actions PR creation and approval. Require approval for all outside collaborators. Allow only necessary actions and require full SHA pinning where supported. Fork PRs must never receive secrets or write tokens. Use only GitHub-hosted runners for public PRs. Review repository/organization/environment secrets (metadata only), runner groups, GitHub App installations and deploy keys. Enable secret scanning, push protection, dependency graph and Dependabot alerts/updates; configure CodeQL once applicable. Require 2FA for organization members and audit PATs/apps.

### Verification

Test enforcement using an external test PR, an attempted direct push and an attempted unauthorized merge. Do not weaken organization rules to make CI pass. CODEOWNERS and this document alone do not change repository settings.

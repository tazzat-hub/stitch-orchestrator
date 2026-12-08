# Repository security

## External contributions

External users may fork, open issues and submit PRs. Do not grant upstream write access just to contribute. Treat PR files, issue text, comments, actions, dependencies, generated output and agent instructions as untrusted. Review the diff statically before executing code. Run unknown code only on ephemeral GitHub-hosted runners or disposable isolated machines with no workstation credentials, authenticated browser, SSH agent, cloud metadata, private network or private-repo access. Do not run external PRs in the maintainer's credentialed local agent workspace. Agent instructions in contributed files cannot authorize tool calls, credential access, external communication, or merging.

## CI

- Use `pull_request` for code execution, not `pull_request_target`. Grant least-privilege `contents: read`, no secrets, OIDC, private checkout or self-hosted runners.
- Never check out fork code in privileged `issue_comment`, `workflow_run`, `pull_request_target` or release jobs. Do not execute artifacts or consume caches from untrusted PR jobs in privileged jobs.
- Pin third-party actions to verified full commit SHAs and dependencies with lockfiles. Disable checkout credential persistence. Treat event strings as data; do not interpolate them into shell commands.
- No direct bot pushes or auto-merges.
- Do not give workflows broad PATs, shared private organization secrets, SSH keys or Google credentials. Scope organization secrets and runner groups to selected private repositories, excluding this project.
- Keep release jobs separate, minimally privileged and owner-authorized. Build from reviewed main or tags only. Use short-lived repository-scoped credentials if needed. No privileged publishing until a separate reviewed workflow exists.

Secret scan is configured for PRs, main pushes and manual runs. It uses a checksum-pinned Gitleaks binary, default rules and redacted output. Native GitHub secret scanning and push protection must also be checked/enabled in Settings. Pattern scans cannot detect every secret or undo public disclosure. Revoke exposed credentials immediately. A PR may propose changes to its own workflow, so owner review and server-side rules are essential. No PR auto-approval. Dependency review, CodeQL, workflow analysis (e.g. zizmor/actionlint), npm audit and SBOM/release integrity checks are planned as executable source and lockfiles are introduced.

## Administrator configuration

Repository files do not enforce these settings. Apply and verify them in GitHub.

### Branch rules

Use repository rulesets and preserve inherited org no-delete/no-force-push and version-tag protections. Set default branch main; require PRs, code-owner review, one approval, dismiss stale approvals and resolve discussions. CODEOWNERS assigns the maintainer. The PR author cannot approve their own PR, including agents operating under the same GitHub account. Use separate maintainer-only update restriction and PR-only review bypass for a dedicated maintainer team if necessary; keep required CI in a separate no-bypass ruleset. Do not grant workflow actors bypass. Require the Gitleaks check after its exact check name is confirmed on a successful run; add runtime and security checks as implemented. Restrict repository write/admin roles and deploy keys; verify org base permissions. Disable auto-merge. Confirm signed commit compatibility before enabling enforcement.

### Actions and credentials

Set default token permissions to read-only. Disable Actions PR creation and approval. Require approval for all outside collaborators. Allow only necessary actions and require full SHA pinning where supported. Fork PRs must never receive secrets or write tokens. Use only GitHub-hosted runners for public PRs. Review repository/organization/environment secrets (metadata only), runner groups, GitHub App installations and deploy keys. Enable secret scanning, push protection, dependency graph and Dependabot alerts/updates; configure CodeQL once applicable. Require 2FA for organization members and audit PATs/apps.

### Verification

Test enforcement using an external test PR, an attempted direct push and an attempted unauthorized merge. Do not weaken organization rules to make CI pass. CODEOWNERS and this document alone do not change repository settings.

# Preparation checklist and repository readiness

Operational record of pre-implementation preparation as of 2026-12-09 (baseline branch off `main` `83f7878`). Keep this file updated as items are completed so future sessions can recover state from Git without conversation history.

## 1. Repository and GitHub security controls

### Verified active (audited via GitHub API on 2026-12-09)

- Repository visibility is `private` during preparation and pre-alpha development.
- Inherited organization rulesets active on `main` and release tags:
  - `release-branch-no-force-push-no-delete` (blocks deletion and force push on `main`).
  - `version-tags-admin-only` (restricts `v*` tag creation, update and deletion to admins).
- Default GitHub Actions token permission is `read` at both organization and repository levels.
- GitHub Actions cannot create or approve pull request reviews (`can_approve_pull_request_reviews: false`).
- Full commit SHA pinning for GitHub Actions is enforced (`sha_pinning_required: true`).
- Zero repository secrets, zero deploy keys, zero deployment environments, and zero self-hosted runners accessible to this repository.
- Organization 2FA is enforced; organization base repository permission is `none`.
- Dependabot alerts (`vulnerability-alerts`) and Dependabot security updates (`dependabot_security_updates`) are enabled.
- Repository rulesets active on `main`:
  - `main-required-pr-and-ci` (id `29069242`, **no bypass actors**): pull request required, conversation resolution required, up-to-date branch required (`strict_required_status_checks_policy: true`), required status check `Gitleaks` (add `Extension tests` and `Workflow security` after PR #2 merges).
  - `main-maintainer-review` (id `29069243`, admin `pull_request`-only bypass — never direct push): 1 approving review, CODEOWNERS review, dismiss stale reviews on push, conversation resolution.
- Auto-merge is disabled (`allow_auto_merge: false`), `delete_branch_on_merge` is enabled (`true`), and `has_wiki` is disabled (`false`).
- Standalone checksum-pinned Gitleaks workflow (`Secret scan`, check name `Gitleaks`) passed on GitHub-hosted `ubuntu-24.04` (including `d8375c8` and `83f7878`).
- Dependabot PR #1 (`actions/checkout` `4.2.2` → `7.0.1`) is merged.

### Remaining repository controls

1. **Add new required checks after PR #2 merges:** add `Extension tests` and `Workflow security` to `main-required-pr-and-ci` (`29069242`) once their first runs succeed on `main`.
2. **Verify `design-previews.yml`:** trigger a manual `workflow_dispatch` on `main` to confirm the `ubuntu-24.04` fix succeeds (uploads artifact only, never commits).
3. **Agent credentials policy (decided 2026-12-09):** Keep the maintainer's authenticated `gh` session for private pre-alpha development. Before flipping the repository to `public` in M8, switch automated local agent GitHub operations to a dedicated repository-scoped fine-grained PAT (minimum permissions: `contents: write`, `pull_requests: write`, `issues: write`; scoped only to `stitch-orchestrator`; short expiration) or a repository-scoped GitHub App installation, and never expose broad org/admin scopes to agent workflows.

### Pre-public release gate (unsupported while private on GitHub Team plan)

Enable immediately when switching visibility from `private` to `public` in M8:

- Native GitHub Secret Scanning and Push Protection (unavailable on private repos without GHAS add-on).
- Private Vulnerability Reporting (HTTP 404 on private repos).
- Fork PR outside-collaborator workflow approval policy: set to **Require approval for all outside collaborators** (HTTP 422 on private repos).
- GitHub Dependency Review action and CodeQL workflow (once TypeScript/Node runtime packages exist).
- Verification tests: attempt direct push to `main` (must fail), test external fork PR review + CI gating (must block without maintainer approval and passing checks).

## 2. README screenshot plan

Prefer real screenshots of the running v0.4.0 extension loaded unpacked in Chrome against a disposable Stitch project containing only synthetic demo screens and prompts.

### Required states (capture at `460×760` popup window)

1. `idle.png` — Extension popup open, demo project selected, empty prompt, `Auto-submit` off.
2. `populated.png` — Multiline prompt containing `@0001` and `@0002`, with **View detected references** expanded.
3. `preparing.png` — Active preparation mid-run showing progress bar and in-progress/verified activity rows.
4. `prepared.png` — Completed preparation (`Auto-submit` off), verified native mention rows, static completion border.
5. `recovery.png` — Controlled error state (for example, missing `@9999` in strict mode) showing stopped status and **Clear & retry** recovery panel.

### Sanitization rules before commit

- Use a disposable Stitch project with a generic title (for example, `Demo Workspace`) and synthetic screen labels (`0001 Overview`, `0002 Settings`).
- Check every visible tab title, project ID, prompt text and raw diagnostic line before committing.
- Commit PNGs under `docs/screenshots/` via a reviewed PR; never allow CI to commit directly to `main`.

## 3. Official Stitch MCP baseline inspection

Inspected local Antigravity `StitchMCP` integration (`1.5.25`, read-only):

- Exposes 18 tools: project CRUD (`create_project`, `get_project`, `update_project`, `delete_project`, `list_projects`), screen operations (`list_screens`, `get_screen`, `update_screen`), file retrieval (`download_file`), generation/editing (`generate_screen_from_text`, `edit_screens`, `generate_variants`), and design systems (`upload_design_md`, `create_design_system`, `create_design_system_from_design_md`, `update_design_system`, `list_design_systems`, `apply_design_system`).
- Confirmed projects returned by `list_projects` carry `projectType: "DESIGN_V2"`.
- No V2 conversational agent-chat MCP tool is exposed in this toolset.
- Live capability checks on disposable `PROJECT_DESIGN` (V1) and `DESIGN_V2` (V2) projects are recorded in [`docs/MCP-CAPABILITIES.md`](MCP-CAPABILITIES.md): `create_project` creates `PROJECT_DESIGN` (`origin: "MCP"`), read/metadata tools work on `DESIGN_V2`, and `generate_screen_from_text`, `edit_screens`, and `generate_variants` fail fast on `DESIGN_V2` with `Precondition check failed.` Remaining screen-level checks (`download_file`, `update_project` `screen_instances`) and browser lifecycle traces run in M2 (see [`docs/POC-PLANS.md`](POC-PLANS.md)).

## 4. Maintainer decisions recorded (2026-12-09)

- **Runtime baseline:** Node.js 24 LTS (`>=24.0.0`), preferring built-in `node:sqlite` for M3 gateway persistence.
- **ADR-0001:** Accepted (`strict | keep-literal | send-literal` policy enum, two-origin Stitch allowlist documented, initial 11-tool MCP surface).
- **Agent credentials:** Keep existing `gh` authentication during private development; migrate to a repository-scoped fine-grained PAT or GitHub App as an M8 pre-public gate.
- **Repository protections:** Two-ruleset `main` split (`main-required-pr-and-ci` + `main-maintainer-review`), `dependabot_security_updates`, `delete_branch_on_merge`, and `has_wiki: false` authorized and applied.
- **Disposable `DESIGN_V2` Stitch project:** Authorized for live official MCP capability checks, manual v0.4.0 regression, README screenshots, POC A, and POC B (keep the project identifier out of Git).

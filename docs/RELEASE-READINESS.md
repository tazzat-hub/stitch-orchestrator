# M8 public-release readiness checklist

Audit record of every security, licensing, packaging, privacy, and documentation gate required before switching `tazzat-hub/stitch-orchestrator` from `private` to `public` or tagging the first public alpha release.

Use the [release testing runbook](RELEASE-TESTING.md) to record clean installations from GitHub Releases, npm and the Chrome Web Store as each channel becomes available.

**Current repository visibility:** `public` since the transfer to `tazzat-hub`. Sections 3B and 3D are still open.

## 1. Automated quality, security, and supply-chain gates (verified)

- **Automated tests:** 81/81 passing across `apps/extension` (67), `packages/protocol` (4), `apps/gateway` (6), and `apps/cli` (4).
- **Live Chrome + `DESIGN_V2` E2E verification:** Completed from a clean slate (offline `doctor`, fresh gateway start, 1-click localhost pairing, popup-closed `browser_prepare_prompt`, idempotency deduplication, `DRAFT_CONFLICT` guard, live `browser_submit_prompt`, automatic event-driven wakeup on `browser_wait_for_generation`, 1:1 official `StitchMCP` `list_screens` verification, and `browser_reconcile_job` lock release).
- **Dependency vulnerability audit:** `pnpm audit --audit-level=moderate` returns **0 vulnerabilities** across all production and development dependencies (enforced in `.github/workflows/ci.yml` and `.github/workflows/release-artifacts.yml`; `zod` upgraded to `^4.6.7` and `vitest` upgraded to `^5.1.2`, clearing all 9 Dependabot advisories).
- **Runtime dependency license audit & SBOM:** `pnpm sbom` (`scripts/generate-sbom.mjs`) generates a CycloneDX 1.5 SBOM (`dist/sbom.cdx.json`) covering all **135** runtime dependencies and enforces an Apache-2.0-compatible license allowlist (`MIT`: 119, `ISC`: 10, `BSD-3-Clause`: 5, `BSD-2-Clause`: 1; 0 copyleft, 0 unknown).
- **Reproducible release archives & checksums:** `pnpm package:release` (`scripts/package-extension.mjs`) builds deterministic ZIP archives for the Chrome extension (`v0.5.0`, excluding tests and `package.json`) and all three thin client plugins (`claude-code`, `antigravity`, `codex`), plus `dist/release-manifest.json` and unified `dist/SHA256SUMS.txt`. Verified extraction and `sha256sum -c` checks.
- **Workflow static analysis & secret scanning:** `Gitleaks` (checksum-pinned binary, redacted output), `Workflow security` (`actionlint` + `zizmor`), `Extension tests`, and `Monorepo build and tests` are all active and required by the rulesets `stage-required-pr-and-ci` and `main-required-pr-and-ci` (no bypass actors; see section 2).
- **Release workflow isolation:** `.github/workflows/release-artifacts.yml` triggers only on `workflow_dispatch` or `v*` tags (restricted to admins by the ruleset `version-tags-admin-only`), runs with `permissions: { contents: read }`, pins all actions by full commit SHA, disables checkout credential persistence, and stages artifacts without automatic publishing.
- **Plugin drift gate:** `node scripts/generate-plugins.mjs --check` enforces that `plugins/` never drifts from shared `skills/`.
- **Privacy audit:** Tracked repository files contain zero private or disposable Stitch project identifiers, zero local workstation paths, and zero credentials.

## 2. GitHub repository controls

All changes land on `stage` first; `main` only accepts pull requests from `stage` (the CI `flow` check). Every rule below is a repository ruleset, enforced since the repository became public. The JSON for the review and CI rulesets is in `.github/rulesets/`; see [CONTRIBUTING](../CONTRIBUTING.md#branches).

- `stage`:
  - `stage-required-pr-and-ci` (`29419298`, no bypass actors): pull request required, squash merges only, conversations resolved, no deletion or force push, required checks `Gitleaks`, `Extension tests`, `Workflow security`, `Monorepo build and tests` (not strict).
  - `stage-maintainer-review` (`29419300`, admin bypass in pull requests only): 1 approval from the code owner (`* @narekntm`), stale approvals dismissed on push, and only admins can merge.
- `main`:
  - `main-required-pr-and-ci` (`29069242`, no bypass actors): pull request required, merge commits only, conversations resolved, required checks `flow`, `Gitleaks`, `Extension tests`, `Workflow security`, `Monorepo build and tests`. The checks are not strict, because each `stage` → `main` merge commit exists only on `main`.
  - `main-maintainer-review` (`29069243`, admin bypass in pull requests only): 1 approval from the code owner, stale approvals dismissed on push, and only admins can merge.
  - `release-branch-no-force-push-no-delete` (`29359207`): blocks force push and deletion.
- `v*` tags: `version-tags-admin-only` (`29359209`): only admins can create, move or delete them.
- Actions default token permissions: `read`; `can_approve_pull_request_reviews: false`; `sha_pinning_required: true`.
- `allow_auto_merge: false`, `delete_branch_on_merge: true`, `has_wiki: false`, `dependabot_security_updates: enabled`.
- Zero repository secrets, zero deploy keys, and zero self-hosted runners accessible to this repository. The `github-pages` environment has no secrets.

## 3. Required manual actions before / immediately upon going public

### A. Switch local agent GitHub authentication to repository-scoped credentials

Before making the repository public, replace broad personal `gh` credentials in local agent sessions with a dedicated **fine-grained PAT** or **GitHub App installation** scoped strictly to `tazzat-hub/stitch-orchestrator`:

- **Repository access:** Only select repositories -> `tazzat-hub/stitch-orchestrator`.
- **Minimum permissions:** `Contents: Read and write`, `Pull requests: Read and write`, `Issues: Read and write`, `Metadata: Read-only`.
- **Explicitly omit:** Administration, Workflows (unless intentionally editing `.github/workflows/`), Organization permissions, Secrets, and access to any private repositories.
- **Expiration:** Short lifetime (30–90 days) with calendar reminder to rotate.

### B. Capture and commit 5 sanitized live screenshots for `README.md`

The README hero and Store images are now generated from the Pages demos with sample data (`pnpm store:screenshots`, see [Chrome Web Store images](CHROME-WEB-STORE.md#images)). Live captures on Stitch remain open as evidence of the real Stitch integration.

Capture the running v0.5.0 extension popup (`460×760`) on a disposable Stitch project containing only generic demo titles (`Demo Workspace`, `0001 Overview`, `0002 Settings`), review every visible tab title, project ID, prompt, and diagnostic line, and commit via a reviewed PR under `docs/screenshots/`:

1. `docs/screenshots/idle.png` — Popup open, demo project selected, empty prompt, `Auto-submit` off, `Gateway connected` pill visible.
2. `docs/screenshots/populated.png` — Multiline prompt containing `@0001` and `@0002`, **View detected references** expanded.
3. `docs/screenshots/preparing.png` — Mid-run progress bar and active/verified activity rows.
4. `docs/screenshots/prepared.png` — Completed preparation (`Auto-submit` off), verified native mentions, static completion border.
5. `docs/screenshots/recovery.png` — Controlled missing-reference error (`@9999` in strict mode) showing stopped state and **Clear & retry** recovery panel.
6. *(Optional)* `docs/screenshots/dashboard.png` — Auto-unlocked local dashboard (`http://127.0.0.1:27831/`) with sanitized demo project IDs.

### C. Enable public-only GitHub security controls immediately after visibility flip

Because GitHub restricts several native controls on private repositories without GHAS, apply these immediately in **Settings -> Code security** and **Settings -> Actions** right after changing visibility to `public`:

- [x] Enable **Dependency graph**.
- [x] Enable **Dependabot alerts** and confirm **Dependabot security updates** remain active.
- [x] Enable **Secret scanning** and **Push protection**.
- [x] Enable **Private vulnerability reporting** (Security tab).
- [x] Set **Fork pull request workflows from outside collaborators** to **Require approval for all outside collaborators**.
- [ ] Add **Dependency review** (`actions/dependency-review-action`, SHA-pinned) and **CodeQL** (`github/codeql-action`, SHA-pinned) workflows in a follow-up PR and add them to `main-required-pr-and-ci`.

### D. Post-flip enforcement smoke test

- [ ] Attempt a direct `git push origin main` (must be rejected by `main-required-pr-and-ci`).
- [ ] Open a test PR from a separate non-maintainer fork account and verify:
  - Actions waits for maintainer approval before running.
  - Merge is blocked without passing required checks and CODEOWNERS approval.
  - Fork workflow runs have read-only `GITHUB_TOKEN` and zero secrets.
- [ ] Run clean install checks of `plugins/claude-code`, `plugins/codex`, and `plugins/antigravity` in live client sessions.
- [ ] Confirm npm package namespace ownership (`@stitch-orchestrator/*`) before enabling any npm publish workflow.

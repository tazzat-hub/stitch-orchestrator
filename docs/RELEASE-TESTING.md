# Release testing and distribution

## Development verification

Use a source checkout to develop, iterate on the unpacked extension and run the monorepo suite.

```bash
pnpm install --frozen-lockfile --ignore-scripts
pnpm build
pnpm typecheck
pnpm test
```

## Release verification

Start the [Build release artifacts workflow](https://github.com/tazzat-hub/stitch-orchestrator/actions/workflows/release-artifacts.yml) from reviewed `main` or the release tag. Record the commit and workflow run. The workflow creates the extension and plugin ZIPs, npm tarballs, SBOM, release manifest and checksums. Use those artifacts for the release and keep the same bytes when promoting it.

Run the clean-install and upgrade tests outside the checkout, using a fresh Chrome profile, a clean CLI install and fresh agent sessions. Use a disposable Stitch project and fresh MCP registration. Record the install URL or package spec, version, Chrome/Node/client versions and the result for each channel. A local source test or a CI artifact inspection does not complete a distribution-channel test.

| Channel | Clean install | Upgrade and smoke test |
| --- | --- | --- |
| GitHub Releases | Download the extension ZIP and `SHA256SUMS.txt` from the release, verify the ZIP, extract it and use **Load unpacked**. | Upgrade from the previous release ZIP. Verify the displayed version, project selection, prompt preparation with Auto-submit off, and pairing with the released gateway. |
| npm | Install the exact version from the public registry with `npm install -g @stitch-orchestrator/cli@0.2.2`. | Start the gateway, check `stitch-orchestrator doctor`, and verify preparation from a paired extension. Upgrade from the previous published CLI using the documented registry command. |
| Agent plugins | Install the Claude Code, Codex and Antigravity adapters from the documented release ZIP or marketplace path. | In each fresh client, verify the shared skills load, the official Stitch MCP config is preserved, and the installed adapter can make a prepare-only request through the released gateway. |
| Chrome Web Store | Install the approved listing with **Add to Chrome** in a fresh profile. | If a prior store build exists, let Chrome upgrade the same store item and check the installed version, permissions and preserved settings. Repeat the standalone preparation and gateway pairing checks using the store-installed extension. |

### Publish to npm

Publishing the GitHub release starts the [Publish npm packages workflow](https://github.com/tazzat-hub/stitch-orchestrator/actions/workflows/publish.yml) (`publish.yml`). It runs in the `npm` environment, so a maintainer approves the job first. It uses npm trusted publishing (OIDC), so no npm token is stored in GitHub, and npm attaches a provenance statement to each package. The workflow runs `scripts/npm-publish-release.mjs`, which:

1. downloads the release's three `.tgz` files and `SHA256SUMS.txt`, checks each file's SHA-256, package name, version and exact internal dependency versions;
2. publishes protocol, gateway, then CLI under the temporary `alpha` dist-tag, waiting after each until the registry serves it (a version already on the registry with the same tarball is skipped; one with a different tarball stops the run);
3. installs `@stitch-orchestrator/cli@<version>` into a scratch prefix with install scripts off and checks that the CLI, gateway and protocol all resolve to that version. Nothing from the installed packages runs, because the job can request publish tokens;
4. moves `latest` (or `next` for a GitHub prerelease) to the new version on all three packages and removes `alpha`.

It refuses, before publishing anything, to move a dist-tag to an older version than it points to now. It reads the current tags from the registry's dist-tags endpoint and stops if it cannot; only HTTP 404 counts as never published. The registry answers 401 for a scoped package that does not exist, so adding a new package needs a change here first. Publish a backport (for example 0.1.1 after 0.2.0) as a GitHub prerelease so it goes to `next`, or start the workflow manually with `allow_downgrade`.

To retry a failed run, start the workflow manually with the release tag; finished steps are skipped. Tick `dry_run` to run the checks without publishing or changing dist-tags; the scratch install and dist-tag preview run only when every package is already on the registry. To preview locally, download the release files and run `node scripts/npm-publish-release.mjs --dir <folder> --tag vX.Y.Z --dist-tag latest --dry-run`.

After the workflow succeeds, upgrade a local install with `stitch-orchestrator update --apply`, which installs the new CLI and restarts the gateway. Run that as the updater smoke test from the previous release.

On Windows, `update --apply` works when the installed CLI is 0.2.2 or newer. An installed CLI runs its own updater, and 0.2.1 and older fail there with `npm install failed (exit unknown)`. From those versions, upgrade once with `npm install -g @stitch-orchestrator/cli@<version>`, then run `stitch-orchestrator restart`.

**One-time setup (maintainer).** For each of `@stitch-orchestrator/protocol`, `@stitch-orchestrator/gateway` and `@stitch-orchestrator/cli`, open the package's **Settings → Trusted publisher** on npmjs.com, choose GitHub Actions and enter organization `tazzat-hub`, repository `stitch-orchestrator`, workflow `publish.yml` and environment `npm`. Allow both `npm publish` and `npm dist-tag`; dist-tag access is off by default. npm expects a new trusted publisher to complete its first publish within 2 days, so configure it shortly before a release, or check it is still active. In GitHub, the `npm` environment requires a maintainer as reviewer and allows deployments only from `v*` tags and `main`. Trusted publishing needs npm 11.5.1 or later, and dist-tags through OIDC need 11.21.0 or later, so the workflow installs a pinned npm. [Trusted publishing](https://docs.npmjs.com/trusted-publishers/) · [npm dist-tags](https://docs.npmjs.com/adding-dist-tags-to-packages)

Keep candidate results separate from published-channel results. The GitHub draft lets maintainers inspect the assets and test a ZIP they download from the release page. Mark external GitHub verification complete only after testing the published prerelease with the same access as the intended audience.

### Install the plugin ZIPs

Download the client ZIP and verify its SHA-256 against the selected release. Claude Code and Codex need the matching marketplace catalog. Get it from the repository at the exact release tag or commit listed in the release notes.

- **Claude Code:** In an empty catalog folder, save the matching `.claude-plugin/marketplace.json` and extract the ZIP into `plugins/claude-code/`. Run `claude plugin marketplace add <catalog-folder>`, then `claude plugin install stitch-orchestrator@tazzat-lab-stitch-orchestrator`.
- **Codex:** In an empty catalog folder, save the matching `.agents/plugins/marketplace.json` and extract the ZIP into `plugins/codex/`. Run `codex plugin marketplace add <catalog-folder>`, then `codex plugin add stitch-orchestrator@tazzat-lab-stitch-orchestrator`.
- **Antigravity:** Extract the ZIP into a folder and run `agy plugin install <extracted-folder>`. The installed plugin starts disabled until its local gateway credential is configured. Use Antigravity’s plugin settings to configure and enable it.

The Claude Code and Codex plugin configurations reference `STITCH_ORCHESTRATOR_TOKEN`. Supply it through the local client environment as described in [Getting started](GETTING-STARTED.md). A client reporting the plugin installed confirms package compatibility. A fresh session making a prepare-only request through the released gateway confirms runtime integration.

## Chrome Web Store submission

1. Sign in to the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole) with the publisher account. Complete registration and the one-time fee if required, and enable two-step verification. [Developer registration](https://developer.chrome.com/docs/webstore/register)
2. For the first submission, choose **Add new item** and upload the verified extension ZIP from the release. It contains `manifest.json` at the archive root. For updates, use **Upload new package** on the existing item and increase the manifest version so users keep the same store extension ID. [First submission](https://developer.chrome.com/docs/webstore/publish) · [Updating an item](https://developer.chrome.com/docs/webstore/update/)
3. Complete the listing with the product description, store icon and a sanitized screenshot. Use the [public product page](https://tazzat-hub.github.io/stitch-orchestrator/) as the landing page. Prepare a public privacy policy and describe the actual data flows, including interactions with Google Stitch, local extension storage, and what is sent to the optional paired gateway. Review the form against the release source and manifest before certifying it. [Listing images](https://developer.chrome.com/docs/webstore/images) · [Privacy fields](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy)
4. Explain the extension’s purpose as preparing and verifying Google Stitch prompts. For manifest permissions, describe how `webNavigation` locates the project and editor frame, `scripting` injects the bundled editor bridge on supported Stitch pages, `sidePanel` opens the composer, `storage` saves local settings and state, and `alarms` supports reconnecting to the optional gateway. Explain both host permissions using the Stitch project page and its editor iframe. Give reviewers a standalone walkthrough with a disposable project and setup steps for the optional gateway.
5. Use the [submission worksheet](CHROME-WEB-STORE.md) to prepare the listing and choose the intended visibility before submitting for review. After publication, use the Store listing to run the install checks above. [Distribution settings](https://developer.chrome.com/docs/webstore/cws-dashboard-distribution)

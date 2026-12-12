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

Start the [Build release artifacts workflow](https://github.com/Tazzat-Lab/stitch-orchestrator/actions/workflows/release-artifacts.yml) from reviewed `main` or the release tag. Record the commit and workflow run. The workflow creates the extension and plugin ZIPs, npm tarballs, SBOM, release manifest and checksums. Use those artifacts for the release and keep the same bytes when promoting it.

Run the clean-install and upgrade tests outside the checkout, using a fresh Chrome profile, a clean CLI install and fresh agent sessions. Use a disposable Stitch project and fresh MCP registration. Record the install URL or package spec, version, Chrome/Node/client versions and the result for each channel. A local source test or a CI artifact inspection does not complete a distribution-channel test.

| Channel | Clean install | Upgrade and smoke test |
| --- | --- | --- |
| GitHub Releases | Download the extension ZIP and `SHA256SUMS.txt` from the release, verify the ZIP, extract it and use **Load unpacked**. | Upgrade from the previous release ZIP. Verify the displayed version, project selection, prompt preparation with Auto-submit off, and pairing with the released gateway. The repo is private during the alpha, so testers need access to its release assets. |
| npm | Install the exact version from the public registry with `npm install -g @stitch-orchestrator/cli@0.1.0-alpha.2`. | Start the gateway, check `stitch-orchestrator doctor`, and verify preparation from a paired extension. Upgrade from the previous published CLI using the documented registry command. |
| Agent plugins | Install the Claude Code, Codex and Antigravity adapters from the documented release ZIP or marketplace path. | In each fresh client, verify the shared skills load, the official Stitch MCP config is preserved, and the installed adapter can make a prepare-only request through the released gateway. |
| Chrome Web Store | Install the approved listing with **Add to Chrome** in a fresh profile. | If a prior store build exists, let Chrome upgrade the same store item and check the installed version, permissions and preserved settings. Repeat the standalone preparation and gateway pairing checks using the store-installed extension. |

Publish the npm tarballs in dependency order: protocol, gateway, then CLI. Use the exact CI tarballs, with an alpha dist-tag while validating the release. Install by exact version during verification, then check the intended dist-tag separately. Run the CLI’s `update --apply` smoke test from the previous release when this version is on the tag the updater follows. [npm dist-tags](https://docs.npmjs.com/adding-dist-tags-to-packages)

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
3. Complete the listing with the product description, store icon and a sanitized screenshot. Use the [public product page](https://tazzat-lab.github.io/stitch-orchestrator/) as the landing page. Prepare a public privacy policy and describe the actual data flows, including interactions with Google Stitch, local extension storage, and what is sent to the optional paired gateway. Review the form against the release source and manifest before certifying it. [Listing images](https://developer.chrome.com/docs/webstore/images) · [Privacy fields](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy)
4. Explain the extension’s purpose as preparing and verifying Google Stitch prompts. For manifest permissions, describe how `webNavigation` locates the project and editor frame, `scripting` injects the bundled editor bridge on supported Stitch pages, `sidePanel` opens the composer, `storage` saves local settings and state, and `alarms` supports reconnecting to the optional gateway. Explain both host permissions using the Stitch project page and its editor iframe. Give reviewers a standalone walkthrough with a disposable project and setup steps for the optional gateway.
5. Submit for review. For the first test rollout, use **Private** with trusted testers so they can install through the store. **Unlisted** is accessible to anyone with the URL. After approval, have an authorized tester run the store-install checks above, then choose the intended production visibility. [Distribution settings](https://developer.chrome.com/docs/webstore/cws-dashboard-distribution)

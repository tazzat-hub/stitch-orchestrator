# Stitch Orchestrator Chrome Web Store submission

## Store listing

- **Package** `stitch-orchestrator-extension-0.6.0.zip` from release `v0.1.0-alpha.2` (first submission). The next update is `stitch-orchestrator-extension-0.6.1.zip` from release `v0.1.0`.
- **Name** Stitch Orchestrator.
- **Short description** Use the uploaded manifest description. “Prepare and verify Stitch prompts with optional submission and opt-in local gateway coordination.”
- **Category** Workflow & Planning. [Store categories](https://developer.chrome.com/docs/webstore/best-practices#choose-your-extensions-category-well)
- **Language** English.
- **Website** https://tazzat-hub.github.io/stitch-orchestrator/
- **Store icon** `apps/extension/icons/icon-128.png`.
- **Screenshots and promo tiles** The generated files in [`docs/store/`](store/); see [Images](#images).

### Images

`pnpm store:screenshots` renders every listing image from the templates in [`store/templates/`](../store/templates/) and the real side panel and dashboard from the [Pages demos](https://tazzat-hub.github.io/stitch-orchestrator/), which use sample projects and prompts only. All files are 24-bit PNG without alpha, as the Store requires. [Store image requirements](https://developer.chrome.com/docs/webstore/images)

| Store slot | File | Size | Shows |
| --- | --- | --- | --- |
| Screenshot 1 | `docs/store/screenshot-1.png` | 1280 × 800 | Hero: prepared prompt with verified references |
| Screenshot 2 | `docs/store/screenshot-2.png` | 1280 × 800 | Side panel docked next to a Stitch project, preparation running |
| Screenshot 3 | `docs/store/screenshot-3.png` | 1280 × 800 | What it checks before you send |
| Screenshot 4 | `docs/store/screenshot-4.png` | 1280 × 800 | Optional local gateway dashboard |
| Screenshot 5 | `docs/store/screenshot-5.png` | 1280 × 800 | Prepared, held for review, stopped |
| Small promo tile | `docs/store/promo-small.png` | 440 × 280 | Name and tagline |
| Marquee promo tile | `docs/store/promo-marquee.png` | 1400 × 560 | Headline with the side panel |

Screenshot 1 is also the README hero image. The submitted 0.6.0 listing still uses the earlier manual screenshots; upload these with the next Store update.

To regenerate after a UI, fixture or template change:

```bash
npm ci --prefix docs/preview-source --ignore-scripts
docs/preview-source/node_modules/.bin/playwright install chromium
pnpm store:screenshots
```

The script builds the demos first, renders offline with the lockfile-pinned Playwright and the vendored Roboto font (`store/fonts/`, SIL Open Font License), takes the version from `apps/extension/manifest.json`, and fails if an image has the wrong size or transparent pixels. If Playwright's browser download is unavailable, set `STORE_CHROMIUM_PATH` to a local Chromium or Chrome executable. Review every PNG before committing it. The manual **Capture extension design previews** workflow also renders them on `main` and uploads them as an artifact.

### Detailed description

Prepare Google Stitch prompts in Chrome and check screen references before you send.

Choose a Stitch project, paste your prompt, and click Prepare prompt. Stitch Orchestrator resolves exact references such as @0001 or @{Screen title} to Stitch’s native reference chips. Review the prepared draft in Stitch before sending. Auto-submit is off by default, and ambiguous references or verification failures stop preparation.

Use the Chrome side panel or open the composer in a separate window. The activity panel shows preparation progress and recovery details.

The extension works with a signed-in Google Stitch project on its own. If you want to prepare prompts from an AI agent, install and pair the optional Stitch Orchestrator gateway. Remote MCP control is off by default. A paired gateway can exchange project details, prompt requests and job results with an authorized client.

Stitch Orchestrator is an independent companion for Google Stitch.

## Privacy practices

**Single purpose**

Prepare and verify prompts and screen references in the user’s selected Google Stitch project, with optional submission and optional requests from a gateway the user pairs.

**Permission justifications**

| Permission | Dashboard text |
| --- | --- |
| `webNavigation` | Identify the active Stitch project document and its embedded editor frame so operations run in the selected project and editor. |
| `storage` | Keep the prompt draft, settings, recent Stitch projects, job and recovery state, and optional gateway pairing configuration in Chrome’s local extension storage. |
| `alarms` | Retry the paired gateway connection as needed when the user has enabled remote MCP control. |
| `sidePanel` | Open the extension’s prompt composer, project selector, and activity view from the toolbar. |
| `scripting` | Inject the packaged editor bridge and supporting scripts into supported Stitch project pages and editor frames when they need to be reattached. |
| `https://stitch.google.com/*` | Find and operate the selected Google Stitch project and read its project and editor state. The extension targets Stitch project routes. |
| `https://app-companion-430619.appspot.com/*` | Access the Google Stitch project editor when Stitch hosts it in a companion frame at this origin. The extension targets Stitch project routes. |

**Remote code** Select **No**. The extension runs packaged JavaScript. Its paired gateway exchanges structured requests and results, with no downloaded executable scripts.

**Data types to disclose**

- **Authentication information** for the optional gateway’s pairing credentials and session authentication.
- **Web history** for the Stitch project URLs and identifiers used to find and reopen projects.
- **User activity** for Stitch preparation, submission and generation events and status used in job monitoring and recovery.
- **Website content** for prompts, references, project names and editor content used for preparation and verification. Prompt text can include information the user chooses to enter.

Review the publisher certifications against the deployed policy and the release. The policy URL for the form is `https://tazzat-hub.github.io/stitch-orchestrator/privacy.html` once the page is deployed. [Chrome privacy form](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy) · [Chrome user data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)

## Reviewer instructions

1. In Chrome, sign in to Google Stitch and open a disposable Stitch project. Leave its prompt composer empty.
2. Open **Stitch Orchestrator** from Chrome’s toolbar and select the open project under **Target project**.
3. Leave **Auto-submit** off. Enter a sample prompt such as “Create a settings screen with profile and notification options.” If the project already has a screen reference, optionally add its exact four-digit reference.
4. Click **Prepare prompt** and verify that the draft appears in Stitch. If you used a valid reference, verify that Stitch displays it as a native reference chip.
5. To test the optional gateway, install the matching CLI with `npm install -g @stitch-orchestrator/cli@next`, run `stitch-orchestrator start`, click **1-click connect (localhost)** in the extension, and approve the pairing in the local dashboard. The extension should show **Gateway connected**.

## Distribution

Choose **Public** for the initial submission. After approval, use **Add to Chrome** from the public Store listing in a fresh Chrome profile and repeat the standalone and gateway checks above. [Chrome Web Store distribution settings](https://developer.chrome.com/docs/webstore/cws-dashboard-distribution)

## Stage subsequent package updates

Give the extension a higher version in `apps/extension/manifest.json`, build and test the release, then attach the verified extension ZIP and `SHA256SUMS.txt` to its GitHub release. Follow the [release testing runbook](RELEASE-TESTING.md) to verify the packaged extension.

Maintainers verify and submit that package for staged review from the private publishing repository. After Google approves it, publish the staged revision in the Developer Dashboard. Review listing and privacy changes in the dashboard when the release changes permissions or data handling.

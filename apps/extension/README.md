# Chrome extension (v0.4.0 baseline)

Manual Chrome Manifest V3 extension (minimum Chrome 116) for preparing and verifying Google Stitch prompts with native screen mentions and optional single-click submission.

This directory holds the audited v0.4.0 baseline imported from the maintainer's local build. Gateway pairing, popup-independent execution and generation lifecycle observation are not implemented yet; see [M1](../../docs/IMPLEMENTATION-PLAN.md#m1--baseline-import-and-popup-independent-execution) and [baseline migration](../../docs/BASELINE.md).

## Capabilities

- Standalone resizable popup window (`460×760` default) bound initially to the launching Stitch project tab, with a grouped project selector across all open Stitch tabs.
- Exact `@NNNN` four-digit screen-ID matching and `@{Exact screen title}` matching via Stitch's native autocomplete dropdown and chip verification.
- Schema-checked multiline prompt insertion through ProseMirror transactions (`paragraph`, `hardBreak`, or `literal` whitespace fallback) with no simulated Enter keystrokes.
- Missing-reference policy: keep as literal text and hold auto-submit for review (default in manual popup), keep as literal text and allow opt-in auto-submit, or strict stop-on-missing. Ambiguous matches and verification failures always stop.
- Draft protection: refuses to overwrite an existing Stitch draft automatically; explicit **Clear Stitch input** replaces only the editor document while preserving attachments and the local prompt.
- Auto-submit off by default and reset on every popup open; single verified click on the unique enabled Send button, never retried automatically.
- Structured activity log, copyable raw diagnostics, tab activation, and explicit **Clear & retry** (prepare-only) after confirmed failures.
- Zero external runtime dependencies, no bundled external fonts, and no remote network calls.

## Load unpacked in Chrome

1. Disable or remove any earlier version of the extension.
2. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select `apps/extension`.
3. Reload open `https://stitch.google.com/projects/*` tabs.
4. Click the extension toolbar icon to open the popup window.

While v0.4.0 runs from the popup, do not close the popup window or edit the Stitch composer while preparation is running.

## Run tests

```bash
node --test apps/extension/tests/*.test.js
```

Or from `apps/extension/`:

```bash
npm test
```

## Limitations

- Automated tests exercise the parser, routing logic, window creation, and mocked ProseMirror/DOM interactions rather than live authenticated Chrome/Stitch sessions.
- Popup-independent execution (M1 POC A) and Stitch generation lifecycle observation (M2 POC B) are not yet implemented.
- Host permissions cover `https://stitch.google.com/*` and `https://app-companion-430619.appspot.com/*` (Stitch's companion editor iframe).

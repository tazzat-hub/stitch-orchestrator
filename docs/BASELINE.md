# v0.4.0 baseline migration

The v0.4.0 manual Chrome extension is imported into [`apps/extension/`](../apps/extension/) as the migration baseline. It uses Manifest V3 (Chrome 116 minimum), a main-world ProseMirror transaction bridge (`editor-bridge.js`), content scripts (`core.js`, `content.js`), a minimal action launcher (`background.js`), and a standalone manual popup (`panel.html`, `panel.css`, `panel.js`, `panel-model.js`, `motion.js`). There is no gateway yet; manual preparation still runs from the popup window.

## Upstream archive provenance

- Archive: `stitch-orchestrator-v0.4.0.zip` (42,371 bytes, 22 files)
- SHA-256: `8EA9BC24F9F39A6061D4BC2867229278D6B02ED34ADDAF183D7E139AED7E2083`
- Unpacked parity: all 22 files in the local unpacked v0.4.0 folder matched the ZIP byte-for-byte before sanitization.
- The raw ZIP archive is not committed to Git.

## Privacy, dependency and license audit

- **Secrets and paths:** zero credentials, tokens, emails, or local machine paths across all 22 files.
- **Dependencies:** zero third-party npm packages, zero external CDN requests, and zero bundled third-party fonts. Tests use Node's built-in `node:test` and `node:assert/strict`.
- **Assets:** custom `icons/logo.svg` (400 bytes) and generated PNG icons (`16`, `32`, `48`, `128` px) authored for this project; compatible with Apache-2.0.
- **Sanitization applied on import (exact changes):**
  1. Replaced the v0.4.0 `README.md` with a sanitized [`apps/extension/README.md`](../apps/extension/README.md), removing an internal Stitch design project identifier and screen range reference.
  2. Replaced two personal project names in [`apps/extension/tests/panel-routing.test.js`](../apps/extension/tests/panel-routing.test.js) with generic names (`Project Alpha`, `Project Beta`).
  3. Replaced an internal screen title in [`apps/extension/tests/core.test.js`](../apps/extension/tests/core.test.js) with a synthetic title (`90 Archive · Workspace Overview | Summary (Desktop 1440×900)`).
- **Runtime source:** `manifest.json`, `background.js`, `core.js`, `editor-bridge.js`, `content.js`, `panel.js`, `panel-model.js`, `panel.html`, `panel.css`, `motion.js`, and all icon assets are byte-identical to v0.4.0.
- Added [`apps/extension/package.json`](../apps/extension/package.json) (`private: true`, zero dependencies) to provide a standard `npm test` entry point.

## Verified test results

Run command: `node --test apps/extension/tests/*.test.js`

- **Prior foundation inspection (Node.js v22.16.0):** 46 passed, 0 failed, 0 skipped.
- **Post-import verification (Node.js v25.9.0, Windows):** 46 passed, 0 failed, 0 skipped (unit and mocked browser/transaction tests; not live Chrome/Stitch tests or performance benchmarks).

## Remaining migration steps

- Live manual regression smoke test in Chrome against a disposable Stitch project (user-driven browser check).
- Extract the execution coordinator from `panel.js` into the MV3 background service worker for popup-independent execution (see [`docs/POC-PLANS.md`](POC-PLANS.md)).

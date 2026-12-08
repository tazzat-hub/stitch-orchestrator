# v0.4.0 baseline migration

The maintainer's v0.4.0 ZIP was inspected during repository setup. It uses Manifest V3 (Chrome 116 minimum), a native editor bridge, content scripts and a standalone manual popup. There is no gateway. Its README requires the popup to remain open during preparation. Existing automation uses exact reference matching and native chips, final prompt validation, explicit optional Send, missing-reference policies and no automatic resend.

## Recorded test result

Node.js v22.16.0: 46 passed, 0 failed, 0 skipped. These are unit and mocked tests from the foundation inspection, not live Stitch tests or a performance benchmark.

## Import

The archive is not in the repository. Its README contains an internal design project identifier and test fixtures include project names. Import from maintainer's local source after public-release audit; preserve the existing license and verify rights to assets. Do not publish raw archive, local logs or private project registry. Include the sanitization diff, original archive checksum, full test output and live regression evidence in the import PR. Preserve manual behavior. Popup-independent execution still needs implementation and testing.

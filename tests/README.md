# Tests

The v0.4.0 baseline unit and mocked regression suite (46 tests) is in [`apps/extension/tests/`](../apps/extension/tests/). Run it with `node --test apps/extension/tests/*.test.js` (or `npm test` inside `apps/extension/`). These are unit and mocked browser/transaction tests, not live Chrome/Stitch tests.

Planned suites cover unit, property-based, integration, contract, E2E, security, fault injection and performance tests. See [quality and performance](../docs/QUALITY.md). Live Stitch tests require opt-in and must remain isolated from PR credentials.

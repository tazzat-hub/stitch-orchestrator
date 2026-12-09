# Tests

Run the full automated suite from the repository root:

```bash
pnpm build && pnpm test
```

## Implemented test suites (76 automated tests)

- **`apps/extension`** (65 tests, `node --test`): ProseMirror transaction bridge, content script mention/send-gating/clear/missing-reference policies, core parser, panel routing/activity model, manifest/window checks, M1 background coordinator (locks, tab deduplication, crash-around-Send uncertainty, storage fail-closed), M1 authenticated WebSocket client (URL policy, first-frame auth, kill switch, revocation), and M2 read-only Stitch lifecycle observer.
- **`packages/protocol`** (4 tests, Vitest): error catalog completeness, never-safe-retry uncertainty invariants, Zod schema bounds, canonical CRLF request hashing.
- **`apps/gateway`** (4 integration suites, Vitest): multi-agent official `@modelcontextprotocol/sdk` Streamable HTTP end-to-end execution, idempotency deduplication & conflict, mid-Send disconnect `submission_uncertain` fault injection & SQLite restart recovery, Host/Origin/auth/no-query-token/pairing-replay/revocation/project-scoping/CSP security boundaries.
- **`apps/cli`** (3 suites, Vitest): independent offline `doctor`, live gateway `doctor`/`pair`/`jobs`/`unpair`, idempotent backup-protected `init` preserving official Stitch MCP credentials.

All suites above use mocked or simulated browser executors. Live Chrome/Stitch validation runs manually against a disposable `DESIGN_V2` project and never executes in public PR CI. See [quality and performance](../docs/QUALITY.md).

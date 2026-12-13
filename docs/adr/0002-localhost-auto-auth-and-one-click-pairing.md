# ADR-0002: Loopback dashboard auto-auth, 1-click local pairing, and port identity verification

- **Status:** Accepted (2026-12-09)
- **Date:** 2026-12-09
- **Context:** Local usability and security review of the M3–M5 gateway (`127.0.0.1:47831`), Chrome extension pairing UX, and multi-service port safety on localhost.

## 1. Problem

The initial M3/M5 implementation required three manual credential steps on a single-user workstation:

1. Opening `http://127.0.0.1:47831/` prompted the user to paste the local gateway bearer token from `runtime-state.json`.
2. Pairing the Chrome extension required generating a 12-character code in the CLI or dashboard and pasting it into the extension popup.
3. CLI health probes checked only HTTP `200` on `/health`, which could misidentify an unrelated local service occupying port `47831`.

Removing authentication entirely is not safe even on loopback, because any website open in the user's browser can attempt cross-site requests or DNS rebinding against `127.0.0.1:47831`, and other installed browser extensions could connect to an unauthenticated WebSocket endpoint.

## 2. Decisions

### Explicit `/health` service identity and port conflict handling

- `GET /health` always returns `service: "stitch-orchestrator"`.
- The default port remains `47831` (an unassigned high port in the IANA user/registered range `1024–49151`, avoiding common developer ports and well-known services) and remains overridable via `STITCH_ORCHESTRATOR_PORT`. *Amended 2026-12-14: the default is now `27831`; see "Amendment: default port" below.*
- CLI `start` and `doctor` verify `health.service === "stitch-orchestrator"`. If another service responds on the configured port, the CLI fails closed and directs the user to set `STITCH_ORCHESTRATOR_PORT=<free port>`.

### Automatic loopback dashboard session (Bearer-free UI on localhost)

- When the gateway is bound to loopback only (`allowLan: false`), `GET /` from a non-cross-site browser navigation (`Sec-Fetch-Site` is not `cross-site` or `same-site`) automatically creates a short-lived in-memory dashboard session and sets `Set-Cookie: stitch_dash_session=<sid>; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200` plus an embedded per-session CSRF token.
- Loopback dashboard API requests authenticated by this cookie enforce four simultaneous checks:
  1. Loopback `Host` header (blocks DNS rebinding).
  2. Allowed same-origin `Origin` header.
  3. `Sec-Fetch-Site: same-origin` (or `none` on `GET`/`HEAD` only).
  4. Constant-time `X-Stitch-CSRF` header verification on every mutating method (`POST`, `PUT`, `PATCH`, `DELETE`).
- When `allowLan: true`, the gateway never issues an automatic dashboard session cookie; the dashboard falls back to explicit Bearer token authentication stored in `sessionStorage` only.
- `/mcp` continues to require `Authorization: Bearer <agentToken>` in all modes. `stitch-orchestrator init --apply` automates configuring the HTTP MCP URL and header once per coding agent without printing credentials into chat transcripts.

### 1-click localhost extension pairing with explicit approval

- On loopback (`allowLan: false`), the extension popup offers **1-click connect (localhost)** alongside the manual pairing code fallback (retained for CLI, headless, and LAN setups).
- Clicking **1-click connect (localhost)** executes in the MV3 background service worker:
  1. `POST /api/v1/pairing/request` (strictly requires a valid `chrome-extension://<32-char-id>` `Origin` header; returns `requestId`, single-holder `pollToken`, and same-origin `approveUrl`).
  2. Opens `http://127.0.0.1:<port>/?approve=<requestId>` in Chrome after validating `approveUrl.origin === gatewayHttpUrl.origin`.
  3. Polls `GET /api/v1/pairing/request/:id` with `X-Pairing-Poll-Token` until approved, rejected, or expired (2-minute TTL).
- The user clicks **Approve pairing** once in the auto-unlocked local dashboard (`POST /api/v1/pairing/requests/:id/approve`, protected by cookie + `Sec-Fetch-Site` + `X-Stitch-CSRF` and inaccessible via extension CORS).
- The gateway delivers the newly issued browser credential exactly once on the next matching poll, immediately deletes it from memory, and the extension saves it in `chrome.storage.local` and connects over `/ws` using first-frame `hello` authentication.

## 3. Security impact

- **Websites / cross-site scripts:** Blocked from reading or mutating gateway endpoints by `Host`, `Origin`, `SameSite=Strict`, `Sec-Fetch-Site`, `X-Stitch-CSRF`, and `X-Frame-Options: DENY`.
- **Unrelated Chrome extensions:** Cannot approve their own pairing request (approval endpoints are excluded from extension CORS and require the same-origin dashboard session + CSRF token) and cannot read another extension's token without its per-request `pollToken`.
- **Single-user convenience:** Opening the dashboard requires zero manual token copying on localhost; pairing the Chrome extension requires two clicks once per browser profile, and stays connected across restarts.

## Amendment: default port (2026-12-14)

The default port moved from `47831` to `27831` ([issue #22](https://github.com/tazzat-hub/stitch-orchestrator/issues/22)). On Windows, WSL in mirrored networking mode reserves the Linux ephemeral port range for itself while WSL runs (`44620–48715` on the affected machine), and Hyper-V/WinNAT reserve blocks from the Windows dynamic range (`49152–65535`). Those reservations do not always appear in `netsh int ipv4 show excludedportrange`, so `47831` looked free but could not be bound. `27831` is below both the Linux default ephemeral range (`32768–60999`) and the Windows dynamic range, and is unassigned in the IANA registry. `STITCH_ORCHESTRATOR_PORT` still overrides it, and `start` now reports the gateway's bind error instead of a generic health timeout.

# Technical proof-of-concept plans (POC A and POC B)

Both proofs of concept must complete with sanitized evidence before building the full M3 gateway. All live browser tests must target a disposable Stitch project containing synthetic demo screens only.

---

## POC A — Popup-independent execution (M1)

### Goal
Prove that a local service can trigger safe, verified prompt preparation and explicit single submission through the MV3 extension while the popup window is closed, without regressing offline manual operation.

### Technical questions to answer with evidence
1. **Focus requirement:** Does `document.execCommand('insertText')` + Tiptap `@` mention dropdown work in a background tab or unfocused Chrome window on Windows, or does Stitch require tab activation and/or window focus?
2. **MV3 service worker lifetime:** Does a 20-second WebSocket heartbeat keep the MV3 background coordinator connected across idle windows (>60s) and recover cleanly after forced service-worker termination (`chrome://serviceworker-internals`)?
3. **Checkpoint durability:** Does persisting job/step state in `chrome.storage.local` allow clean recovery and popup rehydration if the popup closes or the service worker restarts mid-job?

### Minimal architecture for POC A
- Extract execution ownership from `apps/extension/panel.js` into `apps/extension/coordinator.js` loaded by `background.js`.
- Add `"storage"` permission to `manifest.json` (no other new permissions unless verified necessary).
- Keep `panel.js` as a thin manual UI communicating with `coordinator.js` via `chrome.runtime` messages/ports.
- Build a disposable local test harness (`scripts/poc-a-harness.mjs` or test fixture) on `127.0.0.1` with a one-time pairing token and minimal authenticated WebSocket protocol.

### Test matrix (8 required scenarios)

| # | Scenario | Expected outcome |
|---|---|---|
| A1 | Chrome open, popup closed, Stitch tab open | Harness sends `prepare` (no send) with `@0001` + multiline text; coordinator resolves chip, verifies exact draft, returns structured result. |
| A2 | No existing Stitch tab (`openIfMissing: true`) | Coordinator opens exact allowlisted `https://stitch.google.com/projects/<id>`, deduplicates concurrent opens, waits for editor readiness, prepares prompt. |
| A3 | Multiple Stitch tabs open (two projects + duplicate tab) | Targets exact bound project/tab; refuses ambiguous duplicate tab unless explicitly disambiguated. |
| A4 | Background tab & unfocused Chrome window | Test with and without `tabs.update`/`windows.update`; record whether `@` dropdown opens reliably or requires foreground focus. |
| A5 | Native references (repeated + missing policy) | Repeated `@0001` resolves twice; missing `@9999` stops in `strict` mode and retains verbatim text in `keep-literal` mode. |
| A6 | Manual mode with gateway offline | Stop harness; open popup; prepare and clear work identically to v0.4.0 with zero gateway errors blocking manual flow. |
| A7 | Popup closed mid-preparation, then reopened | Start prepare from popup, close popup immediately; coordinator completes preparation uninterrupted; reopening popup displays accurate completed state. |
| A8 | Conflicting manual and remote operations | Start remote prepare, attempt manual prepare/clear on same project (and vice versa); second caller fails closed with `PROJECT_LOCKED` / busy error without corrupting draft. |

### Exit criteria
- All 8 scenarios executed and documented with pass/fail notes and observed focus behavior.
- One explicit `autoSubmit: true` run on a disposable project sends exactly once, with zero duplicate or unintended Sends.
- All 46 existing baseline unit/mock tests still pass, plus new unit tests for `coordinator.js` locking and checkpointing.

---

## POC B — Generation lifecycle observation & official MCP matrix (M2)

### Goal
Establish verified, evidence-backed signals for Stitch generation lifecycle states and exact official MCP `DESIGN_V2` capabilities before designing M3 reconciliation logic.

### Part 1 — Official Stitch MCP capability matrix
Against a disposable `DESIGN_V2` project, test and record (with client name, version, tool name, project type, and sanitized error text):
1. Read/inventory: `list_projects`, `get_project`, `list_screens`, `get_screen`, `download_file`.
2. Canvas metadata: `update_project` (`screen_instances` label/x/y/hidden merge behavior, `groupId`/`groupName`, `TEXT_INSTANCE`), `update_screen`.
3. Generation/editing: `generate_screen_from_text`, `edit_screens`, `generate_variants` (verify whether each succeeds, errors with a `DESIGN_V2`-specific code, or diverges from browser chat behavior).

### Part 2 — Sanitized browser lifecycle traces
Using a read-only DOM/network observer script in the disposable project (never logging prompt text, cookies, auth headers, or private project IDs), capture timestamped state transitions for:

1. **Send acceptance:** What changes immediately after clicking Send (editor clears, user message appears, Stop/Cancel control appears, Send disables, streaming indicator appears)?
2. **In-progress signals:** Reliable DOM/ARIA indicators that generation is actively running vs idle.
3. **New screen creation:** How new screens appear in chat/canvas and how quickly they appear in official MCP `list_screens` / `get_project` (measure eventual consistency lag).
4. **Screen editing:** Observable difference between editing an existing `@NNNN` screen vs creating a new screen.
5. **Text-only response:** How a conversational reply with zero screen mutations finishes (prevents false "missing screen" errors).
6. **Confirmed failure & quota exhaustion:** Exact UI states/elements for generation error and quota limit.
7. **Interruptions:** Page reload mid-generation, tab navigation away and back, hidden/background tab throttling, browser disconnect/reconnect, and late completion after deadline expiry.

### Output artifacts
- Sanitized JSON/Markdown trace fixtures committed under `tests/fixtures/lifecycle/` (synthetic IDs only).
- Decision table mapping observed signals → protocol state (`generating`, `reconciling`, `completed`, `failed`, `completion_uncertain`) with confidence level and false-positive analysis.
- Explicit list of states that cannot be observed reliably and must return `completion_uncertain` rather than guessing completion.

# Protocol v1 (proposed)

Use the official MCP SDK and negotiate Streamable HTTP protocol versions. No stdio.

| Interface | Endpoint |
|---|---|
| MCP | `/mcp` |
| REST | `/api/v1` |
| Extension WebSocket | `/ws` |
| Replayable SSE | `/api/v1/events` |
| Local UI | `/` |
| Health | `/health` |
| Optional protected metrics | `/metrics` |

Validate Origin, Host and authentication. Limit request bodies and connection counts. Return structured MCP application errors with `isError` where appropriate; keep protocol and transport errors distinct.

## MCP tools (proposed names)

| Area | Tools |
|---|---|
| Browser | `browser_get_status`, `browser_list_sessions`, `browser_open_project`, `browser_activate_project` |
| Prompts | `browser_prepare_prompt`, `browser_submit_prompt` |
| Jobs | `browser_get_job`, `browser_wait_for_generation`, `browser_get_job_events`, `browser_cancel_job` |
| Recovery | `browser_reconcile_job`, `browser_resume_monitoring` |
| Reservations | `project_acquire_lock`, `project_release_lock` |
| Diagnostics | `doctor_run` |

Optional browser_launch only where a configured local launcher exists. Avoid duplicating official asset or canvas APIs. All tools have input/output schemas, side-effect annotations and descriptions; enforce policy server-side, not via annotations alone.

## REST

- `GET /health`
- `GET /api/v1/sessions`
- `POST /api/v1/projects/open`
- `POST /api/v1/jobs`
- `GET /api/v1/jobs/:id`
- `GET /api/v1/jobs/:id/events`
- `POST /api/v1/jobs/:id/cancel`
- `POST /api/v1/jobs/:id/reconcile`
- `GET /api/v1/events`

Add lock endpoints as necessary. HTTP error mappings: authentication 401/403, validation 400, conflicts 409, unavailable 503, bounded wait timeout as explicit job status or 504 with known job ID. A transport failure does not establish that a mutation failed.

## Job request

Required: projectId (string), prompt (string, size bounded), idempotencyKey (opaque scoped to authenticated caller), mode (prepare or submit), missingReferencePolicy (`strict` default for agents; `keep-literal` for review; `send-literal` explicit), openIfMissing (boolean), deadlineMs (bounded). Optional browserSessionId, tabId hint, expected inventory/draft revision and reservation token. User-authorized scope and explicit auto-submit required; no implicit Send. The same idempotency key and canonical request hash return the same job; a different payload conflicts. The client persists the key before sending the request. If the HTTP response is lost, query or retry with that key, never a new one.

## Job response

Return jobId, provider, projectId, state, timestamps, connectivity state, reference counts and ordered resolution evidence, sideEffectStatus (none/possible/observed), promptSubmitted (true/false/null), safeToRetry, error where present, traceId. Results include official resource IDs when observed, human references, titles, source of evidence, attribution confidence, and inventory snapshots/diff. Do not invent IDs or infer causation solely from an inventory diff. Distinguish screen creation, screen edits, text-only responses and unknown outcomes. Record phase timings separately from Stitch generation. Use monotonic durations within components and wall clock for cross-process chronology; do not subtract unrelated monotonic clocks.

## State machine

accepted -> preflight -> preparing -> verifying -> prepared (manual or prepare-only)
or -> send_intent_recorded -> send_dispatched -> generating -> reconciling -> completed.

Other states: waiting_for_prerequisite, observation_interrupted, failed, cancelled, timed_out, submission_uncertain, completion_uncertain. Track connectivity separately. A wait call may time out while the job continues. Cancellation before Send stops work safely; after Send cancels monitoring only unless actual Stitch cancellation is confirmed. Record durable intent before Send and treat any crash in the intent-to-ack window as uncertain unless contrary evidence proves no effect. Never resend on uncertainty. Durable uncertainty reservations survive lease expiry/restart.

## Browser protocol

Versioned envelopes: protocolVersion, messageId, sessionId, command/jobId, sequence, type, payload. Authenticate handshake and negotiate capabilities; no execution until compatible. Deduplicate commands and acknowledgments by ID; reject stale session/target commands. Heartbeat and bounded reconnect, replay events from durable cursor. On gaps, fetch snapshot; ordered events with monotonically increasing per-job sequence. Durable gateway transitions are transactional with event recording. Extend leases only for valid owners and use fencing tokens in gateway-controlled execution. Google mutations cannot be guaranteed exactly once; prevent blind duplicate dispatch and report unknown outcomes.

## Native references

Match unique four-digit `@NNNN` label prefixes or exact `@{Exact screen title}` references (both implemented in v0.4.0 `core.js`). No fuzzy matching. Verify actual native chip resource IDs and final ordered occurrences including repetitions and multiline text. Distinguish missing from ambiguous references. Ambiguity and verification failures always block. Literal skip only via explicit policy (`keep-literal` holds auto-submit for review; `strict` default for agent workflows; `send-literal` requires explicit authorization). Protect existing drafts, attachments and user changes; no silent clear. Use exact project/frame/editor binding and validate immediately before send. Do not creatively rewrite prompts.

See RECOVERY.md and packages/protocol/error-catalog.json for error contract. All names and schemas are proposed until implementation and compatibility tests.

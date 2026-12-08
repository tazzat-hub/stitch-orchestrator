# Protocol v1 — proposed contract

Use official MCP SDK and negotiated Streamable HTTP at /mcp, no stdio. REST at /api/v1, extension WebSocket at /ws, replayable SSE at /api/v1/events, local UI at /, health at /health, optional protected /metrics. Validate Origin/Host and authentication, bound body sizes and connection counts. MCP application errors return structured content with isError where appropriate; protocol/transport errors remain distinct.

## MCP tools (proposed names)

browser_get_status; browser_list_sessions; browser_open_project; browser_activate_project; browser_prepare_prompt; browser_submit_prompt; browser_get_job; browser_wait_for_generation; browser_get_job_events; browser_cancel_job; browser_reconcile_job; browser_resume_monitoring; project_acquire_lock; project_release_lock; doctor_run. Optional browser_launch only where a configured local launcher exists. Avoid duplicating official asset or canvas APIs. All tools have input/output schemas, side-effect annotations and descriptions; enforce policy server-side, not via annotations alone.

## REST

GET /health; GET /api/v1/sessions; POST /api/v1/projects/open; POST /api/v1/jobs; GET /api/v1/jobs/:id; GET /api/v1/jobs/:id/events; POST /api/v1/jobs/:id/cancel; POST /api/v1/jobs/:id/reconcile; GET /api/v1/events. Add lock endpoints as necessary. HTTP error mappings: authentication 401/403, validation 400, conflicts 409, unavailable 503, bounded wait timeout as explicit job status or 504 with known job ID. Never imply mutation failure from transport status alone.

## Job request

Required: projectId (string), prompt (string, size bounded), idempotencyKey (opaque scoped to authenticated caller), mode (prepare or submit), missingReferencePolicy (strict default for agents; literal-review; literal-allow-submit explicit), openIfMissing (boolean), deadlineMs (bounded). Optional browserSessionId, tabId hint, expected inventory/draft revision and reservation token. User-authorized scope and explicit auto-submit required; no implicit Send. Idempotency same key + canonical request hash returns same job; different payload yields conflict. Client must persist key before request; on lost HTTP response query/retry same key, never create a new one.

## Job response

Return jobId, provider, projectId, state, timestamps, connectivity state, reference counts and ordered resolution evidence, sideEffectStatus (none/possible/observed), promptSubmitted (true/false/null), safeToRetry, error where present, traceId. Results include official resource IDs when observed, human references, titles, source of evidence, attribution confidence, and inventory snapshots/diff. Do not invent IDs or claim causal attribution from inventory diff alone. Distinguish screen creation, screen edits, text-only responses and unknown outcomes. Timings per phase plus Stitch generation separately; monotonic duration per component, wall clock for cross-process chronology, do not subtract unrelated monotonic clocks.

## State machine

accepted -> preflight -> preparing -> verifying -> prepared (manual or prepare-only)
or -> send_intent_recorded -> send_dispatched -> generating -> reconciling -> completed.

Other states: waiting_for_prerequisite, observation_interrupted, failed, cancelled, timed_out, submission_uncertain, completion_uncertain. Connectivity is separate. A wait call may time out while the job continues. Cancellation before Send stops work safely; after Send cancels monitoring only unless actual Stitch cancellation is confirmed. Record durable intent before Send and treat any crash in the intent-to-ack window as uncertain unless contrary evidence proves no effect. Never resend on uncertainty. Durable uncertainty reservations survive lease expiry/restart.

## Browser protocol

Versioned envelopes: protocolVersion, messageId, sessionId, command/jobId, sequence, type, payload. Authenticate handshake and negotiate capabilities; no execution until compatible. Deduplicate commands and acknowledgments by ID; reject stale session/target commands. Heartbeat and bounded reconnect, replay events from durable cursor. On gaps, fetch snapshot; ordered events with monotonically increasing per-job sequence. Durable gateway transitions are transactional with event recording. Extend leases only for valid owners and use fencing tokens in gateway-controlled execution. No guaranteed exactly-once Google mutation; aim for no blind duplicate dispatch and explicit unknown outcomes.

## Native references

Four-digit @NNNN exact prefix matching; unique labels, no fuzzy fallback. Verify actual native chip resource IDs and final ordered occurrences including repetitions and multiline text. Test whether title references are implemented before advertising. Missing/ambiguous distinction; ambiguity and verification failures always block. Literal skip only via explicit policy, default review before Send; strict for agent workflows. Protect existing drafts, attachments and user changes; no silent clear. Use exact project/frame/editor binding and validate immediately before send. Do not creatively rewrite prompts.

See RECOVERY.md and packages/protocol/error-catalog.json for error contract. All names and schemas are proposed until implementation and compatibility tests.

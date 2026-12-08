# Recovery and operational errors

Return structured errors with code, category, message, recoverable, retryable, retryAfterMs (when applicable), requiresUserAction, suggestedActions (typed tool/CLI/user instructions with safe arguments), traceId, jobId if known, and operation side-effect status/safeToRetry. Never expose tokens or raw sensitive data. Error catalog is canonical for shared messages, skills, docs and tests; context determines retryability.

| Failure | Recovery |
|---|---|
| Gateway offline | Local CLI status/doctor/start; MCP cannot diagnose its own unreachable endpoint |
| Browser unreachable | Cannot infer closed Chrome from disconnect alone. Ask user to open Chrome/check extension or launch configured local profile only if authorized |
| No Stitch tabs | Open/reuse exact allowed project, verify authenticated editor, deduplicate |
| Extension disabled/unpaired | Guide installation/enable/pair; no endless retries |
| Auth expired / permission denied | Require user sign-in/permissions; verify same account/project before proceeding |
| Multiple tabs / changed target | Explicit disambiguation or validated existing binding, never write to wrong tab |
| Unsent draft | Stop, preserve contents; clear only with explicit authorization |
| Tab/browser closed pre-Send | Reconcile draft/checkpoint; resume preparation only when safe |
| Disconnection at Send | Mark submission uncertain, keep reservation, reconcile; no resend |
| Disconnection after Send | Continue durable job, resume observation and reconcile inventory |
| Gateway/worker restart | Recover checkpoint and event cursor; mark uncertain if evidence missing |
| Google quota/failure | Report observed failure or quota; no blind retry |
| Existing generation / competing writer | Report busy/lock conflict; inspect owner and bounded wait |
| UI changed | Fail closed, provide compatibility trace; no guessed selectors |
| Storage failure | Reject mutations if durable state cannot be persisted; report recovery |
| Version mismatch | Reject incompatible commands, update matching component |
| Agent disconnect | Already authorized job continues; reattach by job ID |
| Lost event | Replay after cursor; snapshot on gap |
| Timeout or late completion | Preserve job identity, reconcile later; no duplicate generation |

Backoff proposal: 1, 2, 4, 8, 16, 30 seconds capped with jitter. Operation-specific finite deadlines and circuit breaker; background reconnection may continue independently. Retry read-only calls/transient connectivity; open tab only with deduplication; prepare only after draft reconciliation; never blindly retry Send, official mutation, or destructive action. If deadline expires, return actionable state, not endless polling.

## Agent runbook

Inspect error, operation and job status; execute authorized suggested action; reuse original job ID/idempotency key. Do not bypass lock by switching providers. User-required actions are explicit (open Chrome, sign in, pair, authorize draft replacement). Uncertain outcome retains durable project protection even after normal lease expiry. Explicit audited manual resolution may release protection only with known residual risk. Do not report success until evidence supports it. A local gateway outage requires independent CLI, not another MCP call.

## Observation research gate

Capture sanitized real Stitch lifecycle traces: start, terminal state, new/edited screens, text-only results, quota/failure, navigation, hidden tabs, reload and interrupted generation. Record timestamps, DOM signals and inventory changes without prompt/credential leakage. Define confidence and attribution rules using evidence. Do not use a fixed delay or Send click as completion. Reconcile official inventory where available; eventual consistency may delay asset visibility. If terminal signal not reliable, report uncertainty. Live tests opt-in with disposable projects, no automatic generation during setup.

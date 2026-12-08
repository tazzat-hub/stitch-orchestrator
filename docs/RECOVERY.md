# Recovery and operational errors

Return a structured error containing `code`, `category`, `message`, `recoverable`, `retryable`, `retryAfterMs` when applicable, `requiresUserAction`, `suggestedActions` (typed tool, CLI or user instructions with safe arguments), `traceId`, known `jobId`, operation side-effect status and `safeToRetry`. Never expose tokens or raw sensitive data. The error catalog supplies shared messages for skills, docs and tests. Retry safety depends on the operation's actual state.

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

Proposed reconnect delays: 1, 2, 4, 8, 16 and 30 seconds, capped with jitter. Give each operation a finite deadline and a circuit breaker. Background reconnection may continue independently. Retry read-only calls/transient connectivity; open tab only with deduplication; prepare only after draft reconciliation; never blindly retry Send, official mutation, or destructive action. On deadline expiry, return the current state and next action.

## Agent runbook

1. Inspect the error, operation and job state.
2. Execute the suggested action only if authorized and safe. Reuse the original job ID and idempotency key.
3. Do not bypass a lock by switching providers.
4. Explain user actions explicitly: open Chrome, sign in, pair or authorize draft replacement.
5. Keep uncertain operations protected after lease expiry. Only explicit, audited manual resolution may release protection when the remaining risk is understood.
6. Report success only when supported by evidence. Diagnose an offline gateway with the independent CLI, not another MCP call.

## Generation observation

Capture sanitized real Stitch lifecycle traces: start, terminal state, new/edited screens, text-only results, quota/failure, navigation, hidden tabs, reload and interrupted generation. Record timestamps, DOM signals and inventory changes without prompt/credential leakage. Define confidence and attribution rules using evidence. A fixed delay or Send click does not prove completion. Reconcile official inventory where available; eventual consistency may delay asset visibility. If terminal signal not reliable, report uncertainty. Live tests opt-in with disposable projects, no automatic generation during setup.

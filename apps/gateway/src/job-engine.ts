import { EventEmitter } from 'node:events';
import {
  JobRequestSchema,
  canonicalRequestHash,
  createStructuredError,
  isTerminalJobState,
  type ErrorCode,
  type JobEventRecord,
  type JobRecord,
  type JobRequest,
  type JobState,
  type ResolvedChip,
  type StructuredError
} from '@tazzat/stitch-orchestrator-protocol';
import type { GatewayStore } from './store.js';
import type { ExtensionWsHub } from './ws-hub.js';

export interface JobEngineResult {
  ok: true;
  job: JobRecord;
  deduplicated?: boolean;
}

export interface JobEngineError {
  ok: false;
  error: StructuredError;
  job?: JobRecord;
}

export class JobEngine {
  public readonly events = new EventEmitter();

  constructor(
    private readonly store: GatewayStore,
    private readonly wsHub: ExtensionWsHub
  ) {
    this.events.setMaxListeners(100);
  }

  private emitEvent(ev: JobEventRecord): void {
    this.events.emit('event', ev);
    this.events.emit(`job:${ev.jobId}`, ev);
  }

  handleExtensionJobEvent(sessionId: string, raw: Record<string, unknown>): void {
    const jobId = typeof raw.jobId === 'string' ? raw.jobId : null;
    if (!jobId) return;
    const job = this.store.getJob(jobId);
    if (!job) return;
    const type = typeof raw.type === 'string' ? raw.type : 'extension_event';
    const nextEvents = Array.isArray(raw.events) ? raw.events.filter((x): x is string => typeof x === 'string') : job.events;
    const observedNodeIds = Array.isArray(raw.observedNodeIds)
      ? raw.observedNodeIds.filter((x): x is string => typeof x === 'string')
      : job.observedNodeIds;

    // Apply post-send lifecycle transitions reported by the extension observer
    const LIFECYCLE_STATES = new Set<JobState>([
      'generating',
      'reconciling',
      'waiting_for_prerequisite',
      'observation_interrupted',
      'completion_uncertain',
      'failed'
    ]);
    const rawState = typeof raw.state === 'string' ? (raw.state as JobState) : null;
    let nextState: JobState = job.state;
    if (
      rawState &&
      LIFECYCLE_STATES.has(rawState) &&
      ['send_dispatched', 'generating', 'observation_interrupted'].includes(job.state)
    ) {
      nextState = rawState;
    }

    const patch: Parameters<GatewayStore['updateJob']>[1] = {
      events: nextEvents,
      observedNodeIds,
      state: nextState
    };
    if (raw.error && typeof raw.error === 'object' && (nextState === 'failed' || nextState === 'completion_uncertain')) {
      patch.error = raw.error as StructuredError;
    }

    this.store.updateJob(job.jobId, patch);
    if (nextState === 'failed' || nextState === 'waiting_for_prerequisite') {
      this.store.releaseProjectLock(job.projectId, undefined, { jobId: job.jobId });
    }
    const ev = this.store.appendEvent(job.jobId, job.projectId, type, nextState, {
      sessionId,
      ...(observedNodeIds.length > 0 ? { observedNodeIds } : {}),
      ...(typeof raw.outcomeKind === 'string' ? { outcomeKind: raw.outcomeKind } : {}),
      ...(typeof raw.reason === 'string' ? { reason: raw.reason } : {}),
      ...(typeof raw.confidence === 'string' ? { confidence: raw.confidence } : {})
    });
    this.emitEvent(ev);
  }

  async submitJob(callerId: string, rawInput: unknown): Promise<JobEngineResult | JobEngineError> {
    const parsed = JobRequestSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        ok: false,
        error: createStructuredError('VERIFICATION_FAILED', parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; '))
      };
    }
    const req: JobRequest = parsed.data;
    const requestHash = canonicalRequestHash(req);

    // 1. Idempotency check (scoped to authenticated caller)
    const existing = this.store.getJobByIdempotency(callerId, req.idempotencyKey);
    if (existing) {
      if (existing.requestHash !== requestHash) {
        return {
          ok: false,
          error: createStructuredError(
            'IDEMPOTENCY_CONFLICT',
            'Idempotency key was already used with a different request payload. Inspect the existing job or use a new key for a new request.',
            { jobId: existing.jobId, traceId: existing.traceId }
          )
        };
      }
      return { ok: true, job: existing, deduplicated: true };
    }

    // 2. Cooperative project reservation & uncertainty guard check
    const lockAttempt = this.store.acquireProjectLock({
      projectId: req.projectId,
      owner: callerId,
      reservationToken: req.reservationToken,
      ttlMs: Math.max(req.deadlineMs, 60000),
      reason: `Job (${req.mode})`
    });
    if (!lockAttempt.ok) {
      const code: ErrorCode = lockAttempt.existing.uncertain ? 'SUBMISSION_UNCERTAIN' : 'PROJECT_LOCKED';
      const msg = lockAttempt.existing.uncertain
        ? `Project ${req.projectId} is blocked by uncertain job ${lockAttempt.existing.jobId}. Reconcile or explicitly resolve before dispatching new mutations.`
        : `Project ${req.projectId} is currently locked by ${lockAttempt.existing.owner} (job ${lockAttempt.existing.jobId ?? 'manual reservation'}).`;
      return {
        ok: false,
        error: createStructuredError(code, msg, {
          jobId: lockAttempt.existing.jobId ?? undefined,
          sideEffectStatus: lockAttempt.existing.uncertain ? 'possible' : 'none',
          safeToRetry: false
        })
      };
    }

    // 3. Ensure a paired browser extension session is online BEFORE mutating job state
    const session = this.wsHub.pickSession(req.browserSessionId);
    if (!session) {
      if (!req.reservationToken) {
        this.store.releaseProjectLock(req.projectId, lockAttempt.lock.reservationToken);
      }
      return {
        ok: false,
        error: createStructuredError(
          'BROWSER_UNREACHABLE',
          'No paired Chrome extension session is connected. Open Chrome, verify the extension is enabled and paired, and enable Remote MCP.'
        )
      };
    }

    // 4. Persist accepted job record
    const job = this.store.createJob({
      callerId,
      idempotencyKey: req.idempotencyKey,
      requestHash,
      projectId: req.projectId,
      mode: req.mode,
      missingReferencePolicy: req.missingReferencePolicy
    });
    this.store.acquireProjectLock({
      projectId: req.projectId,
      owner: callerId,
      jobId: job.jobId,
      reservationToken: lockAttempt.lock.reservationToken,
      ttlMs: Math.max(req.deadlineMs, 60000)
    });
    this.store.updateJob(job.jobId, { browserSessionId: session.sessionId });
    this.emitEvent(this.store.listJobEvents(job.jobId, 0, 1)[0]!);

    // 5. Persist Send intent BEFORE WS dispatch when mode === 'submit'
    const isSubmit = req.mode === 'submit';
    if (isSubmit) {
      const intentAt = Date.now();
      this.store.updateJob(job.jobId, {
        state: 'send_intent_recorded',
        sendIntentRecordedAt: intentAt
      });
      const ev = this.store.appendEvent(job.jobId, job.projectId, 'send_intent_recorded', 'send_intent_recorded', {
        sessionId: session.sessionId
      });
      this.emitEvent(ev);
    } else {
      this.store.updateJob(job.jobId, { state: 'preparing' });
      const ev = this.store.appendEvent(job.jobId, job.projectId, 'preparing_started', 'preparing', {
        sessionId: session.sessionId
      });
      this.emitEvent(ev);
    }

    // 6. Dispatch command to extension over authenticated WS
    let wsResult: Record<string, unknown>;
    try {
      wsResult = await this.wsHub.sendCommand(
        session.sessionId,
        'prepare_prompt',
        {
          jobId: job.jobId,
          projectId: req.projectId,
          prompt: req.prompt,
          autoSubmit: isSubmit,
          missingPolicy: req.missingReferencePolicy,
          openIfMissing: req.openIfMissing,
          focusMode: req.focusMode,
          clearFirst: req.clearExistingDraft,
          tabId: req.tabId
        },
        {
          commandId: `cmd_${job.jobId}`,
          timeoutMs: req.deadlineMs
        }
      );
    } catch (err) {
      if (isSubmit) {
        // Transport failure after send_intent_recorded => UNCERTAIN, preserve lock!
        const structured = createStructuredError(
          'SUBMISSION_UNCERTAIN',
          `Connection lost during Send dispatch: ${(err as Error).message}. Never resend automatically; reconcile Stitch first.`,
          { jobId: job.jobId, traceId: job.traceId, sideEffectStatus: 'possible', safeToRetry: false }
        );
        const updated = this.store.updateJob(job.jobId, {
          state: 'submission_uncertain',
          sideEffectStatus: 'possible',
          promptSubmitted: null,
          safeToRetry: false,
          error: structured
        })!;
        this.store.markProjectUncertain(job.projectId, job.jobId, 'Transport failure during Send dispatch');
        const ev = this.store.appendEvent(job.jobId, job.projectId, 'submission_uncertain', 'submission_uncertain', {
          error: structured
        });
        this.emitEvent(ev);
        return { ok: false, error: structured, job: updated };
      }

      const code: ErrorCode = (err as Error & { code?: ErrorCode }).code || 'CONNECTION_LOST';
      const structured = createStructuredError(code, (err as Error).message, {
        jobId: job.jobId,
        traceId: job.traceId,
        sideEffectStatus: 'none',
        safeToRetry: false
      });
      const updated = this.store.updateJob(job.jobId, {
        state: 'failed',
        sideEffectStatus: 'none',
        promptSubmitted: false,
        safeToRetry: false,
        error: structured
      })!;
      if (!req.reservationToken) {
        this.store.releaseProjectLock(job.projectId, lockAttempt.lock.reservationToken);
      }
      const ev = this.store.appendEvent(job.jobId, job.projectId, 'job_failed', 'failed', { error: structured });
      this.emitEvent(ev);
      return { ok: false, error: structured, job: updated };
    }

    // 7. Process extension result
    const extJob = (wsResult.job ?? {}) as Record<string, unknown>;
    const chips = Array.isArray(extJob.chips) ? (extJob.chips as ResolvedChip[]) : [];
    const skipped = Array.isArray(extJob.skipped) ? (extJob.skipped as string[]) : [];
    const events = Array.isArray(extJob.events) ? (extJob.events as string[]) : [];
    const tabId = typeof extJob.tabId === 'number' ? extJob.tabId : null;

    if (!wsResult.ok) {
      const extErr = (wsResult.error ?? {}) as Record<string, unknown>;
      const rawCode = typeof extErr.code === 'string' ? (extErr.code as ErrorCode) : 'VERIFICATION_FAILED';
      const isUncertain = rawCode === 'SUBMISSION_UNCERTAIN' || extJob.state === 'submission_uncertain';
      const nextState: JobState = isUncertain ? 'submission_uncertain' : extJob.state === 'cancelled' ? 'cancelled' : 'failed';
      const structured = createStructuredError(
        rawCode,
        typeof extErr.message === 'string' ? extErr.message : 'Browser execution failed.',
        {
          jobId: job.jobId,
          traceId: job.traceId,
          sideEffectStatus: isUncertain ? 'possible' : 'none',
          safeToRetry: false
        }
      );
      const updated = this.store.updateJob(job.jobId, {
        state: nextState,
        sideEffectStatus: isUncertain ? 'possible' : 'none',
        promptSubmitted: isUncertain ? null : false,
        safeToRetry: false,
        chips,
        skipped,
        events,
        tabId,
        error: structured
      })!;
      if (isUncertain) {
        this.store.markProjectUncertain(job.projectId, job.jobId, structured.message);
      } else if (!req.reservationToken) {
        this.store.releaseProjectLock(job.projectId, lockAttempt.lock.reservationToken);
      }
      const ev = this.store.appendEvent(job.jobId, job.projectId, isUncertain ? 'submission_uncertain' : 'job_failed', nextState, {
        error: structured
      });
      this.emitEvent(ev);
      return { ok: false, error: structured, job: updated };
    }

    const promptSubmitted = Boolean(extJob.promptSubmitted);
    const nextState: JobState = promptSubmitted ? 'send_dispatched' : 'prepared';
    const updated = this.store.updateJob(job.jobId, {
      state: nextState,
      sideEffectStatus: promptSubmitted ? 'observed' : 'none',
      promptSubmitted,
      safeToRetry: false,
      chips,
      skipped,
      events,
      tabId,
      error: null
    })!;
    if (!promptSubmitted && !req.reservationToken) {
      this.store.releaseProjectLock(job.projectId, lockAttempt.lock.reservationToken);
    }
    const ev = this.store.appendEvent(job.jobId, job.projectId, promptSubmitted ? 'send_dispatched' : 'job_prepared', nextState, {
      chipCount: chips.length,
      skippedCount: skipped.length,
      tabId
    });
    this.emitEvent(ev);
    return { ok: true, job: updated };
  }

  async waitForJob(jobId: string, timeoutMs = 30000, opts: { stopOnReconciling?: boolean } = {}): Promise<{
    job: JobRecord | null;
    timedOut: boolean;
  }> {
    const bounded = Math.max(100, Math.min(300000, timeoutMs));
    const stopOnReconciling = opts.stopOnReconciling !== false;
    const isDone = (state: JobState) => isTerminalJobState(state) || (stopOnReconciling && state === 'reconciling');

    const current = this.store.getJob(jobId);
    if (!current) return { job: null, timedOut: false };
    if (isDone(current.state)) {
      return { job: current, timedOut: false };
    }

    return new Promise(resolve => {
      const done = (timedOut: boolean) => {
        clearTimeout(timer);
        this.events.off(`job:${jobId}`, onEvent);
        resolve({ job: this.store.getJob(jobId), timedOut });
      };
      const onEvent = () => {
        const latest = this.store.getJob(jobId);
        if (!latest || isDone(latest.state)) {
          done(false);
        }
      };
      const timer = setTimeout(() => done(true), bounded);
      this.events.on(`job:${jobId}`, onEvent);
    });
  }

  async cancelJob(jobId: string): Promise<{ ok: boolean; job: JobRecord | null; monitoringOnly: boolean; error?: StructuredError }> {
    const job = this.store.getJob(jobId);
    if (!job) {
      return {
        ok: false,
        job: null,
        monitoringOnly: false,
        error: createStructuredError('PROJECT_NOT_FOUND', `Unknown job ${jobId}.`)
      };
    }

    if (job.browserSessionId && this.wsHub.pickSession(job.browserSessionId)) {
      try {
        await this.wsHub.sendCommand(job.browserSessionId, 'cancel_job', { jobId }, { timeoutMs: 5000 });
      } catch {
        // Best-effort cancel signal.
      }
    }

    const postSend = ['send_dispatched', 'generating', 'reconciling', 'completed', 'submission_uncertain'].includes(job.state);
    if (postSend) {
      const ev = this.store.appendEvent(job.jobId, job.projectId, 'monitoring_cancelled', job.state, {
        note: 'Monitoring stopped; Stitch server execution may still be in progress.'
      });
      this.emitEvent(ev);
      return { ok: true, job: this.store.getJob(jobId), monitoringOnly: true };
    }

    const updated = this.store.updateJob(jobId, { state: 'cancelled' })!;
    this.store.releaseProjectLock(job.projectId, undefined, { jobId });
    const ev = this.store.appendEvent(job.jobId, job.projectId, 'job_cancelled', 'cancelled', {});
    this.emitEvent(ev);
    return { ok: true, job: updated, monitoringOnly: false };
  }

  async reconcileJob(
    jobId: string,
    opts: {
      observedScreenIds?: string[];
      resolveUncertain?: boolean;
      resolutionReason?: string;
      markCompleted?: boolean;
    } = {}
  ): Promise<{ ok: boolean; job: JobRecord | null; observation?: unknown; error?: StructuredError }> {
    const job = this.store.getJob(jobId);
    if (!job) {
      return {
        ok: false,
        job: null,
        error: createStructuredError('PROJECT_NOT_FOUND', `Unknown job ${jobId}.`)
      };
    }

    let observation: unknown = null;
    if (job.browserSessionId && this.wsHub.pickSession(job.browserSessionId)) {
      try {
        observation = await this.wsHub.sendCommand(job.browserSessionId, 'observe_job', { jobId }, { timeoutMs: 10000 });
      } catch {
        observation = { ok: false, reason: 'Could not query live browser observer.' };
      }
    }

    const newNodes = opts.observedScreenIds ?? job.observedNodeIds;
    if (opts.resolveUncertain && (job.state === 'submission_uncertain' || job.state === 'completion_uncertain')) {
      const reason = opts.resolutionReason || 'Explicit audited reconciliation';
      const nextState: JobState = opts.markCompleted ? 'completed' : 'failed';
      const updated = this.store.updateJob(jobId, {
        state: nextState,
        observedNodeIds: newNodes,
        error: opts.markCompleted ? null : job.error
      })!;
      this.store.releaseProjectLock(job.projectId, undefined, { forceUncertain: true });
      if (job.browserSessionId && this.wsHub.pickSession(job.browserSessionId)) {
        await this.wsHub.sendCommand(job.browserSessionId, 'resolve_uncertain', { projectId: job.projectId, reason }, { timeoutMs: 5000 }).catch(() => null);
      }
      const ev = this.store.appendEvent(job.jobId, job.projectId, 'uncertain_resolved', nextState, {
        reason,
        observedScreenIds: newNodes
      });
      this.emitEvent(ev);
      return { ok: true, job: updated, observation };
    }

    if (opts.markCompleted && (job.state === 'send_dispatched' || job.state === 'generating' || job.state === 'reconciling')) {
      const updated = this.store.updateJob(jobId, {
        state: 'completed',
        observedNodeIds: newNodes,
        sideEffectStatus: 'observed',
        promptSubmitted: true,
        error: null
      })!;
      this.store.releaseProjectLock(job.projectId, undefined, { jobId });
      const ev = this.store.appendEvent(job.jobId, job.projectId, 'job_completed', 'completed', {
        observedScreenIds: newNodes
      });
      this.emitEvent(ev);
      return { ok: true, job: updated, observation };
    }

    const ev = this.store.appendEvent(job.jobId, job.projectId, 'job_reconciled', job.state, {
      observedScreenIds: newNodes
    });
    this.emitEvent(ev);
    return { ok: true, job: this.store.getJob(jobId), observation };
  }
}

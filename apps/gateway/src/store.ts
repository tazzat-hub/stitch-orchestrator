import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  createStructuredError,
  type JobEventRecord,
  type JobMode,
  type JobRecord,
  type JobState,
  type MissingPolicy,
  type ProjectLockRecord,
  type ResolvedChip,
  type SideEffectStatus,
  type StructuredError
} from '@stitch-orchestrator/protocol';

export type CredentialKind = 'agent' | 'browser' | 'dashboard';

export interface CredentialRecord {
  id: string;
  kind: CredentialKind;
  label: string;
  subjectId: string;
  scopes: string[];
  projectScope: string[] | null;
  createdAt: number;
  expiresAt: number | null;
  revokedAt: number | null;
  lastUsedAt: number | null;
}

export interface IssuedCredential {
  record: CredentialRecord;
  token: string; // Returned only once at issuance; only SHA-256 hash is stored.
}

export interface PairingCodeResult {
  pairingCode: string;
  expiresAt: number;
}

export function hashSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

export class GatewayStore {
  private readonly db: DatabaseSync;
  private closed = false;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS jobs (
        job_id TEXT PRIMARY KEY,
        caller_id TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        request_hash TEXT NOT NULL,
        provider TEXT NOT NULL DEFAULT 'browser',
        project_id TEXT NOT NULL,
        mode TEXT NOT NULL,
        missing_policy TEXT NOT NULL,
        state TEXT NOT NULL,
        side_effect_status TEXT NOT NULL DEFAULT 'none',
        prompt_submitted INTEGER,
        safe_to_retry INTEGER NOT NULL DEFAULT 0,
        chips_json TEXT NOT NULL DEFAULT '[]',
        skipped_json TEXT NOT NULL DEFAULT '[]',
        events_json TEXT NOT NULL DEFAULT '[]',
        observed_nodes_json TEXT NOT NULL DEFAULT '[]',
        browser_session_id TEXT,
        tab_id INTEGER,
        trace_id TEXT NOT NULL,
        error_json TEXT,
        send_intent_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE(caller_id, idempotency_key)
      );

      CREATE INDEX IF NOT EXISTS idx_jobs_project_state ON jobs(project_id, state);
      CREATE INDEX IF NOT EXISTS idx_jobs_updated ON jobs(updated_at DESC);

      CREATE TABLE IF NOT EXISTS job_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        job_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        type TEXT NOT NULL,
        state TEXT NOT NULL,
        payload_json TEXT NOT NULL DEFAULT '{}',
        ts INTEGER NOT NULL,
        FOREIGN KEY (job_id) REFERENCES jobs(job_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_job_events_job_seq ON job_events(job_id, seq);

      CREATE TABLE IF NOT EXISTS project_locks (
        project_id TEXT PRIMARY KEY,
        owner TEXT NOT NULL,
        reservation_token TEXT NOT NULL,
        job_id TEXT,
        uncertain INTEGER NOT NULL DEFAULT 0,
        reason TEXT,
        acquired_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS projects (
        project_id TEXT PRIMARY KEY,
        name TEXT,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS hidden_projects (
        project_id TEXT PRIMARY KEY,
        hidden_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS credentials (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        label TEXT NOT NULL,
        subject_id TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        scopes_json TEXT NOT NULL DEFAULT '["*"]',
        project_scope_json TEXT,
        created_at INTEGER NOT NULL,
        expires_at INTEGER,
        revoked_at INTEGER,
        last_used_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS pairing_codes (
        code_hash TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        used_at INTEGER
      );
    `);
  }

  close(): void {
    if (!this.closed) {
      this.closed = true;
      this.db.close();
    }
  }

  // Startup crash recovery: never leave interrupted Send jobs unlocked or silently failed.
  recoverOnStartup(now = Date.now()): { uncertainJobs: string[]; failedJobs: string[] } {
    const uncertainJobs: string[] = [];
    const failedJobs: string[] = [];

    const inFlightSend = this.db
      .prepare(`SELECT job_id, project_id, trace_id FROM jobs WHERE state IN ('send_intent_recorded', 'send_dispatched')`)
      .all() as Array<{ job_id: string; project_id: string; trace_id: string }>;

    for (const row of inFlightSend) {
      const err = createStructuredError(
        'SUBMISSION_UNCERTAIN',
        'Gateway restarted after Send intent was persisted. Reconcile Stitch before retrying; never resend automatically.',
        { jobId: row.job_id, traceId: row.trace_id, sideEffectStatus: 'possible', safeToRetry: false }
      );
      this.updateJob(row.job_id, {
        state: 'submission_uncertain',
        sideEffectStatus: 'possible',
        promptSubmitted: null,
        safeToRetry: false,
        error: err
      });
      this.markProjectUncertain(row.project_id, row.job_id, 'Gateway restart during Send window', now);
      this.appendEvent(row.job_id, row.project_id, 'startup_recovery_uncertain', 'submission_uncertain', { error: err }, now);
      uncertainJobs.push(row.job_id);
    }

    const preSend = this.db
      .prepare(`SELECT job_id, project_id, trace_id FROM jobs WHERE state IN ('accepted', 'preflight', 'preparing', 'verifying')`)
      .all() as Array<{ job_id: string; project_id: string; trace_id: string }>;

    for (const row of preSend) {
      const err = createStructuredError(
        'RECOVERY_REQUIRED',
        'Gateway restarted before Send. Inspect Stitch draft before retrying.',
        { jobId: row.job_id, traceId: row.trace_id, sideEffectStatus: 'none', safeToRetry: false }
      );
      this.updateJob(row.job_id, {
        state: 'failed',
        sideEffectStatus: 'none',
        promptSubmitted: false,
        safeToRetry: false,
        error: err
      });
      this.releaseProjectLock(row.project_id, undefined, { jobId: row.job_id });
      this.appendEvent(row.job_id, row.project_id, 'startup_recovery_failed', 'failed', { error: err }, now);
      failedJobs.push(row.job_id);
    }

    return { uncertainJobs, failedJobs };
  }

  // --- Credentials & Pairing ---

  issueCredential(opts: {
    kind: CredentialKind;
    label: string;
    subjectId?: string;
    scopes?: string[];
    projectScope?: string[] | null;
    ttlMs?: number | null;
    explicitToken?: string;
  }): IssuedCredential {
    const now = Date.now();
    const id = `cred_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const subjectId = opts.subjectId || `${opts.kind}_${randomBytes(6).toString('hex')}`;
    const prefix = opts.kind === 'browser' ? 'sob_' : opts.kind === 'dashboard' ? 'sod_' : 'soa_';
    const token = opts.explicitToken || `${prefix}${randomBytes(24).toString('base64url')}`;
    const tokenHash = hashSecret(token);
    const scopes = opts.scopes ?? ['*'];
    const projectScope = opts.projectScope ?? null;
    const expiresAt = opts.ttlMs ? now + opts.ttlMs : null;

    this.db.prepare(`
      INSERT INTO credentials (id, kind, label, subject_id, token_hash, scopes_json, project_scope_json, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      opts.kind,
      opts.label,
      subjectId,
      tokenHash,
      JSON.stringify(scopes),
      projectScope ? JSON.stringify(projectScope) : null,
      now,
      expiresAt
    );

    return {
      token,
      record: {
        id,
        kind: opts.kind,
        label: opts.label,
        subjectId,
        scopes,
        projectScope,
        createdAt: now,
        expiresAt,
        revokedAt: null,
        lastUsedAt: null
      }
    };
  }

  verifyCredential(token: string, expectedKind?: CredentialKind): CredentialRecord | null {
    if (!token) return null;
    const row = this.db
      .prepare(`SELECT * FROM credentials WHERE token_hash = ?`)
      .get(hashSecret(token)) as Record<string, unknown> | undefined;
    if (!row) return null;
    if (row.revoked_at !== null && row.revoked_at !== undefined) return null;
    const now = Date.now();
    if (typeof row.expires_at === 'number' && row.expires_at <= now) return null;
    if (expectedKind && row.kind !== expectedKind) return null;

    this.db.prepare(`UPDATE credentials SET last_used_at = ? WHERE id = ?`).run(now, row.id as string);
    return this.mapCredential(row, now);
  }

  listCredentials(): CredentialRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM credentials ORDER BY created_at DESC`)
      .all() as Array<Record<string, unknown>>;
    return rows.map(r => this.mapCredential(r));
  }

  revokeCredential(id: string): CredentialRecord | null {
    const now = Date.now();
    const res = this.db
      .prepare(`UPDATE credentials SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL`)
      .run(now, id);
    if (res.changes === 0) return null;
    const row = this.db.prepare(`SELECT * FROM credentials WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
    return row ? this.mapCredential(row) : null;
  }

  private mapCredential(row: Record<string, unknown>, lastUsedOverride?: number): CredentialRecord {
    return {
      id: row.id as string,
      kind: row.kind as CredentialKind,
      label: row.label as string,
      subjectId: row.subject_id as string,
      scopes: JSON.parse((row.scopes_json as string) || '["*"]'),
      projectScope: row.project_scope_json ? JSON.parse(row.project_scope_json as string) : null,
      createdAt: row.created_at as number,
      expiresAt: (row.expires_at as number | null) ?? null,
      revokedAt: (row.revoked_at as number | null) ?? null,
      lastUsedAt: lastUsedOverride ?? ((row.last_used_at as number | null) ?? null)
    };
  }

  createPairingCode(ttlMs = 5 * 60 * 1000): PairingCodeResult {
    const now = Date.now();
    const raw = randomBytes(6).toString('hex').toUpperCase();
    const pairingCode = `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
    const expiresAt = now + ttlMs;
    this.db
      .prepare(`INSERT INTO pairing_codes (code_hash, created_at, expires_at) VALUES (?, ?, ?)`)
      .run(hashSecret(pairingCode), now, expiresAt);
    return { pairingCode, expiresAt };
  }

  consumePairingCode(pairingCode: string, extensionVersion = 'unknown'): IssuedCredential | null {
    const normalized = pairingCode.trim().toUpperCase();
    const now = Date.now();
    const hash = hashSecret(normalized);
    const res = this.db
      .prepare(`UPDATE pairing_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?`)
      .run(now, hash, now);
    if (res.changes !== 1) return null;

    return this.issueCredential({
      kind: 'browser',
      label: `Chrome extension (${extensionVersion})`,
      scopes: ['browser']
    });
  }

  // --- Jobs & Events ---

  getJobByIdempotency(callerId: string, idempotencyKey: string): JobRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM jobs WHERE caller_id = ? AND idempotency_key = ?`)
      .get(callerId, idempotencyKey) as Record<string, unknown> | undefined;
    return row ? this.mapJob(row) : null;
  }

  getJob(jobId: string): JobRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM jobs WHERE job_id = ?`)
      .get(jobId) as Record<string, unknown> | undefined;
    return row ? this.mapJob(row) : null;
  }

  listJobs(limit = 50, projectId?: string): JobRecord[] {
    const bounded = Math.max(1, Math.min(200, limit));
    const rows = projectId
      ? (this.db
          .prepare(`SELECT * FROM jobs WHERE project_id = ? ORDER BY updated_at DESC LIMIT ?`)
          .all(projectId, bounded) as Array<Record<string, unknown>>)
      : (this.db
          .prepare(`SELECT * FROM jobs ORDER BY updated_at DESC LIMIT ?`)
          .all(bounded) as Array<Record<string, unknown>>);
    return rows.map(r => this.mapJob(r));
  }

  createJob(input: {
    jobId?: string;
    callerId: string;
    idempotencyKey: string;
    requestHash: string;
    projectId: string;
    mode: JobMode;
    missingReferencePolicy: MissingPolicy;
    traceId?: string;
  }): JobRecord {
    const now = Date.now();
    const jobId = input.jobId || `job_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const traceId = input.traceId || `tr_${randomBytes(8).toString('hex')}`;

    this.db.prepare(`
      INSERT INTO jobs (
        job_id, caller_id, idempotency_key, request_hash, provider, project_id, mode,
        missing_policy, state, side_effect_status, prompt_submitted, safe_to_retry,
        trace_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'browser', ?, ?, ?, 'accepted', 'none', 0, 0, ?, ?, ?)
    `).run(
      jobId,
      input.callerId,
      input.idempotencyKey,
      input.requestHash,
      input.projectId,
      input.mode,
      input.missingReferencePolicy,
      traceId,
      now,
      now
    );

    const job = this.getJob(jobId)!;
    this.appendEvent(jobId, input.projectId, 'job_accepted', 'accepted', { mode: input.mode }, now);
    return job;
  }

  updateJob(
    jobId: string,
    patch: Partial<{
      state: JobState;
      sideEffectStatus: SideEffectStatus;
      promptSubmitted: boolean | null;
      safeToRetry: boolean;
      chips: ResolvedChip[];
      skipped: string[];
      events: string[];
      observedNodeIds: string[];
      browserSessionId: string | null;
      tabId: number | null;
      error: StructuredError | null;
      sendIntentRecordedAt: number | null;
    }>
  ): JobRecord | null {
    const current = this.getJob(jobId);
    if (!current) return null;
    const now = Date.now();
    const nextPromptSubmitted =
      patch.promptSubmitted !== undefined
        ? patch.promptSubmitted === null
          ? null
          : patch.promptSubmitted ? 1 : 0
        : current.promptSubmitted === null
          ? null
          : current.promptSubmitted ? 1 : 0;

    this.db.prepare(`
      UPDATE jobs SET
        state = ?,
        side_effect_status = ?,
        prompt_submitted = ?,
        safe_to_retry = ?,
        chips_json = ?,
        skipped_json = ?,
        events_json = ?,
        observed_nodes_json = ?,
        browser_session_id = ?,
        tab_id = ?,
        error_json = ?,
        send_intent_at = ?,
        updated_at = ?
      WHERE job_id = ?
    `).run(
      patch.state ?? current.state,
      patch.sideEffectStatus ?? current.sideEffectStatus,
      nextPromptSubmitted,
      (patch.safeToRetry ?? current.safeToRetry) ? 1 : 0,
      JSON.stringify(patch.chips ?? current.chips),
      JSON.stringify(patch.skipped ?? current.skipped),
      JSON.stringify(patch.events ?? current.events),
      JSON.stringify(patch.observedNodeIds ?? current.observedNodeIds),
      patch.browserSessionId !== undefined ? patch.browserSessionId : current.browserSessionId,
      patch.tabId !== undefined ? patch.tabId : current.tabId,
      patch.error !== undefined ? (patch.error ? JSON.stringify(patch.error) : null) : (current.error ? JSON.stringify(current.error) : null),
      patch.sendIntentRecordedAt !== undefined ? patch.sendIntentRecordedAt : current.sendIntentRecordedAt,
      now,
      jobId
    );
    return this.getJob(jobId);
  }

  appendEvent(
    jobId: string,
    projectId: string,
    type: string,
    state: JobState,
    payload: Record<string, unknown> = {},
    ts = Date.now()
  ): JobEventRecord {
    const seqRow = this.db
      .prepare(`SELECT COALESCE(MAX(seq), 0) AS max_seq FROM job_events WHERE job_id = ?`)
      .get(jobId) as { max_seq: number };
    const seq = (seqRow?.max_seq ?? 0) + 1;
    const info = this.db
      .prepare(`
        INSERT INTO job_events (job_id, project_id, seq, type, state, payload_json, ts)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      .run(jobId, projectId, seq, type, state, JSON.stringify(payload), ts);

    return {
      id: Number(info.lastInsertRowid),
      jobId,
      projectId,
      seq,
      type,
      state,
      payload,
      ts
    };
  }

  listJobEvents(jobId: string, afterSeq = 0, limit = 200): JobEventRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM job_events WHERE job_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?`)
      .all(jobId, afterSeq, Math.min(500, Math.max(1, limit))) as Array<Record<string, unknown>>;
    return rows.map(r => this.mapEvent(r));
  }

  listEventsSince(afterId = 0, limit = 200): JobEventRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM job_events WHERE id > ? ORDER BY id ASC LIMIT ?`)
      .all(afterId, Math.min(500, Math.max(1, limit))) as Array<Record<string, unknown>>;
    return rows.map(r => this.mapEvent(r));
  }

  private mapJob(row: Record<string, unknown>): JobRecord {
    return {
      jobId: row.job_id as string,
      callerId: row.caller_id as string,
      idempotencyKey: row.idempotency_key as string,
      requestHash: row.request_hash as string,
      provider: 'browser',
      projectId: row.project_id as string,
      mode: row.mode as JobMode,
      missingReferencePolicy: row.missing_policy as MissingPolicy,
      state: row.state as JobState,
      sideEffectStatus: row.side_effect_status as SideEffectStatus,
      promptSubmitted: row.prompt_submitted === null || row.prompt_submitted === undefined ? null : Boolean(row.prompt_submitted),
      safeToRetry: Boolean(row.safe_to_retry),
      chips: JSON.parse((row.chips_json as string) || '[]'),
      skipped: JSON.parse((row.skipped_json as string) || '[]'),
      events: JSON.parse((row.events_json as string) || '[]'),
      observedNodeIds: JSON.parse((row.observed_nodes_json as string) || '[]'),
      browserSessionId: (row.browser_session_id as string | null) ?? null,
      tabId: (row.tab_id as number | null) ?? null,
      traceId: row.trace_id as string,
      error: row.error_json ? JSON.parse(row.error_json as string) : null,
      sendIntentRecordedAt: (row.send_intent_at as number | null) ?? null,
      createdAt: row.created_at as number,
      updatedAt: row.updated_at as number
    };
  }

  private mapEvent(row: Record<string, unknown>): JobEventRecord {
    return {
      id: row.id as number,
      jobId: row.job_id as string,
      projectId: row.project_id as string,
      seq: row.seq as number,
      type: row.type as string,
      state: row.state as JobState,
      payload: JSON.parse((row.payload_json as string) || '{}'),
      ts: row.ts as number
    };
  }

  // --- Cooperative Project Reservations & Uncertain Locks ---

  getProjectLock(projectId: string, now = Date.now()): ProjectLockRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM project_locks WHERE project_id = ?`)
      .get(projectId) as Record<string, unknown> | undefined;
    if (!row) return null;
    const uncertain = Boolean(row.uncertain);
    const expiresAt = row.expires_at as number;
    // Durable uncertain locks NEVER expire automatically!
    if (!uncertain && expiresAt <= now) {
      this.db.prepare(`DELETE FROM project_locks WHERE project_id = ? AND uncertain = 0`).run(projectId);
      return null;
    }
    return this.mapLock(row);
  }

  listProjectLocks(now = Date.now()): ProjectLockRecord[] {
    this.db.prepare(`DELETE FROM project_locks WHERE uncertain = 0 AND expires_at <= ?`).run(now);
    const rows = this.db
      .prepare(`SELECT * FROM project_locks ORDER BY acquired_at DESC`)
      .all() as Array<Record<string, unknown>>;
    return rows.map(r => this.mapLock(r));
  }

  acquireProjectLock(opts: {
    projectId: string;
    owner: string;
    jobId?: string | null;
    ttlMs?: number;
    reservationToken?: string;
    reason?: string;
    now?: number;
  }): { ok: true; lock: ProjectLockRecord } | { ok: false; existing: ProjectLockRecord } {
    const now = opts.now ?? Date.now();
    const existing = this.getProjectLock(opts.projectId, now);
    if (existing) {
      if (!existing.uncertain && opts.reservationToken && existing.reservationToken === opts.reservationToken) {
        const nextExpiry = now + (opts.ttlMs ?? 120000);
        this.db
          .prepare(`UPDATE project_locks SET job_id = COALESCE(?, job_id), expires_at = ? WHERE project_id = ?`)
          .run(opts.jobId ?? null, nextExpiry, opts.projectId);
        return { ok: true, lock: this.getProjectLock(opts.projectId, now)! };
      }
      return { ok: false, existing };
    }

    const token = `res_${randomBytes(12).toString('hex')}`;
    const expiresAt = now + (opts.ttlMs ?? 120000);
    this.db.prepare(`
      INSERT INTO project_locks (project_id, owner, reservation_token, job_id, uncertain, reason, acquired_at, expires_at)
      VALUES (?, ?, ?, ?, 0, ?, ?, ?)
    `).run(opts.projectId, opts.owner, token, opts.jobId ?? null, opts.reason ?? null, now, expiresAt);

    return { ok: true, lock: this.getProjectLock(opts.projectId, now)! };
  }

  markProjectUncertain(projectId: string, jobId: string, reason: string, now = Date.now()): ProjectLockRecord {
    const existing = this.getProjectLock(projectId, now);
    if (existing) {
      this.db
        .prepare(`UPDATE project_locks SET uncertain = 1, job_id = ?, reason = ?, expires_at = ? WHERE project_id = ?`)
        .run(jobId, reason, now + 365 * 24 * 3600 * 1000, projectId);
    } else {
      this.db.prepare(`
        INSERT INTO project_locks (project_id, owner, reservation_token, job_id, uncertain, reason, acquired_at, expires_at)
        VALUES (?, 'uncertainty-guard', ?, ?, 1, ?, ?, ?)
      `).run(projectId, `unc_${randomBytes(8).toString('hex')}`, jobId, reason, now, now + 365 * 24 * 3600 * 1000);
    }
    return this.getProjectLock(projectId, now)!;
  }

  releaseProjectLock(
    projectId: string,
    reservationToken?: string,
    opts: { jobId?: string; forceUncertain?: boolean } = {}
  ): { released: boolean; blockedByUncertain?: boolean } {
    const existing = this.getProjectLock(projectId);
    if (!existing) return { released: false };
    if (existing.uncertain && !opts.forceUncertain) {
      return { released: false, blockedByUncertain: true };
    }
    if (!opts.forceUncertain) {
      if (reservationToken && existing.reservationToken !== reservationToken) return { released: false };
      if (opts.jobId && existing.jobId && existing.jobId !== opts.jobId) return { released: false };
    }
    this.db.prepare(`DELETE FROM project_locks WHERE project_id = ?`).run(projectId);
    return { released: true };
  }

  private mapLock(row: Record<string, unknown>): ProjectLockRecord {
    return {
      projectId: row.project_id as string,
      owner: row.owner as string,
      reservationToken: row.reservation_token as string,
      jobId: (row.job_id as string | null) ?? null,
      uncertain: Boolean(row.uncertain),
      reason: (row.reason as string | null) ?? null,
      acquiredAt: row.acquired_at as number,
      expiresAt: row.expires_at as number
    };
  }

  // --- Known Project Metadata (titles synced from extension + job history) ---

  upsertKnownProjects(entries: Array<{ projectId: string; name?: string | null }>): void {
    const now = Date.now();
    const unhide = this.db.prepare(`DELETE FROM hidden_projects WHERE project_id = ?`);
    const stmt = this.db.prepare(`
      INSERT INTO projects (project_id, name, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(project_id) DO UPDATE SET
        name = COALESCE(NULLIF(excluded.name, ''), projects.name),
        updated_at = excluded.updated_at
    `);
    for (const entry of entries) {
      const pid = typeof entry?.projectId === 'string' ? entry.projectId.trim() : '';
      if (!pid || pid.length > 128) continue;
      const cleanName = typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim().slice(0, 200) : null;
      // A project seen open in Chrome again reappears after "Remove from list".
      unhide.run(pid);
      stmt.run(pid, cleanName, now);
    }
  }

  listKnownProjects(): Array<{ projectId: string; name: string | null; updatedAt: number }> {
    const rows = this.db
      .prepare(`
        SELECT project_id, name, updated_at FROM projects
        UNION
        SELECT DISTINCT j.project_id, NULL AS name, MAX(j.updated_at) AS updated_at
        FROM jobs j
        WHERE NOT EXISTS (SELECT 1 FROM projects p WHERE p.project_id = j.project_id)
        GROUP BY j.project_id
        ORDER BY updated_at DESC
      `)
      .all() as Array<Record<string, unknown>>;
    const hidden = new Set(
      (this.db.prepare(`SELECT project_id FROM hidden_projects`).all() as Array<Record<string, unknown>>).map(r => r.project_id as string)
    );
    return rows
      .filter(r => !hidden.has(r.project_id as string))
      .map(r => ({
        projectId: r.project_id as string,
        name: (r.name as string | null) ?? null,
        updatedAt: Number(r.updated_at || 0)
      }));
  }

  /** Known projects with a summary of the data stored for each (used by the dashboard). */
  listProjectSummaries(): Array<{
    projectId: string;
    name: string | null;
    updatedAt: number;
    jobCount: number;
    eventCount: number;
    locked: boolean;
    activeJobs: number;
  }> {
    return this.listKnownProjects().map(p => {
      const counts = this.projectDataCounts(p.projectId);
      return { ...p, ...counts };
    });
  }

  projectDataCounts(projectId: string): { jobCount: number; eventCount: number; locked: boolean; activeJobs: number } {
    const jobCount = Number((this.db.prepare(`SELECT COUNT(*) AS n FROM jobs WHERE project_id = ?`).get(projectId) as { n: number }).n);
    const eventCount = Number((this.db.prepare(`SELECT COUNT(*) AS n FROM job_events WHERE project_id = ?`).get(projectId) as { n: number }).n);
    const locked = Boolean(this.db.prepare(`SELECT 1 FROM project_locks WHERE project_id = ?`).get(projectId));
    const activeJobs = Number(
      (this.db
        .prepare(`SELECT COUNT(*) AS n FROM jobs WHERE project_id = ? AND state IN ('accepted','preflight','preparing','verifying','send_intent_recorded','send_dispatched','generating','reconciling')`)
        .get(projectId) as { n: number }).n
    );
    return { jobCount, eventCount, locked, activeJobs };
  }

  /** "Remove from list": hide the project; job history is kept. It reappears when the extension sees it open in Chrome. */
  hideProject(projectId: string): void {
    this.db.prepare(`DELETE FROM projects WHERE project_id = ?`).run(projectId);
    this.db.prepare(`INSERT OR REPLACE INTO hidden_projects (project_id, hidden_at) VALUES (?, ?)`).run(projectId, Date.now());
  }

  /** "Delete all data": remove job history, events, lock record, saved name and hidden marker. */
  deleteProjectData(projectId: string): { jobs: number; events: number } {
    const { jobCount, eventCount } = this.projectDataCounts(projectId);
    this.db.exec('BEGIN');
    try {
      this.db.prepare(`DELETE FROM job_events WHERE project_id = ?`).run(projectId);
      this.db.prepare(`DELETE FROM jobs WHERE project_id = ?`).run(projectId);
      this.db.prepare(`DELETE FROM project_locks WHERE project_id = ?`).run(projectId);
      this.db.prepare(`DELETE FROM projects WHERE project_id = ?`).run(projectId);
      this.db.prepare(`INSERT OR REPLACE INTO hidden_projects (project_id, hidden_at) VALUES (?, ?)`).run(projectId, Date.now());
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    return { jobs: jobCount, events: eventCount };
  }

  getProjectNamesMap(): Record<string, string> {
    const rows = this.db
      .prepare(`SELECT project_id, name FROM projects WHERE name IS NOT NULL AND name != ''`)
      .all() as Array<Record<string, unknown>>;
    const out: Record<string, string> = {};
    for (const r of rows) {
      out[r.project_id as string] = r.name as string;
    }
    return out;
  }
}

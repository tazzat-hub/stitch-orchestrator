import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  FocusModeSchema,
  MissingPolicySchema,
  PROJECT_ID_RE,
  PROTOCOL_VERSION,
  createStructuredError
} from '@stitch-orchestrator/protocol';
import type { CredentialRecord, GatewayStore } from './store.js';
import type { ExtensionWsHub } from './ws-hub.js';
import type { JobEngine } from './job-engine.js';
import { isProjectPermitted } from './security.js';

function jsonResult(data: unknown, isError = false) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
    isError
  };
}

// Hoist static Zod tool input schemas to module scope so stateless Streamable HTTP
// requests never recompile 11 Zod schemas per call.
const GET_STATUS_SCHEMA = {
  includeOpenProjects: z.boolean().default(false).describe('Query connected extension for currently open Stitch project tabs.')
};
const OPEN_PROJECT_SCHEMA = {
  projectId: z.string().regex(PROJECT_ID_RE),
  tabId: z.number().int().positive().optional(),
  openIfMissing: z.boolean().default(true).describe('Open the Stitch project in the active Chrome browser window if no tab is currently open (use after user confirmation).'),
  activate: z.boolean().default(true).describe('Focus the opened or reused Stitch project tab in the active browser window.'),
  browserSessionId: z.string().optional()
};
const PROMPT_DISPATCH_SCHEMA = {
  projectId: z.string().regex(PROJECT_ID_RE),
  prompt: z.string().min(1),
  idempotencyKey: z.string().min(1).max(256),
  missingReferencePolicy: MissingPolicySchema.default('strict'),
  openIfMissing: z.boolean().default(false).describe('Automatically open the Stitch project tab if closed (default false: ask the user first, then call browser_open_project or pass openIfMissing: true after confirmation).'),
  focusMode: FocusModeSchema.default('auto'),
  clearExistingDraft: z.boolean().default(false).describe('Explicitly clear an existing Stitch draft before preparing (off by default; requires user authorization).'),
  deadlineMs: z.number().int().min(1000).max(600000).default(120000),
  browserSessionId: z.string().optional(),
  tabId: z.number().int().positive().optional(),
  reservationToken: z.string().optional()
};
const GET_JOB_SCHEMA = {
  jobId: z.string().min(1),
  includeEvents: z.boolean().default(false),
  afterSeq: z.number().int().nonnegative().default(0)
};
const WAIT_FOR_GEN_SCHEMA = {
  jobId: z.string().min(1),
  timeoutMs: z.number().int().min(100).max(45000).default(25000)
};
const CANCEL_JOB_SCHEMA = {
  jobId: z.string().min(1)
};
const RECONCILE_JOB_SCHEMA = {
  jobId: z.string().min(1),
  observedScreenIds: z.array(z.string()).optional(),
  markCompleted: z.boolean().default(false),
  resolveUncertain: z.boolean().default(false),
  resolutionReason: z.string().max(500).optional()
};
const ACQUIRE_LOCK_SCHEMA = {
  projectId: z.string().regex(PROJECT_ID_RE),
  ttlMs: z.number().int().min(5000).max(600000).default(120000),
  reason: z.string().max(256).optional()
};
const RELEASE_LOCK_SCHEMA = {
  projectId: z.string().regex(PROJECT_ID_RE),
  reservationToken: z.string().min(1)
};
const EMPTY_SCHEMA = {};

export function createMcpServerForCaller(deps: {
  caller: CredentialRecord;
  store: GatewayStore;
  wsHub: ExtensionWsHub;
  engine: JobEngine;
  version: string;
}): McpServer {
  const { caller, store, wsHub, engine, version } = deps;
  const server = new McpServer({
    name: 'stitch-orchestrator',
    version
  });

  // 1. browser_get_status
  server.tool(
    'browser_get_status',
    'Inspect local gateway health, connected Chrome extension sessions, open Stitch tabs (optional), and active cooperative project locks. Read-only.',
    GET_STATUS_SCHEMA,
    async ({ includeOpenProjects }) => {
      const sessions = wsHub.listSessions();
      const locks = store.listProjectLocks();
      let openProjects: unknown[] = [];
      if (includeOpenProjects && sessions.length > 0) {
        try {
          const res = await wsHub.sendCommand(sessions[0]!.sessionId, 'list_projects', { includeNames: true }, { timeoutMs: 8000 });
          if (res.ok && Array.isArray(res.projects)) openProjects = res.projects;
        } catch {
          // Non-fatal in status view
        }
      }
      return jsonResult({
        gateway: { version, protocolVersion: PROTOCOL_VERSION, transport: 'streamable-http' },
        browserConnected: sessions.length > 0,
        sessions,
        locks,
        ...(includeOpenProjects ? { openProjects } : {})
      });
    }
  );

  // 2. browser_open_project
  server.tool(
    'browser_open_project',
    'Open or reuse an allowlisted Google Stitch project tab in the active Chrome browser window via the paired extension (no manual dashboard required). Ask the user for confirmation before opening a closed project.',
    OPEN_PROJECT_SCHEMA,
    async args => {
      if (!isProjectPermitted(caller, args.projectId)) {
        return jsonResult({ error: createStructuredError('ACCESS_DENIED', 'Credential is not scoped to this project.') }, true);
      }
      const session = wsHub.pickSession(args.browserSessionId);
      if (!session) {
        return jsonResult({ error: createStructuredError('BROWSER_UNREACHABLE') }, true);
      }
      try {
        const res = await wsHub.sendCommand(session.sessionId, 'open_project', args, { timeoutMs: 15000 });
        if (!res.ok) return jsonResult({ error: res.error }, true);
        return jsonResult({ ok: true, sessionId: session.sessionId, tab: res.tab });
      } catch (e) {
        return jsonResult({ error: createStructuredError('CONNECTION_LOST', (e as Error).message) }, true);
      }
    }
  );

  // 3. browser_prepare_prompt
  server.tool(
    'browser_prepare_prompt',
    'Prepare and verify a Stitch prompt with exact @NNNN native screen mentions in the paired Chrome browser WITHOUT clicking Send. Popup does not need to be open.',
    PROMPT_DISPATCH_SCHEMA,
    async args => {
      if (!isProjectPermitted(caller, args.projectId)) {
        return jsonResult({ error: createStructuredError('ACCESS_DENIED', 'Credential is not scoped to this project.') }, true);
      }
      const res = await engine.submitJob(caller.subjectId, { ...args, mode: 'prepare' });
      if (!res.ok) return jsonResult({ error: res.error, job: res.job ?? null }, true);
      return jsonResult(res);
    }
  );

  // 4. browser_submit_prompt
  server.tool(
    'browser_submit_prompt',
    'Prepare, verify, persist Send intent, and explicitly click Send once in Stitch for an authorized project. Never retries Send blindly; returns submission_uncertain on mid-Send disconnect.',
    PROMPT_DISPATCH_SCHEMA,
    async args => {
      if (!isProjectPermitted(caller, args.projectId)) {
        return jsonResult({ error: createStructuredError('ACCESS_DENIED', 'Credential is not scoped to this project.') }, true);
      }
      const res = await engine.submitJob(caller.subjectId, { ...args, mode: 'submit' });
      if (!res.ok) return jsonResult({ error: res.error, job: res.job ?? null }, true);
      return jsonResult(res);
    }
  );

  // 5. browser_get_job
  server.tool(
    'browser_get_job',
    'Fetch durable job status, verified mention chips, error/recovery details, and optional ordered event history.',
    GET_JOB_SCHEMA,
    async ({ jobId, includeEvents, afterSeq }) => {
      const job = store.getJob(jobId);
      if (!job) {
        return jsonResult({ error: createStructuredError('PROJECT_NOT_FOUND', `Job ${jobId} not found.`) }, true);
      }
      const events = includeEvents ? store.listJobEvents(jobId, afterSeq) : undefined;
      return jsonResult({ job, ...(events ? { events } : {}) });
    }
  );

  // 6. browser_wait_for_generation
  server.tool(
    'browser_wait_for_generation',
    'Bounded wait for a job to reach reconciling or terminal state. Capped at 45s to stay safely under MCP clients default 60s request timeout; call again if timedOut=true.',
    WAIT_FOR_GEN_SCHEMA,
    async ({ jobId, timeoutMs }) => {
      const res = await engine.waitForJob(jobId, timeoutMs);
      if (!res.job) {
        return jsonResult({ error: createStructuredError('PROJECT_NOT_FOUND', `Job ${jobId} not found.`) }, true);
      }
      return jsonResult(res);
    }
  );

  // 7. browser_cancel_job
  server.tool(
    'browser_cancel_job',
    'Cancel a job before Send, or stop monitoring after Send (cannot guarantee Stitch server cancellation after Send).',
    CANCEL_JOB_SCHEMA,
    async ({ jobId }) => {
      const res = await engine.cancelJob(jobId);
      if (!res.ok) return jsonResult({ error: res.error }, true);
      return jsonResult(res);
    }
  );

  // 8. browser_reconcile_job
  server.tool(
    'browser_reconcile_job',
    'Query live browser observation for a job, record reconciled official Stitch MCP screen IDs, or perform an explicit audited resolution of an uncertain lock.',
    RECONCILE_JOB_SCHEMA,
    async ({ jobId, observedScreenIds, markCompleted, resolveUncertain, resolutionReason }) => {
      const res = await engine.reconcileJob(jobId, {
        observedScreenIds,
        markCompleted,
        resolveUncertain,
        resolutionReason
      });
      if (!res.ok) return jsonResult({ error: res.error }, true);
      return jsonResult(res);
    }
  );

  // 9. project_acquire_lock
  server.tool(
    'project_acquire_lock',
    'Acquire a cooperative project reservation before Stitch CLI, official MCP or browser mutations. Note: cannot technically block direct external calls to Google.',
    ACQUIRE_LOCK_SCHEMA,
    async ({ projectId, ttlMs, reason }) => {
      if (!isProjectPermitted(caller, projectId)) {
        return jsonResult({ error: createStructuredError('ACCESS_DENIED', 'Credential is not scoped to this project.') }, true);
      }
      const res = store.acquireProjectLock({ projectId, owner: caller.subjectId, ttlMs, reason });
      if (!res.ok) {
        const code = res.existing.uncertain ? 'SUBMISSION_UNCERTAIN' : 'PROJECT_LOCKED';
        return jsonResult({ error: createStructuredError(code, undefined, { jobId: res.existing.jobId ?? undefined }), lock: res.existing }, true);
      }
      return jsonResult({
        ok: true,
        cooperativeOnly: true,
        lock: res.lock
      });
    }
  );

  // 10. project_release_lock
  server.tool(
    'project_release_lock',
    'Release a cooperative project reservation. Refuses to release durable uncertain locks without explicit reconcile resolution.',
    RELEASE_LOCK_SCHEMA,
    async ({ projectId, reservationToken }) => {
      const res = store.releaseProjectLock(projectId, reservationToken);
      if (res.blockedByUncertain) {
        return jsonResult({
          error: createStructuredError('SUBMISSION_UNCERTAIN', 'Cannot release an uncertain project lock via release_lock; use browser_reconcile_job with resolveUncertain=true.')
        }, true);
      }
      return jsonResult({ ok: true, released: res.released });
    }
  );

  // 11. doctor_run
  server.tool(
    'doctor_run',
    'Run read-only local gateway diagnostics (runtime, storage, browser pairing, locks, uncertain jobs). Does not mutate configuration or projects.',
    EMPTY_SCHEMA,
    async () => {
      const sessions = wsHub.listSessions();
      const locks = store.listProjectLocks();
      const uncertainLocks = locks.filter(l => l.uncertain);
      const recentJobs = store.listJobs(10);
      return jsonResult({
        ok: sessions.length > 0 && uncertainLocks.length === 0,
        checks: {
          gateway: { ok: true, version, protocolVersion: PROTOCOL_VERSION, node: process.version },
          storage: { ok: true, engine: 'node:sqlite', recentJobCount: recentJobs.length },
          browser: {
            ok: sessions.length > 0,
            connectedCount: sessions.length,
            sessions,
            note: sessions.length === 0 ? 'No Chrome extension connected. Cannot distinguish closed Chrome from disabled/unpaired extension.' : 'Connected.'
          },
          locks: {
            ok: uncertainLocks.length === 0,
            activeCount: locks.length,
            uncertainCount: uncertainLocks.length
          },
          officialStitchMcp: {
            status: 'unknown_from_gateway',
            note: 'Gateway does not hold Google credentials; check official Stitch MCP directly from your coding agent.'
          }
        }
      });
    }
  );

  return server;
}

export async function handleStreamableHttpMcp(
  req: FastifyRequest,
  reply: FastifyReply,
  deps: {
    caller: CredentialRecord;
    store: GatewayStore;
    wsHub: ExtensionWsHub;
    engine: JobEngine;
    version: string;
  }
): Promise<void> {
  // Stateless Streamable HTTP transport: clean across agent restarts and concurrent clients.
  const mcpServer = createMcpServerForCaller(deps);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined
  });

  reply.hijack();
  const cleanup = () => {
    transport.close().catch(() => {});
    mcpServer.close().catch(() => {});
  };
  reply.raw.once('close', cleanup);

  await mcpServer.connect(transport);
  try {
    await transport.handleRequest(req.raw, reply.raw, req.body);
  } finally {
    cleanup();
  }
}

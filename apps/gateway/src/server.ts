import { randomBytes, randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  DEFAULT_GATEWAY_HOST,
  DEFAULT_GATEWAY_PORT,
  PROJECT_ID_RE,
  PROTOCOL_VERSION,
  createStructuredError,
  httpStatusForError,
  type JobEventRecord
} from '@stitch-orchestrator/protocol';
import { renderDashboardHtml } from './dashboard.js';
import { JobEngine } from './job-engine.js';
import { handleStreamableHttpMcp } from './mcp.js';
import {
  authenticateRequest,
  hashSafeCompare,
  isAllowedOrigin,
  isLoopbackHostHeader,
  isProjectPermitted,
  type DashboardSession
} from './security.js';
import { GatewayStore, hashSecret } from './store.js';
import { ExtensionWsHub } from './ws-hub.js';

export const GATEWAY_SERVICE_ID = 'stitch-orchestrator';
export const GATEWAY_VERSION = '0.1.0-alpha.1';

interface PendingPairingRequest {
  requestId: string;
  extensionId: string;
  extensionVersion: string;
  pollTokenHash: string;
  status: 'pending' | 'approved' | 'rejected' | 'consumed';
  createdAt: number;
  expiresAt: number;
  issuedToken?: string;
  browserSessionId?: string;
  credentialId?: string;
}

export interface GatewayOptions {
  host?: string;
  port?: number;
  dbPath?: string;
  allowLan?: boolean;
  logger?: boolean;
  initialAgentToken?: string;
}

export interface GatewayInstance {
  app: FastifyInstance;
  store: GatewayStore;
  wsHub: ExtensionWsHub;
  engine: JobEngine;
  host: string;
  port: number;
  agentToken: string | null;
  start(): Promise<{ host: string; port: number; url: string }>;
  stop(): Promise<void>;
}

export function createGateway(opts: GatewayOptions = {}): GatewayInstance {
  const host = opts.host ?? DEFAULT_GATEWAY_HOST;
  const requestedPort = opts.port ?? DEFAULT_GATEWAY_PORT;
  const allowLan = opts.allowLan ?? false;
  const store = new GatewayStore(opts.dbPath ?? ':memory:');
  store.recoverOnStartup();

  const dashboardSessions = new Map<string, DashboardSession>();
  const pendingPairings = new Map<string, PendingPairingRequest>();

  const purgeExpired = () => {
    const now = Date.now();
    for (const [k, s] of dashboardSessions.entries()) {
      if (s.expiresAt <= now) dashboardSessions.delete(k);
    }
    for (const [k, p] of pendingPairings.entries()) {
      if (p.expiresAt <= now) pendingPairings.delete(k);
    }
  };

  let agentToken: string | null = null;
  if (opts.initialAgentToken) {
    const existing = store.verifyCredential(opts.initialAgentToken, 'agent');
    if (!existing) {
      store.issueCredential({
        kind: 'agent',
        label: 'Local primary agent',
        subjectId: 'agent_local',
        explicitToken: opts.initialAgentToken
      });
    }
    agentToken = opts.initialAgentToken;
  } else if (store.listCredentials().filter(c => c.kind === 'agent' && !c.revokedAt).length === 0) {
    const issued = store.issueCredential({
      kind: 'agent',
      label: 'Local primary agent',
      subjectId: 'agent_local'
    });
    agentToken = issued.token;
  }

  let actualPort = requestedPort;
  let wsHub: ExtensionWsHub;
  let engine: JobEngine;

  wsHub = new ExtensionWsHub(store, {
    port: actualPort,
    allowLan,
    onJobEvent: (sessionId, event) => engine.handleExtensionJobEvent(sessionId, event)
  });
  engine = new JobEngine(store, wsHub);

  const app = Fastify({
    logger: opts.logger ?? false,
    bodyLimit: 256 * 1024
  });

  const CHROME_EXT_ORIGIN_RE = /^chrome-extension:\/\/([a-p]{32})$/;
  const isExtPairingRoute = (pathname: string) =>
    pathname === '/api/v1/pairing/exchange' ||
    pathname === '/api/v1/pairing/request' ||
    pathname.startsWith('/api/v1/pairing/request/');

  // Strict Host (anti-DNS-rebinding) + Origin (anti-CSRF) protection on every HTTP request
  app.addHook('onRequest', async (req, reply) => {
    const hostOk = isLoopbackHostHeader(req.headers.host, allowLan);
    if (!hostOk) {
      return reply.code(403).send({
        error: createStructuredError('ACCESS_DENIED', 'Rejected non-loopback Host header (DNS rebinding protection).')
      });
    }
    const origin = req.headers.origin;
    const originOk = isAllowedOrigin(origin, actualPort, allowLan);
    if (!originOk) {
      return reply.code(403).send({
        error: createStructuredError('ACCESS_DENIED', 'Rejected disallowed cross-origin request.')
      });
    }
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'no-referrer');

    // Narrow CORS strictly for verified chrome-extension:// pairing endpoints (never '*' and never other routes)
    const pathname = (req.raw.url || '').split('?')[0] || '';
    if (isExtPairingRoute(pathname) && origin && CHROME_EXT_ORIGIN_RE.test(origin)) {
      reply.header('Access-Control-Allow-Origin', origin);
      reply.header('Vary', 'Origin');
      if (req.method === 'OPTIONS') {
        reply.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        reply.header('Access-Control-Allow-Headers', 'Content-Type, X-Pairing-Poll-Token');
        reply.header('Access-Control-Allow-Private-Network', 'true');
        reply.header('Access-Control-Max-Age', '600');
        return reply.code(204).send();
      }
    }
  });

  // Optional local operational dashboard:
  // On loopback-only (!allowLan), auto-issues an HttpOnly SameSite=Strict session + CSRF token for
  // direct/same-origin browser navigation (blocking cross-site embeds/fetches via Sec-Fetch-Site + X-Frame-Options).
  app.get('/', async (req, reply) => {
    purgeExpired();
    let csrfToken: string | null = null;
    const fetchSite = typeof req.headers['sec-fetch-site'] === 'string' ? req.headers['sec-fetch-site'].toLowerCase() : null;
    const isCrossSite = fetchSite === 'cross-site' || fetchSite === 'same-site';

    if (!allowLan && !isCrossSite) {
      const sid = randomBytes(24).toString('base64url');
      csrfToken = randomBytes(24).toString('base64url');
      const now = Date.now();
      dashboardSessions.set(sid, {
        id: sid,
        csrfToken,
        createdAt: now,
        expiresAt: now + 12 * 3600 * 1000,
        credential: {
          id: `dash_${sid.slice(0, 12)}`,
          kind: 'dashboard',
          label: 'Local loopback dashboard',
          subjectId: 'dashboard_local',
          scopes: ['*'],
          projectScope: null,
          createdAt: now,
          expiresAt: now + 12 * 3600 * 1000,
          revokedAt: null,
          lastUsedAt: now
        }
      });
      reply.header('Set-Cookie', `stitch_dash_session=${sid}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200`);
    }

    reply
      .type('text/html; charset=utf-8')
      .header('Cache-Control', 'no-store')
      .header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'")
      .send(renderDashboardHtml(GATEWAY_VERSION, { loopbackAutoAuth: !allowLan && !!csrfToken, csrfToken }));
  });

  // Minimal health check with explicit service identity (prevents confusing another app on the same port)
  app.get('/health', async () => ({
    ok: true,
    service: GATEWAY_SERVICE_ID,
    version: GATEWAY_VERSION,
    protocolVersion: PROTOCOL_VERSION,
    transport: 'streamable-http',
    connectedBrowsers: wsHub.listSessions().length,
    uptimeSec: Math.floor(process.uptime())
  }));

  // --- Manual pairing exchange (authenticates with expiring single-use pairing code) ---
  app.post('/api/v1/pairing/exchange', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const pairingCode = typeof body.pairingCode === 'string' ? body.pairingCode : '';
    const extensionVersion = typeof body.extensionVersion === 'string' ? body.extensionVersion : 'unknown';
    if (!pairingCode.trim()) {
      return reply.code(400).send({ error: createStructuredError('PAIRING_REQUIRED', 'Pairing code is required.') });
    }
    const issued = store.consumePairingCode(pairingCode, extensionVersion);
    if (!issued) {
      return reply.code(401).send({ error: createStructuredError('PAIRING_REQUIRED', 'Invalid, expired, or already-used pairing code.') });
    }
    return reply.code(200).send({
      ok: true,
      browserSessionId: issued.record.subjectId,
      credentialId: issued.record.id,
      token: issued.token
    });
  });

  // --- 1-click localhost pairing request (verified chrome-extension:// origin only, requires explicit dashboard/CLI approval) ---
  app.post('/api/v1/pairing/request', async (req, reply) => {
    purgeExpired();
    if (allowLan) {
      return reply.code(403).send({ error: createStructuredError('ACCESS_DENIED', '1-click pairing is only available on loopback; use a manual pairing code for LAN.') });
    }
    const origin = req.headers.origin || '';
    const extMatch = CHROME_EXT_ORIGIN_RE.exec(origin);
    if (!extMatch?.[1]) {
      return reply.code(403).send({ error: createStructuredError('ACCESS_DENIED', '1-click pairing requests must originate from a verified chrome-extension:// origin.') });
    }
    if (pendingPairings.size >= 10) {
      return reply.code(429).send({ error: createStructuredError('QUOTA_EXCEEDED', 'Too many pending pairing requests.') });
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const extensionVersion = typeof body.extensionVersion === 'string' ? body.extensionVersion.slice(0, 32) : 'unknown';
    const requestId = `pair_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const pollToken = randomBytes(24).toString('base64url');
    const now = Date.now();
    const expiresAt = now + 2 * 60 * 1000;

    pendingPairings.set(requestId, {
      requestId,
      extensionId: extMatch[1],
      extensionVersion,
      pollTokenHash: hashSecret(pollToken),
      status: 'pending',
      createdAt: now,
      expiresAt
    });

    const urlHost = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
    return reply.code(201).send({
      ok: true,
      requestId,
      pollToken,
      expiresAt,
      approveUrl: `http://${urlHost}:${actualPort}/?approve=${encodeURIComponent(requestId)}`
    });
  });

  // Poll 1-click pairing status (delivers issued token ONCE and clears it immediately)
  app.get('/api/v1/pairing/request/:id', async (req, reply) => {
    purgeExpired();
    const { id } = req.params as { id: string };
    const entry = pendingPairings.get(id);
    if (!entry) {
      return reply.code(404).send({ error: createStructuredError('PAIRING_REQUIRED', 'Pairing request expired or not found.') });
    }
    const pollHeader = typeof req.headers['x-pairing-poll-token'] === 'string' ? req.headers['x-pairing-poll-token'] : '';
    if (!pollHeader || !hashSafeCompare(hashSecret(pollHeader), entry.pollTokenHash)) {
      return reply.code(401).send({ error: createStructuredError('ACCESS_DENIED', 'Invalid pairing poll token.') });
    }
    if (entry.status === 'approved' && entry.issuedToken && entry.browserSessionId) {
      const payload = {
        ok: true,
        status: 'approved',
        browserSessionId: entry.browserSessionId,
        credentialId: entry.credentialId,
        token: entry.issuedToken
      };
      // One-time delivery: immediately wipe token from memory!
      entry.issuedToken = undefined;
      entry.status = 'consumed';
      pendingPairings.delete(id);
      return reply.code(200).send(payload);
    }
    if (entry.status === 'rejected') {
      pendingPairings.delete(id);
      return reply.code(200).send({ ok: false, status: 'rejected' });
    }
    if (entry.status === 'consumed') {
      return reply.code(410).send({ error: createStructuredError('PAIRING_REQUIRED', 'Pairing credential already delivered.') });
    }
    return reply.code(200).send({ ok: true, status: 'pending', expiresAt: entry.expiresAt });
  });

  // --- Streamable HTTP MCP endpoint (/mcp — HTTP ONLY, Bearer agent token required) ---
  app.all('/mcp', async (req, reply) => {
    const auth = authenticateRequest(store, req.headers, req.raw.url, ['agent']);
    if (!auth.ok) {
      return reply.code(auth.status).send({ error: auth.error });
    }
    await handleStreamableHttpMcp(req, reply, {
      caller: auth.credential,
      store,
      wsHub,
      engine,
      version: GATEWAY_VERSION
    });
  });

  // --- Authenticated REST API (/api/v1/*) ---
  const requireAgentOrDashboard = (req: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => {
    purgeExpired();
    const auth = authenticateRequest(store, req.headers, req.raw.url, ['agent', 'dashboard'], {
      method: req.method,
      allowLoopbackSession: !allowLan,
      dashboardSessions
    });
    if (!auth.ok) {
      reply.code(auth.status).send({ error: auth.error });
      return null;
    }
    return auth.credential;
  };

  const requireDashboardOnly = (req: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => {
    purgeExpired();
    const auth = authenticateRequest(store, req.headers, req.raw.url, ['dashboard'], {
      method: req.method,
      allowLoopbackSession: !allowLan,
      dashboardSessions
    });
    if (!auth.ok) {
      reply.code(auth.status).send({ error: auth.error });
      return null;
    }
    return auth.credential;
  };

  app.get('/api/v1/projects', async (req, reply) => {
    if (!requireAgentOrDashboard(req, reply)) return;
    return { projects: store.listProjectSummaries() };
  });

  // Dashboard-only (never agent credentials): mode=list hides the project, mode=data also deletes its stored data.
  app.delete('/api/v1/projects/:id', async (req, reply) => {
    if (!requireDashboardOnly(req, reply)) return;
    const { id } = req.params as { id: string };
    const mode = ((req.query ?? {}) as Record<string, unknown>).mode === 'data' ? 'data' : 'list';
    if (!PROJECT_ID_RE.test(id)) {
      return reply.code(400).send({ error: createStructuredError('PROJECT_NOT_FOUND', 'Invalid projectId.') });
    }
    let deleted: { jobs: number; events: number } | null = null;
    if (mode === 'data') {
      const counts = store.projectDataCounts(id);
      if (counts.locked || counts.activeJobs > 0) {
        return reply.code(409).send({
          error: createStructuredError(
            'PROJECT_LOCKED',
            'This project has an active lock or running job. Cancel the job or release the lock first.'
          )
        });
      }
      deleted = store.deleteProjectData(id);
    } else {
      store.hideProject(id);
    }
    const notified = await wsHub.forgetProjectsOnExtensions([id]);
    return { ok: true, mode, projectId: id, deleted, extensionsNotified: notified };
  });

  app.get('/api/v1/pairing/requests', async (req, reply) => {
    if (!requireAgentOrDashboard(req, reply)) return;
    purgeExpired();
    return {
      requests: [...pendingPairings.values()]
        .filter(p => p.status === 'pending')
        .map(p => ({
          requestId: p.requestId,
          extensionId: p.extensionId,
          extensionVersion: p.extensionVersion,
          createdAt: p.createdAt,
          expiresAt: p.expiresAt
        }))
    };
  });

  app.post('/api/v1/pairing/requests/:id/approve', async (req, reply) => {
    if (!requireAgentOrDashboard(req, reply)) return;
    purgeExpired();
    const { id } = req.params as { id: string };
    const entry = pendingPairings.get(id);
    if (!entry || entry.status !== 'pending') {
      return reply.code(404).send({ error: createStructuredError('PAIRING_REQUIRED', 'Pending pairing request not found or expired.') });
    }
    const issued = store.issueCredential({
      kind: 'browser',
      label: `Chrome extension (${entry.extensionVersion}, ${entry.extensionId.slice(0, 8)}…)`,
      scopes: ['browser']
    });
    entry.status = 'approved';
    entry.issuedToken = issued.token;
    entry.browserSessionId = issued.record.subjectId;
    entry.credentialId = issued.record.id;
    return { ok: true, requestId: id, browserSessionId: issued.record.subjectId, credentialId: issued.record.id };
  });

  app.post('/api/v1/pairing/requests/:id/reject', async (req, reply) => {
    if (!requireAgentOrDashboard(req, reply)) return;
    const { id } = req.params as { id: string };
    const entry = pendingPairings.get(id);
    if (!entry) {
      return reply.code(404).send({ error: createStructuredError('PAIRING_REQUIRED', 'Pairing request not found.') });
    }
    entry.status = 'rejected';
    return { ok: true, requestId: id, status: 'rejected' };
  });

  app.post('/api/v1/pairing/code', async (req, reply) => {
    if (!requireAgentOrDashboard(req, reply)) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const ttlMs = typeof body.ttlMs === 'number' ? Math.max(30000, Math.min(900000, body.ttlMs)) : 300000;
    return store.createPairingCode(ttlMs);
  });

  app.get('/api/v1/sessions', async (req, reply) => {
    if (!requireAgentOrDashboard(req, reply)) return;
    return { sessions: wsHub.listSessions() };
  });

  app.get('/api/v1/credentials', async (req, reply) => {
    if (!requireAgentOrDashboard(req, reply)) return;
    return { credentials: store.listCredentials() };
  });

  app.post('/api/v1/credentials/:id/revoke', async (req, reply) => {
    if (!requireAgentOrDashboard(req, reply)) return;
    const { id } = req.params as { id: string };
    const revoked = store.revokeCredential(id);
    if (!revoked) {
      return reply.code(404).send({ error: createStructuredError('PROJECT_NOT_FOUND', `Credential ${id} not found or already revoked.`) });
    }
    const closedSockets = wsHub.disconnectByCredentialId(id);
    return { ok: true, credential: revoked, closedSockets };
  });

  app.get('/api/v1/locks', async (req, reply) => {
    if (!requireAgentOrDashboard(req, reply)) return;
    return { locks: store.listProjectLocks() };
  });

  app.post('/api/v1/locks/acquire', async (req, reply) => {
    const cred = requireAgentOrDashboard(req, reply);
    if (!cred) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const projectId = typeof body.projectId === 'string' ? body.projectId : '';
    if (!PROJECT_ID_RE.test(projectId)) {
      return reply.code(400).send({ error: createStructuredError('PROJECT_NOT_FOUND', 'Invalid projectId.') });
    }
    if (!isProjectPermitted(cred, projectId)) {
      return reply.code(403).send({ error: createStructuredError('ACCESS_DENIED', 'Credential not scoped to project.') });
    }
    const ttlMs = typeof body.ttlMs === 'number' ? Math.max(5000, Math.min(600000, body.ttlMs)) : 120000;
    const res = store.acquireProjectLock({ projectId, owner: cred.subjectId, ttlMs, reason: typeof body.reason === 'string' ? body.reason : undefined });
    if (!res.ok) {
      const code = res.existing.uncertain ? 'SUBMISSION_UNCERTAIN' : 'PROJECT_LOCKED';
      return reply.code(httpStatusForError(code)).send({ error: createStructuredError(code), lock: res.existing });
    }
    return { ok: true, cooperativeOnly: true, lock: res.lock };
  });

  app.post('/api/v1/locks/release', async (req, reply) => {
    if (!requireAgentOrDashboard(req, reply)) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const projectId = typeof body.projectId === 'string' ? body.projectId : '';
    const reservationToken = typeof body.reservationToken === 'string' ? body.reservationToken : '';
    const res = store.releaseProjectLock(projectId, reservationToken);
    if (res.blockedByUncertain) {
      return reply.code(409).send({ error: createStructuredError('SUBMISSION_UNCERTAIN', 'Uncertain lock requires explicit reconcile resolution.') });
    }
    return { ok: true, released: res.released };
  });

  app.post('/api/v1/projects/open', async (req, reply) => {
    const cred = requireAgentOrDashboard(req, reply);
    if (!cred) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const projectId = typeof body.projectId === 'string' ? body.projectId : '';
    if (!PROJECT_ID_RE.test(projectId)) {
      return reply.code(400).send({ error: createStructuredError('PROJECT_NOT_FOUND', 'Invalid projectId.') });
    }
    if (!isProjectPermitted(cred, projectId)) {
      return reply.code(403).send({ error: createStructuredError('ACCESS_DENIED', 'Credential not scoped to project.') });
    }
    const session = wsHub.pickSession(typeof body.browserSessionId === 'string' ? body.browserSessionId : undefined);
    if (!session) {
      return reply.code(503).send({ error: createStructuredError('BROWSER_UNREACHABLE') });
    }
    try {
      const res = await wsHub.sendCommand(session.sessionId, 'open_project', body, { timeoutMs: 15000 });
      if (!res.ok) return reply.code(409).send({ error: res.error });
      return { ok: true, sessionId: session.sessionId, tab: res.tab };
    } catch (e) {
      return reply.code(503).send({ error: createStructuredError('CONNECTION_LOST', (e as Error).message) });
    }
  });

  app.post('/api/v1/jobs', async (req, reply) => {
    const cred = requireAgentOrDashboard(req, reply);
    if (!cred) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (typeof body.projectId === 'string' && !isProjectPermitted(cred, body.projectId)) {
      return reply.code(403).send({ error: createStructuredError('ACCESS_DENIED', 'Credential not scoped to project.') });
    }
    const res = await engine.submitJob(cred.subjectId, body);
    if (!res.ok) {
      return reply.code(httpStatusForError(res.error.code)).send({ error: res.error, job: res.job ?? null });
    }
    return reply.code(res.deduplicated ? 200 : 201).send(res);
  });

  app.get('/api/v1/jobs', async (req, reply) => {
    if (!requireAgentOrDashboard(req, reply)) return;
    const q = (req.query ?? {}) as Record<string, string | undefined>;
    const limit = q.limit ? Number(q.limit) : 50;
    return {
      jobs: store.listJobs(Number.isFinite(limit) ? limit : 50, q.projectId),
      projectNames: store.getProjectNamesMap()
    };
  });

  app.get('/api/v1/jobs/:id', async (req, reply) => {
    if (!requireAgentOrDashboard(req, reply)) return;
    const { id } = req.params as { id: string };
    const job = store.getJob(id);
    if (!job) {
      return reply.code(404).send({ error: createStructuredError('PROJECT_NOT_FOUND', `Job ${id} not found.`) });
    }
    return { job };
  });

  app.get('/api/v1/jobs/:id/events', async (req, reply) => {
    if (!requireAgentOrDashboard(req, reply)) return;
    const { id } = req.params as { id: string };
    const q = (req.query ?? {}) as Record<string, string | undefined>;
    const afterSeq = q.afterSeq ? Number(q.afterSeq) : 0;
    return { events: store.listJobEvents(id, Number.isFinite(afterSeq) ? afterSeq : 0) };
  });

  app.post('/api/v1/jobs/:id/cancel', async (req, reply) => {
    if (!requireAgentOrDashboard(req, reply)) return;
    const { id } = req.params as { id: string };
    const res = await engine.cancelJob(id);
    if (!res.ok) {
      return reply.code(404).send({ error: res.error });
    }
    return res;
  });

  app.post('/api/v1/jobs/:id/reconcile', async (req, reply) => {
    if (!requireAgentOrDashboard(req, reply)) return;
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as Record<string, unknown>;
    const res = await engine.reconcileJob(id, {
      observedScreenIds: Array.isArray(body.observedScreenIds) ? body.observedScreenIds.filter((x): x is string => typeof x === 'string') : undefined,
      markCompleted: body.markCompleted === true,
      resolveUncertain: body.resolveUncertain === true,
      resolutionReason: typeof body.resolutionReason === 'string' ? body.resolutionReason : undefined
    });
    if (!res.ok) {
      return reply.code(404).send({ error: res.error });
    }
    return res;
  });

  app.get('/api/v1/doctor', async (req, reply) => {
    if (!requireAgentOrDashboard(req, reply)) return;
    const sessions = wsHub.listSessions();
    const locks = store.listProjectLocks();
    return {
      ok: sessions.length > 0 && locks.every(l => !l.uncertain),
      gateway: { service: GATEWAY_SERVICE_ID, version: GATEWAY_VERSION, protocolVersion: PROTOCOL_VERSION, node: process.version, host, port: actualPort },
      storage: { ok: true, engine: 'node:sqlite' },
      browser: { connectedCount: sessions.length, sessions },
      locks: { activeCount: locks.length, uncertainCount: locks.filter(l => l.uncertain).length },
      memoryMb: Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10
    };
  });

  // Replayable SSE event stream (supports Last-Event-ID header or ?afterId=)
  app.get('/api/v1/events', async (req, reply) => {
    if (!requireAgentOrDashboard(req, reply)) return;
    const q = (req.query ?? {}) as Record<string, string | undefined>;
    const rawCursor = req.headers['last-event-id'] ?? q.afterId ?? '0';
    const afterId = Number(rawCursor) || 0;

    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Content-Type-Options': 'nosniff'
    });

    const writeEvent = (ev: JobEventRecord) => {
      reply.raw.write(`id: ${ev.id}\nevent: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`);
    };

    if (q.liveOnly !== '1') {
      for (const past of store.listEventsSince(afterId)) {
        writeEvent(past);
      }
    }

    const listener = (ev: JobEventRecord) => writeEvent(ev);
    engine.events.on('event', listener);
    const keepalive = setInterval(() => {
      reply.raw.write(': keepalive\n\n');
    }, 15000);

    req.raw.on('close', () => {
      clearInterval(keepalive);
      engine.events.off('event', listener);
    });
  });

  // Attach authenticated WebSocket upgrade handler on /ws
  app.server.on('upgrade', (req, socket, head) => {
    const pathname = (req.url || '').split('?')[0];
    if (pathname === '/ws') {
      wsHub.handleUpgrade(req, socket, head);
    } else {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
    }
  });

  const instance: GatewayInstance = {
    app,
    store,
    wsHub,
    engine,
    host,
    get port() {
      return actualPort;
    },
    agentToken,
    async start() {
      await app.listen({ host, port: requestedPort });
      const addr = app.server.address();
      if (addr && typeof addr === 'object') {
        actualPort = addr.port;
        (wsHub as unknown as { opts: { port: number } }).opts.port = actualPort;
      }
      return { host, port: actualPort, url: `http://${host}:${actualPort}` };
    },
    async stop() {
      wsHub.closeAll();
      await app.close();
      store.close();
    }
  };

  return instance;
}

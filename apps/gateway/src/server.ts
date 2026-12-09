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
import { authenticateRequest, isAllowedOrigin, isLoopbackHostHeader, isProjectPermitted } from './security.js';
import { GatewayStore } from './store.js';
import { ExtensionWsHub } from './ws-hub.js';

export const GATEWAY_VERSION = '0.1.0-alpha.1';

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

  const CHROME_EXT_ORIGIN_RE = /^chrome-extension:\/\/[a-p]{32}$/;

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

    // Narrow CORS strictly for verified chrome-extension:// pairing exchange (never '*' and never other routes)
    const pathname = (req.raw.url || '').split('?')[0];
    if (pathname === '/api/v1/pairing/exchange' && origin && CHROME_EXT_ORIGIN_RE.test(origin)) {
      reply.header('Access-Control-Allow-Origin', origin);
      reply.header('Vary', 'Origin');
      if (req.method === 'OPTIONS') {
        reply.header('Access-Control-Allow-Methods', 'POST, OPTIONS');
        reply.header('Access-Control-Allow-Headers', 'Content-Type');
        reply.header('Access-Control-Allow-Private-Network', 'true');
        reply.header('Access-Control-Max-Age', '600');
        return reply.code(204).send();
      }
    }
  });

  // Optional local operational dashboard (HTML shell; data endpoints require auth)
  app.get('/', async (_req, reply) => {
    reply
      .type('text/html; charset=utf-8')
      .header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'")
      .send(renderDashboardHtml(GATEWAY_VERSION));
  });

  // Minimal health check (non-sensitive operational liveness)
  app.get('/health', async () => ({
    ok: true,
    version: GATEWAY_VERSION,
    protocolVersion: PROTOCOL_VERSION,
    transport: 'streamable-http',
    connectedBrowsers: wsHub.listSessions().length,
    uptimeSec: Math.floor(process.uptime())
  }));

  // --- Pairing exchange (authenticates with expiring single-use pairing code) ---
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

  // --- Streamable HTTP MCP endpoint (/mcp — HTTP ONLY, no stdio) ---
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
  const requireAgent = (req: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => {
    const auth = authenticateRequest(store, req.headers, req.raw.url, ['agent', 'dashboard']);
    if (!auth.ok) {
      reply.code(auth.status).send({ error: auth.error });
      return null;
    }
    return auth.credential;
  };

  app.post('/api/v1/pairing/code', async (req, reply) => {
    if (!requireAgent(req, reply)) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const ttlMs = typeof body.ttlMs === 'number' ? Math.max(30000, Math.min(900000, body.ttlMs)) : 300000;
    return store.createPairingCode(ttlMs);
  });

  app.get('/api/v1/sessions', async (req, reply) => {
    if (!requireAgent(req, reply)) return;
    return { sessions: wsHub.listSessions() };
  });

  app.get('/api/v1/credentials', async (req, reply) => {
    if (!requireAgent(req, reply)) return;
    return { credentials: store.listCredentials() };
  });

  app.post('/api/v1/credentials/:id/revoke', async (req, reply) => {
    if (!requireAgent(req, reply)) return;
    const { id } = req.params as { id: string };
    const revoked = store.revokeCredential(id);
    if (!revoked) {
      return reply.code(404).send({ error: createStructuredError('PROJECT_NOT_FOUND', `Credential ${id} not found or already revoked.`) });
    }
    const closedSockets = wsHub.disconnectByCredentialId(id);
    return { ok: true, credential: revoked, closedSockets };
  });

  app.get('/api/v1/locks', async (req, reply) => {
    if (!requireAgent(req, reply)) return;
    return { locks: store.listProjectLocks() };
  });

  app.post('/api/v1/locks/acquire', async (req, reply) => {
    const cred = requireAgent(req, reply);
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
    if (!requireAgent(req, reply)) return;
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
    const cred = requireAgent(req, reply);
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
    const cred = requireAgent(req, reply);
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
    if (!requireAgent(req, reply)) return;
    const q = (req.query ?? {}) as Record<string, string | undefined>;
    const limit = q.limit ? Number(q.limit) : 50;
    return { jobs: store.listJobs(Number.isFinite(limit) ? limit : 50, q.projectId) };
  });

  app.get('/api/v1/jobs/:id', async (req, reply) => {
    if (!requireAgent(req, reply)) return;
    const { id } = req.params as { id: string };
    const job = store.getJob(id);
    if (!job) {
      return reply.code(404).send({ error: createStructuredError('PROJECT_NOT_FOUND', `Job ${id} not found.`) });
    }
    return { job };
  });

  app.get('/api/v1/jobs/:id/events', async (req, reply) => {
    if (!requireAgent(req, reply)) return;
    const { id } = req.params as { id: string };
    const q = (req.query ?? {}) as Record<string, string | undefined>;
    const afterSeq = q.afterSeq ? Number(q.afterSeq) : 0;
    return { events: store.listJobEvents(id, Number.isFinite(afterSeq) ? afterSeq : 0) };
  });

  app.post('/api/v1/jobs/:id/cancel', async (req, reply) => {
    if (!requireAgent(req, reply)) return;
    const { id } = req.params as { id: string };
    const res = await engine.cancelJob(id);
    if (!res.ok) {
      return reply.code(404).send({ error: res.error });
    }
    return res;
  });

  app.post('/api/v1/jobs/:id/reconcile', async (req, reply) => {
    if (!requireAgent(req, reply)) return;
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
    if (!requireAgent(req, reply)) return;
    const sessions = wsHub.listSessions();
    const locks = store.listProjectLocks();
    return {
      ok: sessions.length > 0 && locks.every(l => !l.uncertain),
      gateway: { version: GATEWAY_VERSION, protocolVersion: PROTOCOL_VERSION, node: process.version, host, port: actualPort },
      storage: { ok: true, engine: 'node:sqlite' },
      browser: { connectedCount: sessions.length, sessions },
      locks: { activeCount: locks.length, uncertainCount: locks.filter(l => l.uncertain).length },
      memoryMb: Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10
    };
  });

  // Replayable SSE event stream (supports Last-Event-ID header or ?afterId=)
  app.get('/api/v1/events', async (req, reply) => {
    if (!requireAgent(req, reply)) return;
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

    for (const past of store.listEventsSince(afterId)) {
      writeEvent(past);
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
        // Sync runtime port for Origin validation (important when port=0 in tests)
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

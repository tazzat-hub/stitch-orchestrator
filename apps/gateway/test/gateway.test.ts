import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, afterEach } from 'vitest';
import { WebSocket } from 'ws';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { PROTOCOL_VERSION } from '@stitch-orchestrator/protocol';
import { GatewayStore, createGateway, type GatewayInstance } from '../src/index.js';

const cleanup: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanup.length > 0) {
    const fn = cleanup.pop()!;
    await fn();
  }
});

async function connectSimExtension(
  url: string,
  agentToken: string,
  onCommand?: (msg: Record<string, unknown>, ws: WebSocket) => void
) {
  const codeRes = await fetch(`${url}/api/v1/pairing/code`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${agentToken}` },
    body: '{}'
  }).then(r => r.json()) as { pairingCode: string; expiresAt: number };

  const exRes = await fetch(`${url}/api/v1/pairing/exchange`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pairingCode: codeRes.pairingCode, extensionVersion: '0.5.0-test' })
  }).then(r => r.json()) as { ok: boolean; token: string; browserSessionId: string; credentialId: string };

  expect(exRes.ok).toBe(true);

  const wsUrl = url.replace(/^http/, 'ws') + '/ws';
  const ws = new WebSocket(wsUrl);
  cleanup.push(() => { try { ws.close(); } catch {} });

  const received: Array<Record<string, unknown>> = [];
  await new Promise<void>((resolve, reject) => {
    ws.on('open', () => {
      ws.send(JSON.stringify({
        protocolVersion: PROTOCOL_VERSION,
        messageId: 'sim-hello',
        sessionId: exRes.browserSessionId,
        type: 'hello',
        payload: { token: exRes.token, extensionVersion: '0.5.0-test', capabilities: ['prepare', 'submit', 'popup_independent'] }
      }));
    });
    ws.on('message', raw => {
      const msg = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
      received.push(msg);
      if (msg.type === 'hello_ack') {
        expect((msg.payload as { ok: boolean }).ok).toBe(true);
        resolve();
        return;
      }
      if (onCommand) {
        onCommand(msg, ws);
        return;
      }
      if (msg.type === 'prepare_prompt') {
        const p = msg.payload as Record<string, unknown>;
        ws.send(JSON.stringify({
          protocolVersion: PROTOCOL_VERSION,
          messageId: `reply-${msg.commandId}`,
          commandId: msg.commandId,
          inReplyTo: msg.messageId,
          sessionId: exRes.browserSessionId,
          type: 'command_result',
          payload: {
            ok: true,
            job: {
              jobId: p.jobId,
              state: p.autoSubmit ? 'send_dispatched' : 'prepared',
              promptSubmitted: Boolean(p.autoSubmit),
              chips: [{ id: 'node_1001', label: '0001 Overview' }],
              skipped: [],
              events: ['Prepared 1 native mention(s).'],
              tabId: 77
            }
          }
        }));
      } else if (msg.type === 'observe_job') {
        ws.send(JSON.stringify({
          protocolVersion: PROTOCOL_VERSION,
          messageId: `reply-${msg.commandId}`,
          commandId: msg.commandId,
          inReplyTo: msg.messageId,
          sessionId: exRes.browserSessionId,
          type: 'command_result',
          payload: { ok: true, snapshot: { editorEmpty: true, nodeIds: ['node_1001', 'node_1003'] } }
        }));
      } else if (msg.type === 'resolve_uncertain') {
        ws.send(JSON.stringify({
          protocolVersion: PROTOCOL_VERSION,
          messageId: `reply-${msg.commandId}`,
          commandId: msg.commandId,
          inReplyTo: msg.messageId,
          sessionId: exRes.browserSessionId,
          type: 'command_result',
          payload: { ok: true, released: true }
        }));
      }
    });
    ws.on('error', reject);
  });

  return { ws, received, pairingCode: codeRes.pairingCode, ...exRes };
}

async function createMcpClient(url: string, token: string, name = 'test-agent') {
  const client = new Client({ name, version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${url}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } }
  });
  await client.connect(transport);
  cleanup.push(() => client.close());
  return client;
}

describe('Gateway M3: Streamable HTTP MCP, durable jobs, security, and fault injection', () => {
  it('connects multiple official MCP SDK clients over Streamable HTTP and executes prepare + idempotency', async () => {
    const gw: GatewayInstance = createGateway({ port: 0, dbPath: ':memory:' });
    const started = await gw.start();
    cleanup.push(() => gw.stop());

    await connectSimExtension(started.url, gw.agentToken!);
    const clientA = await createMcpClient(started.url, gw.agentToken!, 'claude-sim');
    const clientB = await createMcpClient(started.url, gw.agentToken!, 'codex-sim');

    const toolsRes = await clientA.listTools();
    const names = toolsRes.tools.map(t => t.name);
    expect(names).toHaveLength(11);
    expect(names).toContain('browser_prepare_prompt');
    expect(names).toContain('browser_submit_prompt');
    expect(names).toContain('doctor_run');

    // Client A prepares prompt
    const prep = await clientA.callTool({
      name: 'browser_prepare_prompt',
      arguments: {
        projectId: 'demo_proj',
        prompt: 'Design @0001 in light mode',
        idempotencyKey: 'key-1'
      }
    });
    expect(prep.isError).toBe(false);
    const body = JSON.parse((prep.content as Array<{ text: string }>)[0]!.text);
    expect(body.ok).toBe(true);
    expect(body.job.state).toBe('prepared');
    expect(body.job.chips[0].id).toBe('node_1001');

    // Identical idempotencyKey returns same job without re-dispatching
    const dup = await clientB.callTool({
      name: 'browser_prepare_prompt',
      arguments: {
        projectId: 'demo_proj',
        prompt: 'Design @0001 in light mode',
        idempotencyKey: 'key-1'
      }
    });
    const dupBody = JSON.parse((dup.content as Array<{ text: string }>)[0]!.text);
    expect(dupBody.deduplicated).toBe(true);
    expect(dupBody.job.jobId).toBe(body.job.jobId);

    // Same idempotencyKey with different payload conflicts
    const conflict = await clientA.callTool({
      name: 'browser_prepare_prompt',
      arguments: {
        projectId: 'demo_proj',
        prompt: 'Different prompt text!',
        idempotencyKey: 'key-1'
      }
    });
    expect(conflict.isError).toBe(true);
    const confBody = JSON.parse((conflict.content as Array<{ text: string }>)[0]!.text);
    expect(confBody.error.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('fault injection: disconnect during Send marks submission_uncertain, blocks retries, and requires explicit reconcile', async () => {
    const gw = createGateway({ port: 0, dbPath: ':memory:' });
    const started = await gw.start();
    cleanup.push(() => gw.stop());

    await connectSimExtension(started.url, gw.agentToken!, (msg, ws) => {
      if (msg.type === 'prepare_prompt') {
        // Simulate sudden browser/extension disconnect right during Send!
        ws.terminate();
      }
    });

    const client = await createMcpClient(started.url, gw.agentToken!);
    const submit = await client.callTool({
      name: 'browser_submit_prompt',
      arguments: {
        projectId: 'demo_v2',
        prompt: 'Generate screen using @0001',
        idempotencyKey: 'send-crash-1'
      }
    });
    expect(submit.isError).toBe(true);
    const submitBody = JSON.parse((submit.content as Array<{ text: string }>)[0]!.text);
    expect(submitBody.error.code).toBe('SUBMISSION_UNCERTAIN');
    expect(submitBody.error.safeToRetry).toBe(false);
    expect(submitBody.job.state).toBe('submission_uncertain');

    // Reconnect a healthy extension: project MUST still be blocked by uncertain lock!
    await connectSimExtension(started.url, gw.agentToken!);
    const blocked = await client.callTool({
      name: 'browser_submit_prompt',
      arguments: {
        projectId: 'demo_v2',
        prompt: 'Retry blind send',
        idempotencyKey: 'send-crash-2'
      }
    });
    expect(blocked.isError).toBe(true);
    const blockedBody = JSON.parse((blocked.content as Array<{ text: string }>)[0]!.text);
    expect(blockedBody.error.code).toBe('SUBMISSION_UNCERTAIN');

    // project_release_lock refuses to release an uncertain lock
    const lockRecord = gw.store.getProjectLock('demo_v2')!;
    const rel = await client.callTool({
      name: 'project_release_lock',
      arguments: { projectId: 'demo_v2', reservationToken: lockRecord.reservationToken }
    });
    expect(rel.isError).toBe(true);

    // Explicit audited reconciliation resolves the uncertainty and unlocks the project
    const rec = await client.callTool({
      name: 'browser_reconcile_job',
      arguments: {
        jobId: submitBody.job.jobId,
        observedScreenIds: ['node_1003'],
        resolveUncertain: true,
        markCompleted: true,
        resolutionReason: 'Verified screen node_1003 via official MCP list_screens'
      }
    });
    expect(rec.isError).toBe(false);
    const recBody = JSON.parse((rec.content as Array<{ text: string }>)[0]!.text);
    expect(recBody.job.state).toBe('completed');
    expect(gw.store.getProjectLock('demo_v2')).toBeNull();
  });

  it('crash recovery: restarting gateway on SQLite file marks in-flight Send as submission_uncertain', () => {
    const dir = mkdtempSync(join(tmpdir(), 'stitch-orch-crash-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const dbPath = join(dir, 'gateway.sqlite');

    const store1 = new GatewayStore(dbPath);
    const job = store1.createJob({
      callerId: 'agent_1',
      idempotencyKey: 'crash-restart-1',
      requestHash: 'abc',
      projectId: 'proj_restart',
      mode: 'submit',
      missingReferencePolicy: 'strict'
    });
    store1.updateJob(job.jobId, { state: 'send_intent_recorded', sendIntentRecordedAt: Date.now() });
    store1.close();

    const store2 = new GatewayStore(dbPath);
    const recovered = store2.recoverOnStartup();
    expect(recovered.uncertainJobs).toContain(job.jobId);
    const after = store2.getJob(job.jobId)!;
    expect(after.state).toBe('submission_uncertain');
    expect(after.safeToRetry).toBe(false);
    const lock = store2.getProjectLock('proj_restart');
    expect(lock?.uncertain).toBe(true);
    store2.close();
  });

  it('security boundaries: enforces Host, Origin, auth, no query tokens, pairing single-use, scoping, and live revocation', async () => {
    const gw = createGateway({ port: 0, dbPath: ':memory:' });
    const started = await gw.start();
    cleanup.push(() => gw.stop());

    // 1. Missing token => 401
    const unauth = await fetch(`${started.url}/api/v1/jobs`);
    expect(unauth.status).toBe(401);

    // 2. Token in URL query => 400
    const queryTok = await fetch(`${started.url}/api/v1/jobs?token=${gw.agentToken}`);
    expect(queryTok.status).toBe(400);

    // 3. Cross-origin CSRF => 403
    const csrf = await fetch(`${started.url}/api/v1/jobs`, {
      headers: { Authorization: `Bearer ${gw.agentToken}`, Origin: 'https://evil.example' }
    });
    expect(csrf.status).toBe(403);

    // 4. Single-use pairing code cannot be replayed
    const sim = await connectSimExtension(started.url, gw.agentToken!);
    const replay = await fetch(`${started.url}/api/v1/pairing/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairingCode: sim.pairingCode })
    });
    expect(replay.status).toBe(401);

    // 5. Credential revocation immediately closes active WS with revoked frame
    const closedPromise = new Promise<void>(resolve => sim.ws.once('close', () => resolve()));
    const revRes = await fetch(`${started.url}/api/v1/credentials/${sim.credentialId}/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${gw.agentToken}` },
      body: '{}'
    });
    expect(revRes.status).toBe(200);
    await closedPromise;
    expect(sim.received.some(m => m.type === 'revoked')).toBe(true);

    // 6. Project-scoped agent credential cannot access another project
    const scoped = gw.store.issueCredential({
      kind: 'agent',
      label: 'Scoped agent',
      projectScope: ['allowed_only']
    });
    const denied = await fetch(`${started.url}/api/v1/locks/acquire`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${scoped.token}` },
      body: JSON.stringify({ projectId: 'other_proj' })
    });
    expect(denied.status).toBe(403);

    // 7. Local dashboard serves HTML with strict CSP, inline SVG brand icon, KPI strip, filters, docs links, and zero external CDNs or inline handlers
    const dash = await fetch(`${started.url}/`);
    expect(dash.status).toBe(200);
    expect(dash.headers.get('content-security-policy')).toContain("default-src 'none'");
    const html = await dash.text();
    expect(html).not.toMatch(/https?:\/\/(cdn\.|fonts\.googleapis\.com)/i);
    expect(html).not.toMatch(/\sonclick=/i);
    expect(html).toContain('viewBox="0 0 32 32"');
    expect(html).toContain('kpi-grid');
    expect(html).toContain('detail-stats');
    expect(html).toContain('data-filter="uncertain"');
    expect(html).toContain('id="copyDiagBtn"');
    expect(html).toContain('https://github.com/tazzat-hub/stitch-orchestrator');
    expect(html).toContain('docs/GETTING-STARTED.md');
    expect(html).toContain('/[_\\s-]+/');
    expect(html).toContain('/^v(\\d+).*/');

    // 8. Narrow CORS preflight works for verified chrome-extension:// pairing exchange and blocks web origins
    const extOrigin = 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const preflight = await fetch(`${started.url}/api/v1/pairing/exchange`, {
      method: 'OPTIONS',
      headers: { Origin: extOrigin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' }
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe(extOrigin);
    expect(preflight.headers.get('vary')).toBe('Origin');

    const badPreflight = await fetch(`${started.url}/api/v1/pairing/exchange`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' }
    });
    expect(badPreflight.status).toBe(403);
    expect(badPreflight.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('wakes browser_wait_for_generation automatically when extension emits generation_observed over WS', async () => {
    const gw = createGateway({ port: 0, dbPath: ':memory:' });
    const started = await gw.start();
    cleanup.push(() => gw.stop());

    let extWs: WebSocket | null = null;
    let extSessionId = '';
    const sim = await connectSimExtension(started.url, gw.agentToken!, (msg, ws) => {
      extWs = ws;
      if (msg.type === 'prepare_prompt') {
        const p = msg.payload as Record<string, unknown>;
        ws.send(JSON.stringify({
          protocolVersion: PROTOCOL_VERSION,
          messageId: `reply-${msg.commandId}`,
          commandId: msg.commandId,
          inReplyTo: msg.messageId,
          sessionId: extSessionId,
          type: 'command_result',
          payload: {
            ok: true,
            job: {
              jobId: p.jobId,
              state: 'send_dispatched',
              promptSubmitted: true,
              chips: [{ id: 'node_1001', label: '0001 Overview' }],
              skipped: [],
              events: ['Send clicked once.'],
              tabId: 77
            }
          }
        }));
        setTimeout(() => {
          ws.send(JSON.stringify({
            protocolVersion: PROTOCOL_VERSION,
            messageId: 'ev-start',
            sessionId: extSessionId,
            type: 'job_event',
            payload: { jobId: p.jobId, type: 'generation_started', state: 'generating', reason: 'Stop active' }
          }));
        }, 25);
        setTimeout(() => {
          ws.send(JSON.stringify({
            protocolVersion: PROTOCOL_VERSION,
            messageId: 'ev-done',
            sessionId: extSessionId,
            type: 'job_event',
            payload: {
              jobId: p.jobId,
              type: 'generation_observed',
              state: 'reconciling',
              outcomeKind: 'screens_observed',
              observedNodeIds: ['node_2002'],
              confidence: 'high'
            }
          }));
        }, 60);
      }
    });
    extSessionId = sim.browserSessionId;

    const client = await createMcpClient(started.url, gw.agentToken!);
    const sub = await client.callTool({
      name: 'browser_submit_prompt',
      arguments: {
        projectId: 'demo_wait',
        prompt: 'Design @0001 in light mode',
        idempotencyKey: 'wait-ev-1'
      }
    });
    const subBody = JSON.parse((sub.content as Array<{ text: string }>)[0]!.text);
    expect(subBody.job.state).toBe('send_dispatched');

    const waited = await client.callTool({
      name: 'browser_wait_for_generation',
      arguments: { jobId: subBody.job.jobId, timeoutMs: 5000 }
    });
    const waitBody = JSON.parse((waited.content as Array<{ text: string }>)[0]!.text);
    expect(waitBody.timedOut).toBe(false);
    expect(waitBody.job.state).toBe('reconciling');
    expect(waitBody.job.observedNodeIds).toEqual(['node_2002']);
    expect(extWs).not.toBeNull();
  });

  it('exposes service identity on /health, auto-unlocks loopback dashboard safely, and completes 1-click pairing', async () => {
    const gw = createGateway({ port: 0, dbPath: ':memory:' });
    const started = await gw.start();
    cleanup.push(() => gw.stop());

    // 1. /health reports explicit service identity
    const health = await fetch(`${started.url}/health`).then(r => r.json()) as { ok: boolean; service: string };
    expect(health.ok).toBe(true);
    expect(health.service).toBe('stitch-orchestrator');

    // 2. Loopback GET / sets HttpOnly SameSite=Strict cookie + CSRF token
    const dashRes = await fetch(`${started.url}/`, { headers: { 'Sec-Fetch-Site': 'none' } });
    expect(dashRes.status).toBe(200);
    const setCookie = dashRes.headers.get('set-cookie') || '';
    expect(setCookie).toContain('stitch_dash_session=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');
    const cookiePair = setCookie.split(';')[0]!;
    const dashHtml = await dashRes.text();
    const csrfMatch = /<meta name="stitch-csrf" content="([^"]+)"/.exec(dashHtml);
    expect(csrfMatch?.[1]).toBeTruthy();
    const csrfToken = csrfMatch![1]!;

    // 3. Same-origin GET with cookie succeeds; cross-site Sec-Fetch-Site is blocked (403)
    const okJobs = await fetch(`${started.url}/api/v1/jobs`, {
      headers: { Cookie: cookiePair, 'Sec-Fetch-Site': 'same-origin' }
    });
    expect(okJobs.status).toBe(200);

    const badSite = await fetch(`${started.url}/api/v1/jobs`, {
      headers: { Cookie: cookiePair, 'Sec-Fetch-Site': 'cross-site' }
    });
    expect(badSite.status).toBe(403);

    // 4. Cookie-authenticated POST requires X-Stitch-CSRF
    const noCsrf = await fetch(`${started.url}/api/v1/pairing/code`, {
      method: 'POST',
      headers: { Cookie: cookiePair, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' },
      body: '{}'
    });
    expect(noCsrf.status).toBe(403);

    const withCsrf = await fetch(`${started.url}/api/v1/pairing/code`, {
      method: 'POST',
      headers: {
        Cookie: cookiePair,
        'Sec-Fetch-Site': 'same-origin',
        'X-Stitch-CSRF': csrfToken,
        'Content-Type': 'application/json'
      },
      body: '{}'
    });
    expect(withCsrf.status).toBe(200);

    // 5. 1-click pairing rejects non-extension origin
    const badReq = await fetch(`${started.url}/api/v1/pairing/request`, {
      method: 'POST',
      headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
      body: JSON.stringify({ extensionVersion: '0.5.0' })
    });
    expect(badReq.status).toBe(403);

    // 6. Verified chrome-extension origin creates pending request, polls, approves via dashboard, receives token ONCE
    const extOrigin = 'chrome-extension://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    const reqRes = await fetch(`${started.url}/api/v1/pairing/request`, {
      method: 'POST',
      headers: { Origin: extOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ extensionVersion: '0.5.0' })
    });
    expect(reqRes.status).toBe(201);
    expect(reqRes.headers.get('access-control-allow-origin')).toBe(extOrigin);
    const reqBody = await reqRes.json() as { requestId: string; pollToken: string; approveUrl: string };
    expect(reqBody.approveUrl).toContain(`/?approve=${reqBody.requestId}`);

    // Wrong poll token => 401
    const badPoll = await fetch(`${started.url}/api/v1/pairing/request/${reqBody.requestId}`, {
      headers: { Origin: extOrigin, 'X-Pairing-Poll-Token': 'wrong' }
    });
    expect(badPoll.status).toBe(401);

    // Pending before approval
    const pendPoll = await fetch(`${started.url}/api/v1/pairing/request/${reqBody.requestId}`, {
      headers: { Origin: extOrigin, 'X-Pairing-Poll-Token': reqBody.pollToken }
    }).then(r => r.json()) as { status: string };
    expect(pendPoll.status).toBe('pending');

    // Approve via dashboard cookie + CSRF (and confirm extension origin gets NO CORS header on approve)
    const approveRes = await fetch(`${started.url}/api/v1/pairing/requests/${reqBody.requestId}/approve`, {
      method: 'POST',
      headers: {
        Cookie: cookiePair,
        'Sec-Fetch-Site': 'same-origin',
        'X-Stitch-CSRF': csrfToken,
        'Content-Type': 'application/json'
      },
      body: '{}'
    });
    expect(approveRes.status).toBe(200);
    expect(approveRes.headers.get('access-control-allow-origin')).toBeNull();

    // Poll receives token ONCE
    const approvedPoll = await fetch(`${started.url}/api/v1/pairing/request/${reqBody.requestId}`, {
      headers: { Origin: extOrigin, 'X-Pairing-Poll-Token': reqBody.pollToken }
    }).then(r => r.json()) as { ok: boolean; status: string; token: string; browserSessionId: string };
    expect(approvedPoll.ok).toBe(true);
    expect(approvedPoll.status).toBe('approved');
    expect(approvedPoll.token).toBeTruthy();
    expect(approvedPoll.browserSessionId).toBeTruthy();

    // Second poll cannot re-read the token
    const secondPoll = await fetch(`${started.url}/api/v1/pairing/request/${reqBody.requestId}`, {
      headers: { Origin: extOrigin, 'X-Pairing-Poll-Token': reqBody.pollToken }
    });
    expect(secondPoll.status).toBe(404);

    // 7. LAN mode (allowLan: true) does NOT auto-issue loopback dashboard session cookie
    const lanGw = createGateway({ port: 0, dbPath: ':memory:', allowLan: true });
    const lanStarted = await lanGw.start();
    cleanup.push(() => lanGw.stop());
    const lanDash = await fetch(`${lanStarted.url}/`, { headers: { 'Sec-Fetch-Site': 'none' } });
    expect(lanDash.status).toBe(200);
    expect(lanDash.headers.get('set-cookie')).toBeNull();
  });

  it('saved projects: remove from list keeps history and reappears on sync; delete all data erases it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'stitch-orch-projects-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const store = new GatewayStore(join(dir, 'gateway.sqlite'));
    store.upsertKnownProjects([{ projectId: 'proj_a', name: 'Alpha' }, { projectId: 'proj_b', name: 'Beta' }]);
    const job = store.createJob({
      callerId: 'agent_1',
      idempotencyKey: 'k1',
      requestHash: 'h1',
      projectId: 'proj_a',
      mode: 'prepare',
      missingReferencePolicy: 'strict'
    });
    store.updateJob(job.jobId, { state: 'completed' });

    store.hideProject('proj_a');
    expect(store.listKnownProjects().map(p => p.projectId)).toEqual(['proj_b']);
    expect(store.listJobs(10, 'proj_a')).toHaveLength(1);

    store.upsertKnownProjects([{ projectId: 'proj_a', name: 'Alpha' }]);
    const summary = store.listProjectSummaries().find(p => p.projectId === 'proj_a')!;
    expect(summary.jobCount).toBe(1);
    expect(summary.eventCount).toBeGreaterThan(0);

    const deleted = store.deleteProjectData('proj_a');
    expect(deleted.jobs).toBe(1);
    expect(store.listJobs(10, 'proj_a')).toHaveLength(0);
    expect(store.listKnownProjects().map(p => p.projectId)).toEqual(['proj_b']);
    store.upsertKnownProjects([{ projectId: 'proj_a', name: 'Alpha' }]);
    expect(store.listKnownProjects().map(p => p.projectId).sort()).toEqual(['proj_a', 'proj_b']);
    store.close();
  });
});

// Standalone daemon RSS, burst, reconnect-storm, and multi-client soak harness (M7.4).
// Uses a simulated loopback browser executor; never connects to Google Stitch.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { cpus, platform, arch, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { PROTOCOL_VERSION } from '@tazzat/stitch-orchestrator-protocol';

const here = dirname(fileURLToPath(import.meta.url));
const gatewayBin = resolve(here, 'bin.js');

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx]! * 100) / 100;
}

function stats(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    count: samples.length,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
    maxMs: sorted.length ? Math.round(sorted[sorted.length - 1]! * 100) / 100 : 0
  };
}

function parseDurationSec(): number {
  const arg = process.argv.find(a => a.startsWith('--duration-sec='));
  const val = arg ? Number(arg.split('=')[1]) : 10;
  return Number.isFinite(val) && val >= 2 ? Math.min(3600, val) : 10;
}

async function connectSimBrowser(baseUrl: string, token: string, browserSessionId: string): Promise<WebSocket> {
  const wsUrl = baseUrl.replace(/^http/, 'ws') + '/ws';
  const ws = new WebSocket(wsUrl);
  await new Promise<void>((resolveReady, rejectReady) => {
    ws.on('open', () => {
      ws.send(JSON.stringify({
        protocolVersion: PROTOCOL_VERSION,
        messageId: `soak-hello-${Date.now()}`,
        sessionId: browserSessionId,
        type: 'hello',
        payload: { token, extensionVersion: '0.5.0-soak', capabilities: ['prepare'] }
      }));
    });
    ws.on('message', raw => {
      const msg = JSON.parse(raw.toString('utf8')) as { type: string; commandId?: string; messageId?: string; payload?: Record<string, unknown> };
      if (msg.type === 'hello_ack') {
        resolveReady();
        return;
      }
      if (msg.type === 'prepare_prompt') {
        ws.send(JSON.stringify({
          protocolVersion: PROTOCOL_VERSION,
          messageId: `res-${msg.commandId}`,
          commandId: msg.commandId,
          inReplyTo: msg.messageId,
          sessionId: browserSessionId,
          type: 'command_result',
          payload: {
            ok: true,
            job: {
              jobId: msg.payload?.jobId,
              state: 'prepared',
              promptSubmitted: false,
              chips: [{ id: 'node_1001', label: '@0001 Overview' }],
              skipped: [],
              events: ['Prepared 1 native mention(s).'],
              tabId: 101
            }
          }
        }));
      }
    });
    ws.on('error', rejectReady);
  });
  return ws;
}

async function runSoak() {
  const durationSec = parseDurationSec();
  const dataDir = mkdtempSync(join(tmpdir(), 'stitch-soak-'));
  const port = 48100 + Math.floor(Math.random() * 700);
  const baseUrl = `http://127.0.0.1:${port}`;
  const statePath = join(dataDir, 'runtime-state.json');

  const bootStart = performance.now();
  const child = spawn(process.execPath, [gatewayBin], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      STITCH_ORCHESTRATOR_HOST: '127.0.0.1',
      STITCH_ORCHESTRATOR_PORT: String(port),
      STITCH_ORCHESTRATOR_DATA_DIR: dataDir
    }
  });

  let stderrBuf = '';
  child.stderr?.on('data', chunk => { stderrBuf += chunk.toString('utf8'); });

  const clients: Client[] = [];
  let ws: WebSocket | null = null;

  try {
    // 1. Wait for standalone daemon startup and runtime-state.json
    const deadline = Date.now() + 10000;
    let ready = false;
    while (Date.now() < deadline) {
      if (existsSync(statePath)) {
        try {
          const h = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(500) });
          if (h.ok) {
            const body = (await h.json()) as { service?: string };
            if (body.service === 'stitch-orchestrator') {
              ready = true;
              break;
            }
          }
        } catch {
          // Still booting
        }
      }
      await new Promise(r => setTimeout(r, 50));
    }
    if (!ready) {
      throw new Error(`Standalone gateway failed to start on ${baseUrl}. stderr: ${stderrBuf}`);
    }
    const standaloneColdStartupMs = Math.round((performance.now() - bootStart) * 100) / 100;
    const state = JSON.parse(readFileSync(statePath, 'utf8')) as { agentToken: string; version: string };
    const authHeaders = { Authorization: `Bearer ${state.agentToken}` };

    // 2. Measure true standalone idle daemon RSS before any load
    const idleDoc = (await fetch(`${baseUrl}/api/v1/doctor`, { headers: authHeaders }).then(r => r.json())) as {
      memoryMb: number;
    };
    const standaloneIdleRssMb = idleDoc.memoryMb;

    // 3. Burst workload: 1,000 lightweight REST /health requests (concurrency 20)
    const burstStart = performance.now();
    const burstSamples: number[] = [];
    const burstTotal = 1000;
    const burstWorkers = 20;
    let burstErrors = 0;
    await Promise.all(
      Array.from({ length: burstWorkers }, async () => {
        for (let i = 0; i < burstTotal / burstWorkers; i++) {
          const t0 = performance.now();
          const res = await fetch(`${baseUrl}/health`);
          if (!res.ok) burstErrors++;
          await res.json();
          burstSamples.push(performance.now() - t0);
        }
      })
    );
    const burstElapsedSec = (performance.now() - burstStart) / 1000;
    const burstRps = Math.round(burstTotal / burstElapsedSec);

    // 4. Pair once and run reconnect storm (5 sequential drop + reconnect cycles)
    const pairCode = (await fetch(`${baseUrl}/api/v1/pairing/code`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: '{}'
    }).then(r => r.json())) as { pairingCode: string };

    const ex = (await fetch(`${baseUrl}/api/v1/pairing/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairingCode: pairCode.pairingCode, extensionVersion: '0.5.0-soak' })
    }).then(r => r.json())) as { token: string; browserSessionId: string };

    const reconnectSamples: number[] = [];
    for (let cycle = 0; cycle < 5; cycle++) {
      const t0 = performance.now();
      const s = await connectSimBrowser(baseUrl, ex.token, ex.browserSessionId);
      reconnectSamples.push(performance.now() - t0);
      await new Promise<void>(resolveClose => {
        s.once('close', () => resolveClose());
        s.close();
      });
    }
    ws = await connectSimBrowser(baseUrl, ex.token, ex.browserSessionId);

    // 5. Multi-client sustained soak (3 concurrent Streamable HTTP MCP clients on distinct projects)
    const clientCount = 3;
    for (let c = 0; c < clientCount; c++) {
      const client = new Client({ name: `soak-client-${c}`, version: '1.0.0' });
      const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
        requestInit: { headers: authHeaders }
      });
      await client.connect(transport);
      clients.push(client);
    }

    const soakEnd = Date.now() + durationSec * 1000;
    const soakJobSamples: number[] = [];
    let soakErrors = 0;
    await Promise.all(
      clients.map(async (client, idx) => {
        let iter = 0;
        while (Date.now() < soakEnd) {
          iter++;
          const t0 = performance.now();
          try {
            const res = await client.callTool({
              name: 'browser_prepare_prompt',
              arguments: {
                projectId: `soak_proj_${idx}`,
                prompt: `Soak iteration ${iter} referencing @0001`,
                idempotencyKey: `soak-${idx}-${iter}`
              }
            });
            if (res.isError) soakErrors++;
          } catch {
            soakErrors++;
          }
          soakJobSamples.push(performance.now() - t0);
        }
      })
    );

    const postDoc = (await fetch(`${baseUrl}/api/v1/doctor`, { headers: authHeaders }).then(r => r.json())) as {
      memoryMb: number;
      locks: { activeCount: number; uncertainCount: number };
      browser: { connectedCount: number };
    };

    const report = {
      synthetic: true,
      note: 'Standalone local gateway child process + simulated loopback WebSocket browser; never connects to Google Stitch.',
      timestamp: new Date().toISOString(),
      gatewayVersion: state.version,
      nodeVersion: process.version,
      os: `${platform()} ${arch()}`,
      cpu: cpus()[0]?.model || 'unknown',
      cpuCount: cpus().length,
      durationSec,
      metrics: {
        standaloneColdStartupMs,
        standaloneIdleRssMb,
        standalonePostSoakRssMb: postDoc.memoryMb,
        rssDeltaMb: Math.round((postDoc.memoryMb - standaloneIdleRssMb) * 10) / 10,
        burstRest: { ...stats(burstSamples), rps: burstRps, errors: burstErrors },
        reconnectStorm: stats(reconnectSamples),
        multiClientSoakJobs: {
          clients: clientCount,
          ...stats(soakJobSamples),
          errors: soakErrors
        },
        postSoakActiveLocks: postDoc.locks.activeCount,
        postSoakUncertainLocks: postDoc.locks.uncertainCount,
        postSoakConnectedBrowsers: postDoc.browser.connectedCount
      }
    };

    console.log(JSON.stringify(report, null, 2));

    if (burstErrors > 0 || soakErrors > 0 || postDoc.locks.activeCount > 0 || postDoc.locks.uncertainCount > 0) {
      throw new Error(
        `Soak validation failed: burstErrors=${burstErrors}, soakErrors=${soakErrors}, activeLocks=${postDoc.locks.activeCount}`
      );
    }
  } finally {
    for (const c of clients) {
      try { await c.close(); } catch {}
    }
    try { ws?.close(); } catch {}
    try { child.kill('SIGTERM'); } catch {}
    await new Promise(r => setTimeout(r, 250));
    try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
  }
}

runSoak().catch(err => {
  console.error(err);
  process.exit(1);
});

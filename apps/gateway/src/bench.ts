import { cpus, platform, arch } from 'node:os';
import { performance } from 'node:perf_hooks';
import { WebSocket } from 'ws';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { PROTOCOL_VERSION } from '@tazzat/stitch-orchestrator-protocol';
import { createGateway, GATEWAY_VERSION } from './server.js';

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
    p99Ms: percentile(sorted, 99)
  };
}

async function runBench() {
  const startBoot = performance.now();
  const gw = createGateway({ port: 0, dbPath: ':memory:' });
  const started = await gw.start();
  const coldStartupMs = Math.round((performance.now() - startBoot) * 100) / 100;

  const token = gw.agentToken!;
  const pairing = gw.store.createPairingCode();
  const pairRes = await fetch(`${started.url}/api/v1/pairing/exchange`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pairingCode: pairing.pairingCode, extensionVersion: '0.5.0-sim' })
  }).then(r => r.json()) as { token: string; browserSessionId: string };

  // Simulated browser executor over real loopback WebSocket (never touches Google Stitch)
  const ws = new WebSocket(`ws://${started.host}:${started.port}/ws`);
  await new Promise<void>((resolve, reject) => {
    ws.on('open', () => {
      ws.send(JSON.stringify({
        protocolVersion: PROTOCOL_VERSION,
        messageId: 'sim-hello',
        sessionId: pairRes.browserSessionId,
        type: 'hello',
        payload: { token: pairRes.token, extensionVersion: '0.5.0-sim', capabilities: ['prepare'] }
      }));
    });
    ws.on('message', raw => {
      const msg = JSON.parse(raw.toString('utf8'));
      if (msg.type === 'hello_ack') resolve();
      if (msg.type === 'prepare_prompt') {
        ws.send(JSON.stringify({
          protocolVersion: PROTOCOL_VERSION,
          messageId: `res-${msg.commandId}`,
          commandId: msg.commandId,
          inReplyTo: msg.messageId,
          sessionId: pairRes.browserSessionId,
          type: 'command_result',
          payload: {
            ok: true,
            job: {
              jobId: msg.payload.jobId,
              state: 'prepared',
              promptSubmitted: false,
              chips: [{ id: 'node_1', label: '0001 Overview' }],
              skipped: [],
              events: ['Prepared 1 native mention(s).'],
              tabId: 42
            }
          }
        }));
      }
    });
    ws.on('error', reject);
  });

  // 1. Lightweight REST benchmark (/health, 100 requests after 10 warmup)
  for (let i = 0; i < 10; i++) await fetch(`${started.url}/health`);
  const restSamples: number[] = [];
  for (let i = 0; i < 100; i++) {
    const t0 = performance.now();
    const res = await fetch(`${started.url}/health`);
    await res.json();
    restSamples.push(performance.now() - t0);
  }

  // 2. Lightweight Streamable HTTP MCP benchmark (browser_get_status, 50 calls after 5 warmup)
  const client = new Client({ name: 'stitch-bench-client', version: '0.1.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${started.url}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } }
  });
  await client.connect(transport);
  for (let i = 0; i < 5; i++) await client.callTool({ name: 'browser_get_status', arguments: {} });
  const mcpSamples: number[] = [];
  for (let i = 0; i < 50; i++) {
    const t0 = performance.now();
    await client.callTool({ name: 'browser_get_status', arguments: {} });
    mcpSamples.push(performance.now() - t0);
  }

  // 3. Persisted job + WS dispatch round-trip (50 synthetic prepare jobs)
  const jobSamples: number[] = [];
  for (let i = 0; i < 50; i++) {
    const t0 = performance.now();
    await client.callTool({
      name: 'browser_prepare_prompt',
      arguments: {
        projectId: 'bench_demo',
        prompt: `Synthetic benchmark prompt ${i} referencing @0001`,
        idempotencyKey: `bench-${i}`
      }
    });
    jobSamples.push(performance.now() - t0);
  }

  const rssMb = Math.round((process.memoryUsage().rss / (1024 * 1024)) * 100) / 100;

  await client.close();
  ws.close();
  await gw.stop();

  const report = {
    synthetic: true,
    note: 'Simulated local browser executor over loopback WebSocket; never connects to Google Stitch.',
    timestamp: new Date().toISOString(),
    gatewayVersion: GATEWAY_VERSION,
    nodeVersion: process.version,
    os: `${platform()} ${arch()}`,
    cpu: cpus()[0]?.model || 'unknown',
    cpuCount: cpus().length,
    metrics: {
      coldStartupMs,
      rssMb,
      lightweightRest: stats(restSamples),
      lightweightMcp: stats(mcpSamples),
      persistedJobWithSimulatedWs: stats(jobSamples)
    }
  };

  console.log(JSON.stringify(report, null, 2));
}

runBench().catch(err => {
  console.error(err);
  process.exit(1);
});

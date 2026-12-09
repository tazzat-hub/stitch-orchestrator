#!/usr/bin/env node
import { chmodSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { DEFAULT_GATEWAY_HOST, DEFAULT_GATEWAY_PORT } from '@tazzat/stitch-orchestrator-protocol';
import { resolveAppPaths } from './paths.js';
import { GATEWAY_VERSION, createGateway } from './server.js';

function writePrivateJson(filePath: string, data: unknown): void {
  writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  if (process.platform !== 'win32') {
    try {
      chmodSync(filePath, 0o600);
    } catch {
      // Best-effort POSIX permission lock.
    }
  }
}

async function main(): Promise<void> {
  const paths = resolveAppPaths();
  mkdirSync(paths.dataDir, { recursive: true });

  const host = process.env.STITCH_ORCHESTRATOR_HOST || DEFAULT_GATEWAY_HOST;
  const port = Number(process.env.STITCH_ORCHESTRATOR_PORT || DEFAULT_GATEWAY_PORT);
  const allowLan = process.env.STITCH_ORCHESTRATOR_ALLOW_LAN === 'true';

  let existingToken: string | undefined;
  if (existsSync(paths.statePath)) {
    try {
      const saved = JSON.parse(readFileSync(paths.statePath, 'utf8')) as { agentToken?: string };
      if (typeof saved.agentToken === 'string' && saved.agentToken.length > 0) {
        existingToken = saved.agentToken;
      }
    } catch {
      // Re-issue clean token if state file unreadable.
    }
  }

  const gateway = createGateway({
    host,
    port,
    allowLan,
    dbPath: paths.dbPath,
    initialAgentToken: existingToken
  });

  const started = await gateway.start();
  const effectiveToken = gateway.agentToken ?? existingToken ?? null;

  writePrivateJson(paths.statePath, {
    version: GATEWAY_VERSION,
    pid: process.pid,
    host: started.host,
    port: started.port,
    mcpUrl: `${started.url}/mcp`,
    wsUrl: `ws://${started.host}:${started.port}/ws`,
    dashboardUrl: `${started.url}/`,
    dbPath: paths.dbPath,
    agentToken: effectiveToken,
    startedAt: new Date().toISOString()
  });
  writeFileSync(paths.pidPath, String(process.pid), 'utf8');

  console.log(`Stitch Orchestrator Gateway v${GATEWAY_VERSION} listening on ${started.url}`);
  console.log(`MCP Streamable HTTP endpoint: ${started.url}/mcp`);
  console.log(`Extension WebSocket endpoint: ws://${started.host}:${started.port}/ws`);
  console.log(`Local state saved to: ${paths.statePath}`);

  const shutdown = async () => {
    try {
      await gateway.stop();
    } finally {
      try {
        unlinkSync(paths.pidPath);
      } catch {
        // Ignore if already removed.
      }
      process.exit(0);
    }
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch(err => {
  console.error('Stitch Orchestrator Gateway failed to start:', err);
  process.exit(1);
});

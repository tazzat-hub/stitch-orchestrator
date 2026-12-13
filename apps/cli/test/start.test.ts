import { createServer, type Server } from 'node:net';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_GATEWAY_PORT } from '@stitch-orchestrator/protocol';
import { createGateway, resolveAppPaths } from '@stitch-orchestrator/gateway';
import { findStartFailure, runDoctor, startGatewayDaemon, stopGatewayDaemon } from '../src/index.js';

// These tests spawn the built gateway (`pnpm build` first), the same way `stitch-orchestrator start` does.

const cleanups: Array<() => Promise<void> | void> = [];
const savedEnv = { host: process.env.STITCH_ORCHESTRATOR_HOST, port: process.env.STITCH_ORCHESTRATOR_PORT };

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
  for (const [key, value] of [
    ['STITCH_ORCHESTRATOR_HOST', savedEnv.host],
    ['STITCH_ORCHESTRATOR_PORT', savedEnv.port]
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  // The stopped gateway can hold its database for a moment on Windows.
  cleanups.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  return dir;
}

async function listen(server: Server, port = 0): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  return typeof addr === 'object' && addr ? addr.port : 0;
}

async function freePort(): Promise<number> {
  const server = createServer();
  const port = await listen(server);
  await new Promise<void>(resolve => server.close(() => resolve()));
  return port;
}

function writeState(dir: string, host: string, port: number): void {
  const paths = resolveAppPaths(dir);
  writeFileSync(paths.statePath, JSON.stringify({ host, port, pid: 1 }));
}

describe('findStartFailure', () => {
  it('reads a bind error from the gateway log', () => {
    const log = [
      'Stitch Orchestrator Gateway v0.6.0 listening on http://127.0.0.1:27831',
      "Stitch Orchestrator Gateway failed to start: Error: listen EADDRINUSE: address already in use 127.0.0.1:27831",
      '    at Server.setupListenHandle [as _listen2] (node:net:1940:16) {',
      "  code: 'EADDRINUSE',",
      '}'
    ].join('\n');
    expect(findStartFailure(log)).toEqual({
      code: 'EADDRINUSE',
      line: 'Error: listen EADDRINUSE: address already in use 127.0.0.1:27831'
    });
  });

  it('ignores a failure followed by a successful start', () => {
    const log = [
      'Stitch Orchestrator Gateway failed to start: Error: listen EACCES: permission denied 127.0.0.1:27831',
      'Stitch Orchestrator Gateway v0.6.0 listening on http://127.0.0.1:27832'
    ].join('\n');
    expect(findStartFailure(log)).toBeNull();
  });

  it('reports other start failures without a bind code', () => {
    const failure = findStartFailure('Stitch Orchestrator Gateway failed to start: Error: database is locked\n');
    expect(failure).toEqual({ code: null, line: 'Error: database is locked' });
  });
});

describe('startGatewayDaemon', () => {
  it('uses a default port below the WSL and Windows dynamic port ranges', () => {
    expect(DEFAULT_GATEWAY_PORT).toBeLessThan(32768);
  });

  it('starts on STITCH_ORCHESTRATOR_PORT even when runtime-state.json names the port of an earlier run', async () => {
    const dir = tempDir('stitch-cli-start-env-');
    const stalePort = await freePort();
    const port = await freePort();
    writeState(dir, '127.0.0.1', stalePort);
    process.env.STITCH_ORCHESTRATOR_PORT = String(port);

    cleanups.push(async () => {
      await stopGatewayDaemon({ dataDir: dir });
    });
    const res = await startGatewayDaemon({ dataDir: dir });
    expect(res.ok).toBe(true);
    expect(res.alreadyRunning).toBe(false);
    expect(res.url).toBe(`http://127.0.0.1:${port}`);

    const doctor = await runDoctor({ dataDir: dir, homeDir: dir });
    expect(doctor.gateway.reachable).toBe(true);
    expect(doctor.gateway.url).toBe(`http://127.0.0.1:${port}`);
  }, 20_000);

  it('reports the bind error as soon as the gateway exits, and doctor repeats it', async () => {
    const dir = tempDir('stitch-cli-start-bind-');
    // Holds the port without answering HTTP, like a port reserved by the system.
    const holder = createServer(socket => socket.destroy());
    const port = await listen(holder);
    cleanups.push(() => new Promise<void>(resolve => holder.close(() => resolve())));
    process.env.STITCH_ORCHESTRATOR_PORT = String(port);

    const startedAt = Date.now();
    await expect(startGatewayDaemon({ dataDir: dir })).rejects.toThrow(
      new RegExp(`could not listen on 127\\.0\\.0\\.1:${port} \\((EADDRINUSE|EACCES)\\).*STITCH_ORCHESTRATOR_PORT`)
    );
    expect(Date.now() - startedAt).toBeLessThan(7_000);

    const doctor = await runDoctor({ dataDir: dir, homeDir: dir });
    expect(doctor.gateway.reachable).toBe(false);
    expect(doctor.nextActions.some(a => a.includes(`could not listen on 127.0.0.1:${port}`))).toBe(true);
  }, 20_000);

  it('refuses to start a second gateway while the earlier one still runs on another port', async () => {
    const dir = tempDir('stitch-cli-start-moved-');
    const gw = createGateway({ port: 0, dbPath: ':memory:' });
    const started = await gw.start();
    cleanups.push(() => gw.stop());
    writeState(dir, started.host, started.port);
    writeFileSync(resolveAppPaths(dir).pidPath, String(process.pid));
    process.env.STITCH_ORCHESTRATOR_PORT = String(await freePort());

    await expect(startGatewayDaemon({ dataDir: dir })).rejects.toThrow(
      new RegExp(`already running at http://127\\.0\\.0\\.1:${started.port}.*stitch-orchestrator stop`)
    );
  });
});

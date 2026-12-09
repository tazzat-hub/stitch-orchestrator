import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, unlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { DEFAULT_GATEWAY_HOST, DEFAULT_GATEWAY_PORT } from '@tazzat/stitch-orchestrator-protocol';
import { GATEWAY_SERVICE_ID, resolveAppPaths } from '@tazzat/stitch-orchestrator-gateway';
import { applyHttpMcpRegistration, detectAllClients, type SupportedClient } from './client-config.js';
import { readRuntimeState, runDoctor } from './doctor.js';

const require = createRequire(import.meta.url);

export interface CliContext {
  dataDir?: string;
  homeDir?: string;
  gatewayUrl?: string;
  token?: string;
}

async function probeHealth(url: string): Promise<'stitch-orchestrator' | 'other-service' | 'unreachable'> {
  try {
    const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return 'other-service';
    const data = (await res.json().catch(() => null)) as { service?: unknown } | null;
    return data?.service === GATEWAY_SERVICE_ID ? 'stitch-orchestrator' : 'other-service';
  } catch {
    return 'unreachable';
  }
}

function resolveGatewayEndpoint(ctx: CliContext): { url: string; token: string | null } {
  const paths = resolveAppPaths(ctx.dataDir);
  const state = readRuntimeState(paths);
  const envHost = process.env.STITCH_ORCHESTRATOR_HOST || DEFAULT_GATEWAY_HOST;
  const envPort = Number(process.env.STITCH_ORCHESTRATOR_PORT || DEFAULT_GATEWAY_PORT);
  const url = ctx.gatewayUrl || (state?.host && state?.port ? `http://${state.host}:${state.port}` : `http://${envHost}:${envPort}`);
  const token = ctx.token || state?.agentToken || process.env.STITCH_ORCHESTRATOR_TOKEN || null;
  return { url, token };
}

export async function startGatewayDaemon(ctx: CliContext = {}): Promise<{ ok: boolean; alreadyRunning: boolean; url: string; pid?: number }> {
  const paths = resolveAppPaths(ctx.dataDir);
  const { url } = resolveGatewayEndpoint(ctx);
  const probe = await probeHealth(url);
  if (probe === 'stitch-orchestrator') {
    const state = readRuntimeState(paths);
    return { ok: true, alreadyRunning: true, url, pid: state?.pid };
  }
  if (probe === 'other-service') {
    throw new Error(
      `Port at ${url} is occupied by another service (not ${GATEWAY_SERVICE_ID}). Set STITCH_ORCHESTRATOR_PORT=<free port> and retry.`
    );
  }

  mkdirSync(paths.dataDir, { recursive: true });
  const gatewayBin = require.resolve('@tazzat/stitch-orchestrator-gateway/dist/bin.js');
  const outFd = openSync(paths.logPath, 'a');
  const child = spawn(process.execPath, [gatewayBin], {
    detached: true,
    stdio: ['ignore', outFd, outFd],
    env: {
      ...process.env,
      ...(ctx.dataDir ? { STITCH_ORCHESTRATOR_DATA_DIR: ctx.dataDir } : {})
    }
  });
  child.unref();

  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    if ((await probeHealth(url)) === 'stitch-orchestrator') {
      const state = readRuntimeState(paths);
      return { ok: true, alreadyRunning: false, url, pid: state?.pid ?? child.pid };
    }
    await new Promise(r => setTimeout(r, 150));
  }
  throw new Error(`Gateway failed to become healthy at ${url}. Check logs at ${paths.logPath}.`);
}

export async function stopGatewayDaemon(ctx: CliContext = {}): Promise<{ ok: boolean; stopped: boolean }> {
  const paths = resolveAppPaths(ctx.dataDir);
  if (!existsSync(paths.pidPath)) {
    return { ok: true, stopped: false };
  }
  const pid = Number(readFileSync(paths.pidPath, 'utf8').trim());
  if (Number.isInteger(pid) && pid > 0) {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      // Already exited.
    }
  }
  try {
    unlinkSync(paths.pidPath);
  } catch {
    // Ignore.
  }
  return { ok: true, stopped: true };
}

async function apiJson(ctx: CliContext, path: string, method = 'GET', body?: unknown): Promise<Record<string, unknown>> {
  const { url, token } = resolveGatewayEndpoint(ctx);
  if (!token) {
    throw new Error('No gateway bearer token found. Run `stitch-orchestrator start` first.');
  }
  const res = await fetch(`${url}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(5000)
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const err = data.error as { code?: string; message?: string } | undefined;
    throw new Error(err ? `${err.code}: ${err.message}` : `HTTP ${res.status}`);
  }
  return data;
}

export async function createPairingCode(ctx: CliContext = {}): Promise<{ pairingCode: string; expiresAt: number }> {
  const data = await apiJson(ctx, '/api/v1/pairing/code', 'POST', {});
  return {
    pairingCode: String(data.pairingCode),
    expiresAt: Number(data.expiresAt)
  };
}

export async function unpairAllBrowsers(ctx: CliContext = {}): Promise<{ revokedCount: number }> {
  const data = await apiJson(ctx, '/api/v1/credentials');
  const creds = (data.credentials as Array<{ id: string; kind: string; revokedAt: number | null }>) || [];
  let revokedCount = 0;
  for (const c of creds) {
    if (c.kind === 'browser' && !c.revokedAt) {
      await apiJson(ctx, `/api/v1/credentials/${encodeURIComponent(c.id)}/revoke`, 'POST', {});
      revokedCount++;
    }
  }
  return { revokedCount };
}

export async function listJobs(ctx: CliContext = {}): Promise<unknown[]> {
  const data = await apiJson(ctx, '/api/v1/jobs');
  return (data.jobs as unknown[]) || [];
}

export async function listLocks(ctx: CliContext = {}): Promise<unknown[]> {
  const data = await apiJson(ctx, '/api/v1/locks');
  return (data.locks as unknown[]) || [];
}

export async function runInit(opts: CliContext & {
  clients?: SupportedClient[];
  apply?: boolean;
  startDaemon?: boolean;
  useEnvVar?: boolean;
} = {}) {
  const detected = detectAllClients({ homeDir: opts.homeDir });
  let daemonResult: { ok: boolean; alreadyRunning: boolean; url: string; pid?: number } | null = null;
  if (opts.startDaemon) {
    daemonResult = await startGatewayDaemon(opts);
  }
  const { url, token } = resolveGatewayEndpoint(opts);
  const mcpUrl = `${url}/mcp`;
  const targets = opts.clients && opts.clients.length > 0 ? opts.clients : (['claude-code', 'codex', 'antigravity'] as SupportedClient[]);
  const plans = targets.map(client =>
    applyHttpMcpRegistration({
      client,
      mcpUrl,
      bearerToken: !opts.useEnvVar && token ? token : undefined,
      dryRun: !opts.apply,
      homeDir: opts.homeDir
    })
  );
  const doctor = await runDoctor(opts);
  return {
    detected,
    daemon: daemonResult,
    mcpUrl,
    authMode: !opts.useEnvVar && token ? 'local-bearer-token' : 'env-var',
    applied: !!opts.apply,
    plans,
    doctor
  };
}

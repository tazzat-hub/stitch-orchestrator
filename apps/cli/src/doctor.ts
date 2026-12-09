import { existsSync, readFileSync } from 'node:fs';
import {
  DEFAULT_GATEWAY_HOST,
  DEFAULT_GATEWAY_PORT,
  PROTOCOL_VERSION,
  createStructuredError
} from '@tazzat/stitch-orchestrator-protocol';
import { GATEWAY_SERVICE_ID, resolveAppPaths, type AppPaths } from '@tazzat/stitch-orchestrator-gateway';
import { detectAllClients, type ClientDetection } from './client-config.js';

export interface RuntimeStateFile {
  version?: string;
  pid?: number;
  host?: string;
  port?: number;
  mcpUrl?: string;
  wsUrl?: string;
  dashboardUrl?: string;
  dbPath?: string;
  agentToken?: string;
  startedAt?: string;
}

export function readRuntimeState(paths: AppPaths): RuntimeStateFile | null {
  if (!existsSync(paths.statePath)) return null;
  try {
    return JSON.parse(readFileSync(paths.statePath, 'utf8')) as RuntimeStateFile;
  } catch {
    return null;
  }
}

export interface DoctorReport {
  ok: boolean;
  offlineDiagnosis: boolean;
  runtime: {
    nodeVersion: string;
    meetsNode24: boolean;
    platform: NodeJS.Platform;
  };
  gateway: {
    reachable: boolean;
    url: string;
    version: string | null;
    protocolVersion: number | null;
    connectedBrowsers: number;
    error: ReturnType<typeof createStructuredError> | null;
  };
  locks: {
    activeCount: number;
    uncertainCount: number;
  };
  clients: ClientDetection[];
  nextActions: string[];
}

export async function runDoctor(opts: {
  dataDir?: string;
  homeDir?: string;
  gatewayUrl?: string;
  token?: string;
} = {}): Promise<DoctorReport> {
  const paths = resolveAppPaths(opts.dataDir);
  const state = readRuntimeState(paths);
  const envHost = process.env.STITCH_ORCHESTRATOR_HOST || DEFAULT_GATEWAY_HOST;
  const envPort = Number(process.env.STITCH_ORCHESTRATOR_PORT || DEFAULT_GATEWAY_PORT);
  const url = opts.gatewayUrl || (state?.host && state?.port ? `http://${state.host}:${state.port}` : `http://${envHost}:${envPort}`);
  const token = opts.token || state?.agentToken || process.env.STITCH_ORCHESTRATOR_TOKEN || null;

  const major = Number(process.versions.node.split('.')[0] || 0);
  const meetsNode24 = major >= 24;
  const clients = detectAllClients({ homeDir: opts.homeDir });
  const nextActions: string[] = [];

  if (!meetsNode24) {
    nextActions.push(`Upgrade Node.js to 24 LTS or newer (current: ${process.version}).`);
  }

  let reachable = false;
  let version: string | null = null;
  let protocolVersion: number | null = null;
  let connectedBrowsers = 0;
  let gwError: ReturnType<typeof createStructuredError> | null = null;
  let activeCount = 0;
  let uncertainCount = 0;

  try {
    const healthRes = await fetch(`${url}/health`, { signal: AbortSignal.timeout(2500) });
    if (healthRes.ok) {
      const h = (await healthRes.json().catch(() => null)) as {
        service?: string;
        version?: string;
        protocolVersion?: number;
        connectedBrowsers?: number;
      } | null;
      if (h?.service === GATEWAY_SERVICE_ID) {
        reachable = true;
        version = h.version ?? null;
        protocolVersion = h.protocolVersion ?? null;
        connectedBrowsers = h.connectedBrowsers ?? 0;
      } else {
        gwError = createStructuredError(
          'GATEWAY_UNAVAILABLE',
          `Port at ${url} is occupied by another service (expected service '${GATEWAY_SERVICE_ID}').`
        );
        nextActions.push('Set STITCH_ORCHESTRATOR_PORT=<free port> (for example 47832) and restart the gateway.');
      }
    } else {
      gwError = createStructuredError('GATEWAY_UNAVAILABLE', `Gateway health endpoint returned HTTP ${healthRes.status}.`);
    }
  } catch {
    gwError = createStructuredError(
      'GATEWAY_UNAVAILABLE',
      `Local gateway at ${url} is unreachable. Start it with 'stitch-orchestrator start'.`
    );
    nextActions.push('Run `stitch-orchestrator start` to launch the shared local HTTP gateway.');
  }

  if (reachable && token) {
    try {
      const docRes = await fetch(`${url}/api/v1/doctor`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(2500)
      });
      if (docRes.ok) {
        const d = (await docRes.json()) as { locks?: { activeCount?: number; uncertainCount?: number } };
        activeCount = d.locks?.activeCount ?? 0;
        uncertainCount = d.locks?.uncertainCount ?? 0;
      }
    } catch {
      // Health already confirmed reachability.
    }
  }

  if (reachable && connectedBrowsers === 0) {
    nextActions.push('Open Chrome, load the Stitch Orchestrator extension, and click "1-click connect (localhost)" (or run `stitch-orchestrator pair`).');
  }
  if (uncertainCount > 0) {
    nextActions.push(`Resolve ${uncertainCount} uncertain project lock(s) via 'stitch-orchestrator locks' or browser_reconcile_job.`);
  }
  if (protocolVersion !== null && protocolVersion !== PROTOCOL_VERSION) {
    nextActions.push(`Gateway protocol version ${protocolVersion} does not match CLI protocol ${PROTOCOL_VERSION}.`);
  }

  const ok = meetsNode24 && reachable && connectedBrowsers > 0 && uncertainCount === 0;
  return {
    ok,
    offlineDiagnosis: !reachable,
    runtime: {
      nodeVersion: process.version,
      meetsNode24,
      platform: process.platform
    },
    gateway: {
      reachable,
      url,
      version,
      protocolVersion,
      connectedBrowsers,
      error: gwError
    },
    locks: { activeCount, uncertainCount },
    clients,
    nextActions
  };
}

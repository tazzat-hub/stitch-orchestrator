import { existsSync, readFileSync } from 'node:fs';
import {
  DEFAULT_GATEWAY_HOST,
  DEFAULT_GATEWAY_PORT,
  PROTOCOL_VERSION,
  createStructuredError
} from '@stitch-orchestrator/protocol';
import { GATEWAY_SERVICE_ID, resolveAppPaths, type AppPaths } from '@stitch-orchestrator/gateway';
import { detectAllClients, type ClientDetection } from './client-config.js';
import { bindFailureMessage, findStartFailure, readLog } from './gateway-log.js';
import { detectStitchCli, stitchCliNextActions, type CommandRunner, type StitchCliDetection } from './stitch-cli.js';
import { CLI_VERSION, checkForUpdates, type UpdateCheckResult } from './update.js';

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
    cliVersion: string;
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
    connectedExtensionVersion: string | null;
    error: ReturnType<typeof createStructuredError> | null;
  };
  locks: {
    activeCount: number;
    uncertainCount: number;
  };
  /** Official Stitch CLI (`@google/stitch`): the primary path for direct project access. Advisory: never affects `ok`. Null when not requested. */
  stitchCli: StitchCliDetection | null;
  clients: ClientDetection[];
  updates?: UpdateCheckResult;
  nextActions: string[];
}

export async function runDoctor(opts: {
  dataDir?: string;
  homeDir?: string;
  gatewayUrl?: string;
  token?: string;
  checkUpdates?: boolean;
  registryUrl?: string;
  releasesApiUrl?: string | null;
  /**
   * Run the read-only `stitch` CLI check: `true` uses the real CLI, a runner injects one (tests).
   * Off by default so callers that only need gateway state (update, init) never spawn it.
   */
  stitchCli?: boolean | CommandRunner;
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
  let connectedExtensionVersion: string | null = null;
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
        nextActions.push(`Set STITCH_ORCHESTRATOR_PORT=<free port> (for example ${DEFAULT_GATEWAY_PORT + 1}) and restart the gateway.`);
      }
    } else {
      gwError = createStructuredError('GATEWAY_UNAVAILABLE', `Gateway health endpoint returned HTTP ${healthRes.status}.`);
    }
  } catch {
    gwError = createStructuredError(
      'GATEWAY_UNAVAILABLE',
      `Local gateway at ${url} is unreachable. Start it with 'stitch-orchestrator start'.`
    );
    // If the last start failed to bind, say why; starting again would fail the same way.
    const failure = findStartFailure(readLog(paths.logPath));
    if (failure?.code) {
      const at = failure.line.match(/(\[[0-9a-fA-F:]+\]|[0-9a-zA-Z.-]+):(\d+)\s*$/);
      nextActions.push(bindFailureMessage(failure.code, at ? at[1]!.replace(/^\[|\]$/g, '') : envHost, at ? Number(at[2]) : envPort));
    } else {
      nextActions.push('Run `stitch-orchestrator start` to launch the shared local HTTP gateway.');
    }
  }

  if (reachable && token) {
    try {
      const docRes = await fetch(`${url}/api/v1/doctor`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(2500)
      });
      if (docRes.ok) {
        const d = (await docRes.json()) as {
          locks?: { activeCount?: number; uncertainCount?: number };
          browser?: { sessions?: Array<{ extensionVersion?: string }> };
        };
        activeCount = d.locks?.activeCount ?? 0;
        uncertainCount = d.locks?.uncertainCount ?? 0;
        connectedExtensionVersion = d.browser?.sessions?.[0]?.extensionVersion ?? null;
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

  const stitchCli = opts.stitchCli
    ? await detectStitchCli(typeof opts.stitchCli === 'function' ? opts.stitchCli : undefined)
    : null;
  if (stitchCli) nextActions.push(...stitchCliNextActions(stitchCli));

  let updates: UpdateCheckResult | undefined;
  if (opts.checkUpdates) {
    updates = await checkForUpdates({
      currentCliVersion: CLI_VERSION,
      connectedExtensionVersion,
      registryUrl: opts.registryUrl,
      releasesApiUrl: opts.releasesApiUrl
    });
    if (updates.cli.updateAvailable && updates.cli.latest) {
      nextActions.push(
        `Update available: ${updates.cli.packageName} ${updates.cli.current} -> ${updates.cli.latest}. Run 'stitch-orchestrator update --apply' (or '${updates.cli.installCommand} && stitch-orchestrator restart').`
      );
    }
  }

  const ok = meetsNode24 && reachable && connectedBrowsers > 0 && uncertainCount === 0;
  return {
    ok,
    offlineDiagnosis: !reachable,
    runtime: {
      cliVersion: CLI_VERSION,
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
      connectedExtensionVersion,
      error: gwError
    },
    locks: { activeCount, uncertainCount },
    stitchCli,
    clients,
    ...(updates ? { updates } : {}),
    nextActions
  };
}

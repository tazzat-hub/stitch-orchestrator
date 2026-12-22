import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';

const require = createRequire(import.meta.url);
const cliPkg = require('../package.json') as { name: string; version: string };

export const CLI_PACKAGE_NAME = cliPkg.name || '@stitch-orchestrator/cli';
export const CLI_VERSION = cliPkg.version || '0.1.0-alpha.1';
export const DEFAULT_NPM_LATEST_URL = `https://registry.npmjs.org/${encodeURIComponent(CLI_PACKAGE_NAME)}/latest`;
export const DEFAULT_GITHUB_RELEASES_API = 'https://api.github.com/repos/tazzat-hub/stitch-orchestrator/releases?per_page=1';
export const RELEASES_PAGE_URL = 'https://github.com/tazzat-hub/stitch-orchestrator/releases';

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: Array<string | number>;
}

function parseSemver(raw: string): ParsedSemver | null {
  const clean = raw.trim().replace(/^v/, '');
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(clean);
  if (!m) return null;
  const prerelease = m[4]
    ? m[4].split('.').map(part => (/^\d+$/.test(part) ? Number(part) : part))
    : [];
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease
  };
}

/**
 * Returns -1 if a < b, 0 if equal, 1 if a > b (SemVer 2.0.0 precedence).
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return a.localeCompare(b);
  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;

  const aPre = pa.prerelease;
  const bPre = pb.prerelease;
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1; // Release > prerelease
  if (bPre.length === 0) return -1;

  const len = Math.max(aPre.length, bPre.length);
  for (let i = 0; i < len; i++) {
    const ai = aPre[i];
    const bi = bPre[i];
    if (ai === undefined) return -1;
    if (bi === undefined) return 1;
    if (ai === bi) continue;
    const aNum = typeof ai === 'number';
    const bNum = typeof bi === 'number';
    if (aNum && bNum) return ai < bi ? -1 : 1;
    if (aNum) return -1; // Numeric identifiers have lower precedence than non-numeric
    if (bNum) return 1;
    return String(ai) < String(bi) ? -1 : 1;
  }
  return 0;
}

export interface UpdateCheckResult {
  checked: boolean;
  skippedReason: string | null;
  cli: {
    packageName: string;
    current: string;
    latest: string | null;
    updateAvailable: boolean;
    installCommand: string;
  };
  extension: {
    connectedVersion: string | null;
    latestReleaseTag: string | null;
    releasesPageUrl: string;
  };
  error: string | null;
}

export interface CheckUpdatesOptions {
  currentCliVersion?: string;
  connectedExtensionVersion?: string | null;
  registryUrl?: string;
  releasesApiUrl?: string | null;
  timeoutMs?: number;
  skipNetwork?: boolean;
}

export async function checkForUpdates(opts: CheckUpdatesOptions = {}): Promise<UpdateCheckResult> {
  const current = opts.currentCliVersion || CLI_VERSION;
  const installCommand = `npm install -g ${CLI_PACKAGE_NAME}@latest`;
  const baseResult: UpdateCheckResult = {
    checked: false,
    skippedReason: null,
    cli: {
      packageName: CLI_PACKAGE_NAME,
      current,
      latest: null,
      updateAvailable: false,
      installCommand
    },
    extension: {
      connectedVersion: opts.connectedExtensionVersion ?? null,
      latestReleaseTag: null,
      releasesPageUrl: RELEASES_PAGE_URL
    },
    error: null
  };

  if (opts.skipNetwork || process.env.STITCH_ORCHESTRATOR_NO_UPDATE_CHECK === '1') {
    baseResult.skippedReason = 'Update check disabled.';
    return baseResult;
  }

  const timeoutMs = opts.timeoutMs ?? 2500;
  const registryUrl = opts.registryUrl || DEFAULT_NPM_LATEST_URL;

  try {
    const res = await fetch(registryUrl, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (res.ok) {
      const data = (await res.json().catch(() => null)) as { version?: unknown } | null;
      if (typeof data?.version === 'string' && data.version.trim()) {
        baseResult.checked = true;
        baseResult.cli.latest = data.version.trim();
        baseResult.cli.updateAvailable = compareSemver(current, baseResult.cli.latest) < 0;
      } else {
        baseResult.error = 'npm registry returned an unexpected payload.';
      }
    } else {
      baseResult.error = `npm registry returned HTTP ${res.status}.`;
    }
  } catch (err) {
    baseResult.error = err instanceof Error ? err.message : 'Unable to reach npm registry.';
  }

  // Best-effort GitHub release check (silently skipped when private/offline/rate-limited)
  const releasesApiUrl = opts.releasesApiUrl === undefined ? DEFAULT_GITHUB_RELEASES_API : opts.releasesApiUrl;
  if (releasesApiUrl) {
    try {
      const relRes = await fetch(releasesApiUrl, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'stitch-orchestrator-cli' },
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (relRes.ok) {
        const list = (await relRes.json().catch(() => null)) as Array<{ tag_name?: string }> | null;
        if (Array.isArray(list) && typeof list[0]?.tag_name === 'string') {
          baseResult.extension.latestReleaseTag = list[0].tag_name;
        }
      }
    } catch {
      // Non-fatal; private repos and offline environments simply omit GitHub release info.
    }
  }

  return baseResult;
}

/** The only specs `update --apply` installs. Nothing in a match is special to a shell. */
const INSTALL_SPEC = /^@stitch-orchestrator\/cli@\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

export interface NpmInstallResult {
  status: number | null;
  stderr?: string;
  signal?: string | null;
  /** npm could not be started, or was stopped by Node. */
  error?: { code?: string; message: string };
}

function runNpm(spec: string): NpmInstallResult {
  const io = { encoding: 'utf8', stdio: 'pipe' } as const;
  // npm is `npm.cmd` on Windows, which only a shell can start, so run one fixed command line. It
  // starts in the home folder with cmd.exe's current-folder lookup off, so an `npm.cmd` in the
  // folder where the update runs can never stand in for npm.
  const res =
    process.platform === 'win32'
      ? spawnSync(`npm install -g ${spec}`, {
          ...io,
          shell: true,
          cwd: homedir(),
          windowsHide: true,
          env: { ...process.env, NoDefaultCurrentDirectoryInExePath: '1' }
        })
      : spawnSync('npm', ['install', '-g', spec], io);
  return { status: res.status, stderr: res.stderr, signal: res.signal, error: res.error };
}

function installFailure(res: NpmInstallResult): string {
  const { code, message } = (res.error ?? {}) as { code?: string; message?: string };
  if (res.error) return `npm install failed (${code ?? 'spawn error'}): ${message}`;
  const how = res.status !== null ? `exit ${res.status}` : res.signal ? `killed by ${res.signal}` : 'no exit status';
  return `npm install failed (${how}): ${(res.stderr || '').trim().slice(0, 300)}`;
}

export interface UpdatePlanResult {
  ok: boolean;
  applied: boolean;
  updated: boolean;
  restartedGateway: boolean;
  check: UpdateCheckResult;
  commands: string[];
  message: string;
}

export async function runUpdate(opts: CheckUpdatesOptions & {
  apply?: boolean;
  gatewayWasRunning?: boolean;
  restartGateway?: () => Promise<void>;
  runNpmInstall?: (pkgSpec: string) => NpmInstallResult;
} = {}): Promise<UpdatePlanResult> {
  const check = await checkForUpdates(opts);
  // Install exactly the version that was checked; `latest` only when the check failed.
  const pkgSpec = `${check.cli.packageName}@${check.cli.latest ?? 'latest'}`;
  const commands = [
    `npm install -g ${pkgSpec}`,
    'stitch-orchestrator restart'
  ];

  if (!check.checked) {
    return {
      ok: false,
      applied: false,
      updated: false,
      restartedGateway: false,
      check,
      commands,
      message: `Could not check npm registry for updates (${check.error || check.skippedReason || 'offline'}).`
    };
  }

  if (!check.cli.updateAvailable) {
    return {
      ok: true,
      applied: false,
      updated: false,
      restartedGateway: false,
      check,
      commands: [],
      message: `${check.cli.packageName} is already up to date (v${check.cli.current}).`
    };
  }

  if (!opts.apply) {
    return {
      ok: true,
      applied: false,
      updated: false,
      restartedGateway: false,
      check,
      commands,
      message: `Update available: ${check.cli.current} -> ${check.cli.latest}. Run 'stitch-orchestrator update --apply' to install and restart the local gateway.`
    };
  }

  const failed = (applied: boolean, message: string): UpdatePlanResult => ({
    ok: false,
    applied,
    updated: false,
    restartedGateway: false,
    check,
    commands,
    message
  });

  if (!INSTALL_SPEC.test(pkgSpec)) {
    return failed(false, `Refusing to install ${JSON.stringify(pkgSpec)}: expected @stitch-orchestrator/cli@X.Y.Z.`);
  }

  const installRes = (opts.runNpmInstall ?? runNpm)(pkgSpec);
  if (installRes.error || installRes.status !== 0) {
    return failed(true, installFailure(installRes));
  }

  let restartedGateway = false;
  if (opts.gatewayWasRunning && opts.restartGateway) {
    await opts.restartGateway();
    restartedGateway = true;
  }

  return {
    ok: true,
    applied: true,
    updated: true,
    restartedGateway,
    check,
    commands,
    message: `Updated ${check.cli.packageName} to v${check.cli.latest}${restartedGateway ? ' and restarted the local gateway' : ''}. Reload the Chrome extension if a new extension ZIP is published at ${RELEASES_PAGE_URL}.`
  };
}

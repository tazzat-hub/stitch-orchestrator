import { spawn } from 'node:child_process';
import { homedir } from 'node:os';

// Read-only detection of Google's official Stitch CLI (npm `@google/stitch`, binary `stitch`).
// Only `stitch --version` and `stitch status --json` run. `status` makes no API call and masks
// the key; only the fields below are kept, so no credential reaches the report.

export interface StitchCliDetection {
  /** False only when the shell could not find a `stitch` command. */
  installed: boolean;
  version: string | null;
  authenticated: boolean;
  authMethod: string | null;
  canvasEnabled: boolean | null;
  error: string | null;
}

export interface CommandResult {
  code: number | null;
  stdout: string;
  /** The shell reported that no `stitch` command exists. */
  notFound?: boolean;
  /** The command exceeded its deadline and was killed. */
  timedOut?: boolean;
}

export type CommandRunner = (args: string[], timeoutMs: number) => Promise<CommandResult>;

export const STITCH_CLI_PACKAGE = '@google/stitch';
export const STITCH_CLI_TIMEOUT_MS = 8000;

function killTree(pid: number | undefined): void {
  if (!pid) return;
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => {});
    } else {
      process.kill(-pid, 'SIGKILL');
    }
  } catch {
    // Already exited.
  }
}

export const defaultStitchRunner: CommandRunner = (args, timeoutMs) =>
  new Promise(resolve => {
    // npm installs a `stitch.cmd` shim on Windows, which only a shell can start, so run one fixed
    // command line through the shell. The arguments are literals from this module, never input.
    // Start in the home folder and tell cmd.exe not to search the current folder first, so a
    // `stitch.cmd` in the folder where doctor runs (for example a cloned repo) is never executed.
    const child = spawn(['stitch', ...args].join(' '), {
      shell: true,
      cwd: homedir(),
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, NO_COLOR: '1', NoDefaultCurrentDirectoryInExePath: '1' }
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    child.stdout?.on('data', d => (stdout += String(d)));
    child.stderr?.on('data', d => (stderr += String(d)));
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
    }, timeoutMs);
    const finish = (code: number | null) => {
      clearTimeout(timer);
      // POSIX shells exit 127 for an unknown command; cmd.exe exits 1 with "is not recognized".
      const notFound = !timedOut && (code === 127 || (code !== 0 && /not recognized|command not found/i.test(stderr)));
      resolve({ code, stdout, notFound, timedOut });
    };
    child.on('error', () => finish(null));
    child.on('close', code => finish(code));
  });

export async function detectStitchCli(
  run: CommandRunner = defaultStitchRunner,
  timeoutMs = STITCH_CLI_TIMEOUT_MS
): Promise<StitchCliDetection> {
  const base: StitchCliDetection = {
    installed: true,
    version: null,
    authenticated: false,
    authMethod: null,
    canvasEnabled: null,
    error: null
  };
  const failed = (cmd: string, r: CommandResult): string =>
    r.timedOut ? `'${cmd}' timed out after ${Math.round(timeoutMs / 1000)}s.` : `'${cmd}' exited with code ${r.code ?? 'unknown'}.`;

  let ver: CommandResult;
  try {
    ver = await run(['--version'], timeoutMs);
  } catch (err) {
    return { ...base, installed: false, error: `Could not run 'stitch --version': ${(err as Error).message}` };
  }
  if (ver.notFound) return { ...base, installed: false };
  if (ver.timedOut || ver.code !== 0) return { ...base, error: failed('stitch --version', ver) };
  const version = /\d+\.\d+\.\d+[\w.-]*/.exec(ver.stdout)?.[0] ?? null;

  let status: CommandResult;
  try {
    status = await run(['status', '--json'], timeoutMs);
  } catch (err) {
    return { ...base, version, error: `Could not run 'stitch status --json': ${(err as Error).message}` };
  }
  if (status.timedOut) return { ...base, version, error: failed('stitch status --json', status) };
  try {
    const s = JSON.parse(status.stdout) as {
      authenticated?: unknown;
      authMethod?: unknown;
      experiments?: { canvas?: unknown };
    };
    return {
      ...base,
      version,
      authenticated: s.authenticated === true,
      authMethod: typeof s.authMethod === 'string' ? s.authMethod : null,
      canvasEnabled: typeof s.experiments?.canvas === 'boolean' ? s.experiments.canvas : null
    };
  } catch {
    return {
      ...base,
      version,
      error: status.code === 0 ? "'stitch status --json' did not return JSON." : failed('stitch status --json', status)
    };
  }
}

export function stitchCliNextActions(d: StitchCliDetection): string[] {
  if (!d.installed && !d.error) {
    return [`Install the official Stitch CLI for direct project access: 'npm install -g ${STITCH_CLI_PACKAGE}' (the browser path still works without it).`];
  }
  if (d.error) return [`Stitch CLI check failed: ${d.error} Run 'stitch status --json' in your own terminal to inspect it.`];
  if (!d.authenticated) {
    return [
      "Authenticate the Stitch CLI outside agent chat: run 'stitch login' in your own terminal, or set the STITCH_API_KEY environment variable (avoid passing the key on the command line)."
    ];
  }
  if (d.canvasEnabled === false) {
    return ["Canvas (DESIGN_V2) commands are disabled in the Stitch CLI: run 'stitch enable canvas'."];
  }
  return [];
}

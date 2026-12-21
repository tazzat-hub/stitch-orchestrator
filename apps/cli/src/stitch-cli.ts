import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';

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
/** After the deadline, how long to wait for the killed command to close before giving up on it. */
export const STITCH_CLI_KILL_GRACE_MS = 2000;
/** Output kept per stream; status output is a few hundred bytes. */
const MAX_CAPTURE_BYTES = 64 * 1024;

// Started from the home folder and with cmd.exe's current-folder lookup off, so a file in the folder
// where doctor runs (for example a cloned repo) can never stand in for a command we start.
// Built per call so the current environment (PATH included) applies.
function safeSpawnOptions() {
  return {
    cwd: homedir(),
    windowsHide: true,
    env: { ...process.env, NO_COLOR: '1', NoDefaultCurrentDirectoryInExePath: '1' }
  };
}

/** The system taskkill.exe by absolute path, never a name the caller's folder could shadow. */
export function windowsTaskkillPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.SystemRoot || env.windir || 'C:\\Windows', 'System32', 'taskkill.exe');
}

function killTree(pid: number | undefined): void {
  if (!pid) return;
  try {
    if (process.platform === 'win32') {
      spawn(windowsTaskkillPath(), ['/pid', String(pid), '/T', '/F'], { ...safeSpawnOptions(), stdio: 'ignore' }).on('error', () => {});
    } else {
      process.kill(-pid, 'SIGKILL');
    }
  } catch {
    // Already exited.
  }
}

/**
 * True only for the shell's own "command not found" for `stitch`, never for an error printed by a
 * `stitch` shim that exists but fails inside (its lines start with the shim's own path, for example
 * `/usr/local/bin/stitch: line 2: node: not found`, or name another command, `'node' is not recognized`).
 */
export function isShellNotFound(stderr: string, code: number | null, platform: NodeJS.Platform = process.platform): boolean {
  if (platform === 'win32') return code !== 0 && /^'stitch' is not recognized\b/m.test(stderr);
  if (code !== 127) return false;
  // dash/busybox: "sh: 1: stitch: not found"; bash: "/bin/sh: line 1: stitch: command not found";
  // zsh: "zsh: command not found: stitch". The prefix is the shell itself, never a path ending in /stitch.
  return (
    /^(?:\S*\/)?(?:sh|bash|dash|ash|ksh|zsh)(?:: (?:line )?\d+)?: stitch: (?:command )?not found\s*$/m.test(stderr) ||
    /^(?:\S*\/)?zsh(?:: \d+)?: command not found: stitch\s*$/m.test(stderr)
  );
}

export const defaultStitchRunner: CommandRunner = (args, timeoutMs) =>
  new Promise(resolve => {
    // npm installs a `stitch.cmd` shim on Windows, which only a shell can start, so run one fixed
    // command line through the shell. The arguments are literals from this module, never input.
    const child = spawn(['stitch', ...args].join(' '), {
      ...safeSpawnOptions(),
      shell: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    const capture = (buf: string, d: unknown) => (buf.length < MAX_CAPTURE_BYTES ? (buf + String(d)).slice(0, MAX_CAPTURE_BYTES) : buf);
    child.stdout?.on('data', d => (stdout = capture(stdout, d)));
    child.stderr?.on('data', d => (stderr = capture(stderr, d)));
    let grace: NodeJS.Timeout | undefined;
    const finish = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(grace);
      const notFound = !timedOut && isShellNotFound(stderr, code);
      resolve({ code, stdout, notFound, timedOut });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
      // The deadline holds even if the kill fails and the command never closes.
      grace = setTimeout(() => {
        // The kill did not take effect: stop reading and let go of the child so a hung command
        // cannot keep this process alive after we report the timeout.
        child.stdout?.destroy();
        child.stderr?.destroy();
        child.unref();
        finish(null);
      }, STITCH_CLI_KILL_GRACE_MS);
      grace.unref?.();
    }, timeoutMs);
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
    } | null;
    if (!s || typeof s.authenticated !== 'boolean') {
      // For example a `{ success: false, error }` envelope: authentication is unknown, not false.
      return {
        ...base,
        version,
        error: status.code === 0 ? "'stitch status --json' returned an unexpected shape." : failed('stitch status --json', status)
      };
    }
    return {
      ...base,
      version,
      authenticated: s.authenticated,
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

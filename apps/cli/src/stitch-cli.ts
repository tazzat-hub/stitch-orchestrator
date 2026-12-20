import { exec } from 'node:child_process';

// Read-only detection of Google's official Stitch CLI (npm `@google/stitch`, binary `stitch`).
// Only `stitch --version` and `stitch status --json` run. `status` makes no API call and masks
// the key; only the fields below are kept, so no credential reaches the report.

export interface StitchCliDetection {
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
  notFound?: boolean;
}

export type CommandRunner = (args: string[], timeoutMs: number) => Promise<CommandResult>;

export const STITCH_CLI_PACKAGE = '@google/stitch';

export const defaultStitchRunner: CommandRunner = (args, timeoutMs) =>
  new Promise(resolve => {
    // npm installs a `stitch.cmd` shim on Windows, which only a shell can start, so run one
    // command line through the shell. The arguments are fixed literals from this module, never input.
    exec(['stitch', ...args].join(' '), { timeout: timeoutMs, windowsHide: true, env: { ...process.env, NO_COLOR: '1' } }, (err, stdout, stderr) => {
      const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
      // POSIX shells exit 127 for an unknown command; cmd.exe exits 1 with "is not recognized".
      const notFound = code === 127 || (code !== 0 && /not recognized|not found/i.test(String(stderr)));
      resolve({ code, stdout: String(stdout ?? ''), notFound });
    });
  });

export async function detectStitchCli(run: CommandRunner = defaultStitchRunner, timeoutMs = 8000): Promise<StitchCliDetection> {
  const none: StitchCliDetection = {
    installed: false,
    version: null,
    authenticated: false,
    authMethod: null,
    canvasEnabled: null,
    error: null
  };

  let ver: CommandResult;
  try {
    ver = await run(['--version'], timeoutMs);
  } catch (err) {
    return { ...none, error: `Could not run 'stitch --version': ${(err as Error).message}` };
  }
  if (ver.notFound || ver.code !== 0) return none;
  const version = /\d+\.\d+\.\d+[\w.-]*/.exec(ver.stdout)?.[0] ?? null;

  let status: CommandResult;
  try {
    status = await run(['status', '--json'], timeoutMs);
  } catch (err) {
    return { ...none, installed: true, version, error: `Could not run 'stitch status --json': ${(err as Error).message}` };
  }
  try {
    const s = JSON.parse(status.stdout) as {
      authenticated?: unknown;
      authMethod?: unknown;
      experiments?: { canvas?: unknown };
    };
    return {
      installed: true,
      version,
      authenticated: s.authenticated === true,
      authMethod: typeof s.authMethod === 'string' ? s.authMethod : null,
      canvasEnabled: typeof s.experiments?.canvas === 'boolean' ? s.experiments.canvas : null,
      error: null
    };
  } catch {
    return { ...none, installed: true, version, error: "'stitch status --json' did not return JSON." };
  }
}

export function stitchCliNextActions(d: StitchCliDetection): string[] {
  if (!d.installed) {
    return [`Install the official Stitch CLI for direct project access: 'npm install -g ${STITCH_CLI_PACKAGE}' (the browser path still works without it).`];
  }
  if (d.error) return [`Stitch CLI check failed: ${d.error}`];
  if (!d.authenticated) {
    return ["Authenticate the Stitch CLI outside agent chat: run 'stitch login' (browser) or 'stitch login --api-key <key>' in your own terminal."];
  }
  return [];
}

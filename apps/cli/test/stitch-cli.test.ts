import { existsSync, mkdtempSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  defaultStitchRunner,
  detectStitchCli,
  runDoctor,
  stitchCliNextActions,
  isShellNotFound,
  STITCH_CLI_KILL_GRACE_MS,
  windowsTaskkillPath,
  type CommandResult,
  type CommandRunner
} from '../src/index.js';

type Reply = CommandResult | Error;

function runner(map: Record<string, Reply>): CommandRunner & { calls: string[][] } {
  const calls: string[][] = [];
  const fn = (async (args: string[]) => {
    calls.push(args);
    const r = map[args.join(' ')];
    if (!r) throw new Error(`unexpected args ${args.join(' ')}`);
    if (r instanceof Error) throw r;
    return r;
  }) as CommandRunner & { calls: string[][] };
  fn.calls = calls;
  return fn;
}

const VERSION_OK: Reply = { code: 0, stdout: '0.14.2\n' };
const STATUS_OK = JSON.stringify({
  authenticated: true,
  authMethod: 'api_key',
  verified: false,
  experiments: { loop: false, canvas: true },
  canvas: { present: true },
  apiKey: 'MASKED-KEY****'
});

describe('detectStitchCli', () => {
  it('reports an installed, authenticated CLI and keeps no credential field', async () => {
    const run = runner({ '--version': VERSION_OK, 'status --json': { code: 0, stdout: STATUS_OK } });
    const d = await detectStitchCli(run);
    expect(d).toEqual({ installed: true, version: '0.14.2', authenticated: true, authMethod: 'api_key', canvasEnabled: true, error: null });
    expect(JSON.stringify(d)).not.toContain('MASKED-KEY');
    expect(run.calls).toEqual([['--version'], ['status', '--json']]);
    expect(stitchCliNextActions(d)).toEqual([]);
  });

  it('reports a missing CLI only when the shell could not find it', async () => {
    const run = runner({ '--version': { code: 1, stdout: '', notFound: true } });
    const d = await detectStitchCli(run);
    expect(d).toMatchObject({ installed: false, error: null });
    expect(run.calls).toHaveLength(1);
    expect(stitchCliNextActions(d)[0]).toContain('npm install -g @google/stitch');
  });

  it('reports a timed-out --version as an error, never as not installed', async () => {
    const d = await detectStitchCli(runner({ '--version': { code: null, stdout: '', timedOut: true } }), 1500);
    expect(d).toMatchObject({ installed: true, error: "'stitch --version' timed out after 2s." });
    const actions = stitchCliNextActions(d);
    expect(actions[0]).toMatch(/check failed/);
    expect(actions.join(' ')).not.toContain('npm install');
  });

  it('reports a non-zero --version without notFound as an installed CLI with an error', async () => {
    const d = await detectStitchCli(runner({ '--version': { code: 3, stdout: '' } }));
    expect(d).toMatchObject({ installed: true, error: "'stitch --version' exited with code 3." });
  });

  it('flags an unauthenticated CLI with a login action that keeps keys off the command line', async () => {
    const run = runner({
      '--version': { code: 0, stdout: 'stitch 0.14.2' },
      'status --json': { code: 0, stdout: JSON.stringify({ authenticated: false, experiments: { canvas: true } }) }
    });
    const d = await detectStitchCli(run);
    expect(d).toMatchObject({ installed: true, version: '0.14.2', authenticated: false, authMethod: null, error: null });
    const action = stitchCliNextActions(d)[0]!;
    expect(action).toMatch(/stitch login/);
    expect(action).not.toContain('--api-key');
  });

  it('asks to enable canvas when Canvas commands are off', async () => {
    const status = JSON.stringify({ authenticated: true, authMethod: 'oauth', experiments: { canvas: false } });
    const d = await detectStitchCli(runner({ '--version': VERSION_OK, 'status --json': { code: 0, stdout: status } }));
    expect(d.canvasEnabled).toBe(false);
    expect(stitchCliNextActions(d)[0]).toContain('stitch enable canvas');
  });

  it('accepts valid JSON from status even with a non-zero exit', async () => {
    const d = await detectStitchCli(runner({ '--version': VERSION_OK, 'status --json': { code: 1, stdout: STATUS_OK } }));
    expect(d).toMatchObject({ authenticated: true, error: null });
  });

  it('reports unparseable status output as an error, not as authenticated', async () => {
    const ok = await detectStitchCli(runner({ '--version': VERSION_OK, 'status --json': { code: 0, stdout: 'Configured' } }));
    expect(ok).toMatchObject({ authenticated: false, error: "'stitch status --json' did not return JSON." });
    const bad = await detectStitchCli(runner({ '--version': VERSION_OK, 'status --json': { code: 2, stdout: '' } }));
    expect(bad.error).toBe("'stitch status --json' exited with code 2.");
  });

  it('treats a status error envelope as unknown authentication, not as unauthenticated', async () => {
    const envelope = JSON.stringify({ success: false, error: { code: 'UNAVAILABLE' } });
    const failed = await detectStitchCli(runner({ '--version': VERSION_OK, 'status --json': { code: 1, stdout: envelope } }));
    expect(failed).toMatchObject({ authenticated: false, error: "'stitch status --json' exited with code 1." });
    const odd = await detectStitchCli(runner({ '--version': VERSION_OK, 'status --json': { code: 0, stdout: envelope } }));
    expect(odd.error).toBe("'stitch status --json' returned an unexpected shape.");
    expect(stitchCliNextActions(odd)[0]).toMatch(/check failed/);
  });

  it('reports a timed-out status as an error', async () => {
    const d = await detectStitchCli(runner({ '--version': VERSION_OK, 'status --json': { code: null, stdout: '', timedOut: true } }), 8000);
    expect(d).toMatchObject({ installed: true, version: '0.14.2', authenticated: false, error: "'stitch status --json' timed out after 8s." });
  });

  it('turns runner failures into structured errors', async () => {
    const v = await detectStitchCli(runner({ '--version': new Error('spawn EPERM') }));
    expect(v).toMatchObject({ installed: false, error: "Could not run 'stitch --version': spawn EPERM" });
    const s = await detectStitchCli(runner({ '--version': VERSION_OK, 'status --json': new Error('spawn EPERM') }));
    expect(s).toMatchObject({ installed: true, version: '0.14.2', error: "Could not run 'stitch status --json': spawn EPERM" });
  });
});

describe('isShellNotFound', () => {
  it.each([
    ["'stitch' is not recognized as an internal or external command,", 1, 'win32', true],
    ["'node' is not recognized as an internal or external command,", 1, 'win32', false],
    ['sh: 1: stitch: not found', 127, 'linux', true],
    ['/bin/sh: 1: stitch: not found', 127, 'linux', true],
    ['/bin/sh: line 1: stitch: command not found', 127, 'linux', true],
    ['sh: stitch: not found', 127, 'linux', true],
    ['zsh: command not found: stitch', 127, 'darwin', true],
    ['/usr/local/bin/stitch: line 2: so_missing: command not found', 127, 'linux', false],
    ['/usr/local/bin/stitch: 2: so_missing: not found', 127, 'linux', false],
    ["/usr/bin/env: 'node': No such file or directory", 127, 'linux', false],
    ['sh: 1: stitch: not found', 1, 'linux', false]
  ] as const)('%s (exit %s on %s) -> %s', (stderr, code, platform, expected) => {
    expect(isShellNotFound(stderr, code, platform)).toBe(expected);
  });
});

describe('windowsTaskkillPath', () => {
  it('resolves the system taskkill.exe by absolute path', () => {
    expect(windowsTaskkillPath({ SystemRoot: 'D:\\Win' })).toMatch(/^D:[\\/]Win[\\/]System32[\\/]taskkill\.exe$/);
    expect(windowsTaskkillPath({})).toMatch(/[\\/]System32[\\/]taskkill\.exe$/);
  });
});

describe('defaultStitchRunner with a fake stitch on PATH', () => {
  const win = process.platform === 'win32';
  let dir: string | null = null;
  let savedPath: string | undefined;
  const pathKey = Object.keys(process.env).find(k => k.toLowerCase() === 'path') ?? 'PATH';

  function fakeStitch(body: { win: string; sh: string }): void {
    dir = mkdtempSync(join(tmpdir(), 'so-fake-stitch-'));
    if (win) {
      writeFileSync(join(dir, 'stitch.cmd'), `@echo off\r\n${body.win}\r\n`);
    } else {
      const file = join(dir, 'stitch');
      writeFileSync(file, `#!/bin/sh\n${body.sh}\n`);
      chmodSync(file, 0o755);
    }
    savedPath = process.env[pathKey];
    process.env[pathKey] = `${dir}${delimiter}${savedPath ?? ''}`;
  }

  afterEach(() => {
    if (savedPath !== undefined) process.env[pathKey] = savedPath;
    savedPath = undefined;
    if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    dir = null;
  });

  it('runs the CLI and reads its output', async () => {
    fakeStitch({
      win: 'if "%1"=="--version" (echo 9.9.9) else (echo {"authenticated":true,"authMethod":"api_key","experiments":{"canvas":true}})',
      sh: 'if [ "$1" = "--version" ]; then echo 9.9.9; else echo \'{"authenticated":true,"authMethod":"api_key","experiments":{"canvas":true}}\'; fi'
    });
    const d = await detectStitchCli(defaultStitchRunner, 8000);
    expect(d).toEqual({ installed: true, version: '9.9.9', authenticated: true, authMethod: 'api_key', canvasEnabled: true, error: null });
  });

  it('kills a hung CLI at the deadline and reports a timeout', async () => {
    fakeStitch({ win: 'ping -n 30 127.0.0.1 >nul', sh: 'sleep 30' });
    const started = Date.now();
    const r = await defaultStitchRunner(['--version'], 1500);
    expect(r.timedOut).toBe(true);
    expect(r.notFound).toBe(false);
    expect(Date.now() - started).toBeLessThan(10000);
  }, 20000);

  it('reports a shim that fails inside as installed with an error, not as missing', async () => {
    fakeStitch({ win: 'so-missing-runtime-xyz --version', sh: 'so_missing_runtime_xyz --version' });
    const r = await defaultStitchRunner(['--version'], 8000);
    expect(r.notFound).toBe(false);
    const d = await detectStitchCli(defaultStitchRunner, 8000);
    expect(d.installed).toBe(true);
    expect(d.error).toMatch(/exited with code/);
  });

  it.runIf(win)('keeps the deadline when the kill fails', async () => {
    // The stand-in outlives the deadline plus the grace by about 2 s and marks when it ends, so the
    // runner can only settle in time through the grace timer, not through the child closing.
    fakeStitch({ win: 'ping -n 6 127.0.0.1 >nul\r\necho done>"%~dp0done.txt"', sh: 'sleep 5; echo done > "$(dirname "$0")/done.txt"' });
    const marker = join(dir!, 'done.txt');
    const deadline = 800;
    const saved = process.env.SystemRoot;
    process.env.SystemRoot = join(dir!, 'no-such-windows');
    try {
      const started = Date.now();
      const r = await defaultStitchRunner(['--version'], deadline);
      const elapsed = Date.now() - started;
      expect(r.timedOut).toBe(true);
      expect(r.code).toBeNull();
      expect(elapsed).toBeGreaterThanOrEqual(deadline + STITCH_CLI_KILL_GRACE_MS - 200);
      expect(elapsed).toBeLessThan(deadline + STITCH_CLI_KILL_GRACE_MS + 1000);
      expect(existsSync(marker)).toBe(false);
    } finally {
      process.env.SystemRoot = saved;
    }
    // The unkilled stand-in keeps running; wait for it so the folder can be removed.
    const until = Date.now() + 8000;
    while (!existsSync(marker) && Date.now() < until) await new Promise(res => setTimeout(res, 200));
    expect(existsSync(marker)).toBe(true);
  }, 20000);

  it('reports notFound for a missing command', async () => {
    dir = mkdtempSync(join(tmpdir(), 'so-no-stitch-'));
    savedPath = process.env[pathKey];
    // An empty PATH apart from the system shell location keeps the real CLI out of reach.
    process.env[pathKey] = win ? `${dir};${process.env.SystemRoot ?? 'C:\\Windows'}\\System32` : `${dir}:/bin:/usr/bin`;
    const r = await defaultStitchRunner(['--version'], 8000);
    expect(r.notFound).toBe(true);
  });
});

describe('runDoctor stitch CLI field', () => {
  let dir: string | null = null;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = null;
  });

  it('skips the check unless requested, and never lets it change ok', async () => {
    dir = mkdtempSync(join(tmpdir(), 'so-stitch-cli-'));
    const base = { dataDir: dir, homeDir: dir, gatewayUrl: 'http://127.0.0.1:9', checkUpdates: false };

    const skipped = await runDoctor(base);
    expect(skipped.stitchCli).toBeNull();
    expect(skipped.nextActions.some(a => a.includes('Stitch CLI'))).toBe(false);

    const missing = await runDoctor({ ...base, stitchCli: runner({ '--version': { code: 1, stdout: '', notFound: true } }) });
    expect(missing.stitchCli?.installed).toBe(false);
    expect(missing.nextActions.some(a => a.includes('@google/stitch'))).toBe(true);

    const healthy = await runDoctor({ ...base, stitchCli: runner({ '--version': VERSION_OK, 'status --json': { code: 0, stdout: STATUS_OK } }) });
    expect(healthy.stitchCli?.authenticated).toBe(true);

    // The gateway is offline in all three runs, so ok is false regardless of the CLI result.
    expect([skipped.ok, missing.ok, healthy.ok]).toEqual([false, false, false]);
  });
});

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { detectStitchCli, runDoctor, stitchCliNextActions, type CommandRunner } from '../src/index.js';

function runner(map: Record<string, { code: number; stdout: string; notFound?: boolean } | Error>): CommandRunner & { calls: string[][] } {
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
    const run = runner({ '--version': { code: 0, stdout: '0.14.2\n' }, 'status --json': { code: 0, stdout: STATUS_OK } });
    const d = await detectStitchCli(run);
    expect(d).toEqual({ installed: true, version: '0.14.2', authenticated: true, authMethod: 'api_key', canvasEnabled: true, error: null });
    expect(JSON.stringify(d)).not.toContain('MASKED-KEY');
    expect(run.calls).toEqual([['--version'], ['status', '--json']]);
    expect(stitchCliNextActions(d)).toEqual([]);
  });

  it('reports a missing CLI without running status', async () => {
    const run = runner({ '--version': { code: 1, stdout: '', notFound: true } });
    const d = await detectStitchCli(run);
    expect(d.installed).toBe(false);
    expect(run.calls).toHaveLength(1);
    expect(stitchCliNextActions(d)[0]).toContain('npm install -g @google/stitch');
  });

  it('flags an unauthenticated CLI with a login action that keeps keys out of chat', async () => {
    const run = runner({
      '--version': { code: 0, stdout: 'stitch 0.14.2' },
      'status --json': { code: 0, stdout: JSON.stringify({ authenticated: false, experiments: { canvas: true } }) }
    });
    const d = await detectStitchCli(run);
    expect(d).toMatchObject({ installed: true, version: '0.14.2', authenticated: false, authMethod: null });
    expect(stitchCliNextActions(d)[0]).toMatch(/stitch login/);
  });

  it('reports unparseable status output as an error, not as authenticated', async () => {
    const run = runner({ '--version': { code: 0, stdout: '0.14.2' }, 'status --json': { code: 0, stdout: 'Configured' } });
    const d = await detectStitchCli(run);
    expect(d.authenticated).toBe(false);
    expect(d.error).toMatch(/did not return JSON/);
  });

  it('turns a runner failure into a structured error', async () => {
    const d = await detectStitchCli(runner({ '--version': new Error('spawn timeout') }));
    expect(d.installed).toBe(false);
    expect(d.error).toMatch(/spawn timeout/);
  });
});

describe('runDoctor stitch CLI field', () => {
  let dir: string | null = null;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = null;
  });

  it('includes the detection, adds an action, and never changes ok', async () => {
    dir = mkdtempSync(join(tmpdir(), 'so-stitch-cli-'));
    const base = { dataDir: dir, homeDir: dir, gatewayUrl: 'http://127.0.0.1:9', checkUpdates: false };
    const missing = await runDoctor({ ...base, stitchCliRunner: runner({ '--version': { code: 1, stdout: '', notFound: true } }) });
    expect(missing.stitchCli?.installed).toBe(false);
    expect(missing.nextActions.some(a => a.includes('@google/stitch'))).toBe(true);

    const skipped = await runDoctor({ ...base, stitchCliRunner: false });
    expect(skipped.stitchCli).toBeNull();
    expect(skipped.ok).toBe(missing.ok);
  });
});

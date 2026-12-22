import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runUpdate } from '../src/index.js';

const windows = process.platform === 'win32';
const cleanups: Array<() => unknown> = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  while (cleanups.length) await cleanups.pop()!();
});

/** A local registry that advertises `version` as the newest CLI. */
async function registry(version: string): Promise<string> {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ version }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
  cleanups.push(() => new Promise<void>(resolve => server.close(() => resolve())));
  const addr = server.address();
  return `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}/latest`;
}

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'stitch-npm-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function apply(version: string, extra: Parameters<typeof runUpdate>[0] = {}) {
  return runUpdate({ currentCliVersion: '0.0.1', registryUrl: await registry(version), releasesApiUrl: null, apply: true, ...extra });
}

describe('update --apply', () => {
  it('starts npm with the exact version, without a DEP0190 warning', async () => {
    // A fake npm is the only npm on PATH, so a real install can never happen here.
    const bin = tempDir();
    const out = join(bin, 'out.txt');
    if (windows) {
      writeFileSync(join(bin, 'npm.cmd'), `@echo off\r\n>"${out}" echo %*\r\n>>"${out}" echo %CD%\r\n>>"${out}" echo %NoDefaultCurrentDirectoryInExePath%\r\n`);
    } else {
      writeFileSync(join(bin, 'npm'), `#!/bin/sh\n{ echo "$*"; pwd -P; } > '${out}'\n`);
      chmodSync(join(bin, 'npm'), 0o755);
    }
    vi.stubEnv('PATH', windows ? bin : `${bin}${delimiter}/bin`);
    const warnings: string[] = [];
    const onWarning = (w: Error & { code?: string }) => warnings.push(w.code ?? w.message);
    process.on('warning', onWarning);
    cleanups.push(() => process.off('warning', onWarning));

    const res = await apply('9.8.7-rc.1');
    await new Promise(resolve => setImmediate(resolve));

    expect(res.message).toContain('Updated');
    const [args, cwd, noCwdLookup] = readFileSync(out, 'utf8').split(/\r?\n/);
    expect(args).toBe('install -g @stitch-orchestrator/cli@9.8.7-rc.1');
    if (windows) {
      expect(cwd.toLowerCase()).toBe(homedir().toLowerCase());
      expect(noCwdLookup).toBe('1');
    } else {
      // Unchanged outside Windows: npm runs in the caller's folder.
      expect(cwd).toBe(process.cwd());
    }
    expect(warnings).not.toContain('DEP0190');
  });

  it('reports why npm could not be started', async () => {
    const missing = join(tempDir(), 'missing');
    // The shell on Windows, npm itself elsewhere.
    vi.stubEnv(windows ? 'ComSpec' : 'PATH', missing);
    let restarted = false;
    const res = await apply('9.8.7', { gatewayWasRunning: true, restartGateway: async () => { restarted = true; } });
    expect(res).toMatchObject({ ok: false, updated: false });
    expect(res.message).toMatch(/^npm install failed \(ENOENT\): spawnSync .*ENOENT/);
    expect(restarted).toBe(false);
  });

  it('never reports an unknown exit', async () => {
    const killed = await apply('9.8.7', { runNpmInstall: () => ({ status: null, signal: 'SIGKILL' }) });
    expect(killed.message).toContain('npm install failed (killed by SIGKILL)');
    const silent = await apply('9.8.7', { runNpmInstall: () => ({ status: null }) });
    expect(silent.message).toContain('npm install failed (no exit status)');
  });

  it.each(['9.8.7 & calc', '9.8.7\nwhoami', '9.8.7+build', 'v9.8.7', 'next', '9.8'])(
    'refuses the version %j before anything starts',
    async version => {
      let started = false;
      const res = await apply(version, { runNpmInstall: () => { started = true; return { status: 0 }; } });
      expect(res).toMatchObject({ ok: false, applied: false, updated: false });
      expect(res.message).toMatch(/^Refusing to install /);
      expect(started).toBe(false);
    }
  );
});

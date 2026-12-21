#!/usr/bin/env node
// Publishes the npm tarballs attached to a GitHub release, in dependency order.
//
//   node scripts/npm-publish-release.mjs --dir <assets> --tag v1.2.3 --dist-tag latest [--dry-run]
//
// <assets> must hold SHA256SUMS.txt and the three stitch-orchestrator-*-<version>.tgz files
// from the release. Every tarball is checked against SHA256SUMS.txt and its own package.json
// before anything is published. A version that is already on the registry is skipped when its
// shasum matches the local tarball, so a failed run can be re-run safely. Each package is
// published under the temporary `alpha` dist-tag, the script waits until the registry serves
// it, installs the CLI by exact version into a scratch prefix, and only then moves the final
// dist-tag (`latest`, or `next` for a prerelease) and removes `alpha`.
//
// Authentication comes from the environment: npm trusted publishing (OIDC) in CI. The script
// never reads or prints a token.

import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PACKAGES = [
  { name: '@stitch-orchestrator/protocol', file: 'protocol' },
  { name: '@stitch-orchestrator/gateway', file: 'gateway' },
  { name: '@stitch-orchestrator/cli', file: 'cli' }
];
const STAGING_TAG = 'alpha';
const FINAL_TAGS = new Set(['latest', 'next']);
const WAIT_TIMEOUT_MS = Number(process.env.NPM_PUBLISH_WAIT_MS || 10 * 60 * 1000);
const WAIT_INTERVAL_MS = 10 * 1000;

function parseArgs(argv) {
  const out = { dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') out.dryRun = true;
    else if (a === '--dir') out.dir = argv[++i];
    else if (a === '--tag') out.tag = argv[++i];
    else if (a === '--dist-tag') out.distTag = argv[++i];
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!out.dir || !out.tag || !out.distTag) {
    throw new Error('Usage: npm-publish-release.mjs --dir <assets> --tag vX.Y.Z --dist-tag latest|next [--dry-run]');
  }
  return out;
}

function log(msg) {
  process.stdout.write(`${msg}\n`);
}

// All npm arguments are validated package names, versions and paths, so joining them is safe.
function npm(args, { allowFail = false } = {}) {
  const isWin = process.platform === 'win32';
  const res = isWin
    ? spawnSync(['npm', ...args.map((a) => (/\s/.test(a) ? `"${a}"` : a))].join(' '), { shell: true, encoding: 'utf8' })
    : spawnSync('npm', args, { encoding: 'utf8' });
  if (res.status !== 0 && !allowFail) {
    throw new Error(`npm ${args.join(' ')} failed (exit ${res.status}):\n${res.stderr || res.stdout}`);
  }
  return { ok: res.status === 0, stdout: (res.stdout || '').trim(), stderr: (res.stderr || '').trim() };
}

function fileHash(path, algo) {
  return createHash(algo).update(readFileSync(path)).digest('hex');
}

// Reads package/package.json from an npm tarball (gzip + ustar) without an external tar binary.
function readTarballManifest(path) {
  const buf = gunzipSync(readFileSync(path));
  for (let off = 0; off + 512 <= buf.length; ) {
    const header = buf.subarray(off, off + 512);
    if (header.every((b) => b === 0)) break;
    const field = (start, len) => header.subarray(start, start + len).toString('utf8').replace(/\0.*$/s, '');
    const name = [field(345, 155), field(0, 100)].filter(Boolean).join('/');
    const size = parseInt(field(124, 12).trim() || '0', 8);
    const body = off + 512;
    if (name === 'package/package.json') return JSON.parse(buf.subarray(body, body + size).toString('utf8'));
    off = body + Math.ceil(size / 512) * 512;
  }
  throw new Error(`${path} has no package/package.json`);
}

function registryVersion(name, version) {
  const res = npm(['view', `${name}@${version}`, 'version', 'dist.shasum', '--json', '--prefer-online'], { allowFail: true });
  if (!res.ok || !res.stdout) return null;
  const data = JSON.parse(res.stdout);
  if (Array.isArray(data) || data.version !== version) return null;
  return data;
}

function distTags(name) {
  const res = npm(['view', name, 'dist-tags', '--json', '--prefer-online']);
  return JSON.parse(res.stdout);
}

async function waitUntil(what, check) {
  const deadline = Date.now() + WAIT_TIMEOUT_MS;
  for (;;) {
    if (check()) return;
    if (Date.now() > deadline) throw new Error(`Timed out after ${WAIT_TIMEOUT_MS / 1000}s waiting for ${what} on the registry`);
    log(`  waiting for ${what} on the registry...`);
    await new Promise((r) => setTimeout(r, WAIT_INTERVAL_MS));
  }
}

function waitForVersion(name, version) {
  return waitUntil(`${name}@${version}`, () => Boolean(registryVersion(name, version)));
}

function verifyAssets(dir, version) {
  const sumsPath = join(dir, 'SHA256SUMS.txt');
  if (!existsSync(sumsPath)) throw new Error(`Missing ${sumsPath}`);
  const sums = new Map();
  for (const line of readFileSync(sumsPath, 'utf8').split(/\r?\n/)) {
    const m = /^([0-9a-f]{64}) [ *](.+)$/.exec(line.trim());
    if (m) sums.set(m[2], m[1]);
  }
  return PACKAGES.map((pkg) => {
    const fileName = `stitch-orchestrator-${pkg.file}-${version}.tgz`;
    const path = join(dir, fileName);
    if (!existsSync(path)) throw new Error(`Missing release asset ${fileName}`);
    const expected = sums.get(fileName);
    if (!expected) throw new Error(`${fileName} is not listed in SHA256SUMS.txt`);
    if (fileHash(path, 'sha256') !== expected) throw new Error(`${fileName} does not match SHA256SUMS.txt`);
    const manifest = readTarballManifest(path);
    if (manifest.name !== pkg.name) throw new Error(`${fileName} contains ${manifest.name}, expected ${pkg.name}`);
    if (manifest.version !== version) throw new Error(`${fileName} contains version ${manifest.version}, expected ${version}`);
    for (const dep of PACKAGES) {
      const range = manifest.dependencies?.[dep.name];
      if (range !== undefined && range !== version) {
        throw new Error(`${pkg.name} depends on ${dep.name}@${range}, expected exactly ${version}`);
      }
    }
    log(`verified ${fileName} (sha256 ok, ${manifest.name}@${manifest.version})`);
    return { ...pkg, path, fileName, shasum: fileHash(path, 'sha1') };
  });
}

function smokeInstall(version) {
  const prefix = mkdtempSync(join(tmpdir(), 'so-npm-smoke-'));
  try {
    npm(['install', '-g', '--prefix', prefix, '--prefer-online', '--no-fund', '--no-audit', `@stitch-orchestrator/cli@${version}`]);
    const root = npm(['root', '-g', '--prefix', prefix]).stdout;
    const cliDir = join(root, '@stitch-orchestrator', 'cli');
    const seen = [JSON.parse(readFileSync(join(cliDir, 'package.json'), 'utf8')).version];
    for (const dep of ['gateway', 'protocol']) {
      const nested = join(cliDir, 'node_modules', '@stitch-orchestrator', dep, 'package.json');
      const hoisted = join(root, '@stitch-orchestrator', dep, 'package.json');
      const path = existsSync(nested) ? nested : hoisted;
      seen.push(JSON.parse(readFileSync(path, 'utf8')).version);
    }
    if (seen.some((v) => v !== version)) throw new Error(`Smoke install resolved versions ${seen.join(', ')}, expected ${version}`);
    const help = spawnSync(process.execPath, [join(cliDir, 'dist', 'bin.js'), 'help'], { encoding: 'utf8' });
    if (help.status !== 0) throw new Error(`stitch-orchestrator help exited ${help.status}: ${help.stderr}`);
    log(`smoke install ok: cli, gateway and protocol all ${version}; 'stitch-orchestrator help' exits 0`);
  } finally {
    rmSync(prefix, { recursive: true, force: true });
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const m = /^v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(opts.tag);
  if (!m) throw new Error(`Tag ${opts.tag} is not a vX.Y.Z release tag`);
  const version = m[1];
  if (!FINAL_TAGS.has(opts.distTag)) throw new Error(`--dist-tag must be one of ${[...FINAL_TAGS].join(', ')}`);
  if (version.includes('-') && opts.distTag === 'latest') throw new Error(`Refusing to tag prerelease ${version} as latest`);
  const run = opts.dryRun ? '(dry run) ' : '';

  const assets = verifyAssets(opts.dir, version);

  for (const pkg of assets) {
    const existing = registryVersion(pkg.name, version);
    if (existing) {
      if (existing['dist.shasum'] !== pkg.shasum) {
        throw new Error(`${pkg.name}@${version} is already on the registry with a different tarball (shasum ${existing['dist.shasum']}, local ${pkg.shasum})`);
      }
      log(`${pkg.name}@${version} already published with the same tarball; skipping publish`);
      continue;
    }
    log(`${run}publishing ${pkg.name}@${version} with dist-tag ${STAGING_TAG}`);
    if (!opts.dryRun) {
      npm(['publish', pkg.path, '--access', 'public', '--tag', STAGING_TAG]);
      await waitForVersion(pkg.name, version);
    }
  }

  if (opts.dryRun && assets.some((pkg) => !registryVersion(pkg.name, version))) {
    log('(dry run) skipping smoke install and dist-tags: not every package is on the registry yet');
    return;
  }

  smokeInstall(version);

  for (const pkg of assets) {
    const tags = distTags(pkg.name);
    if (tags[opts.distTag] === version) {
      log(`${pkg.name}: ${opts.distTag} already ${version}`);
    } else {
      log(`${run}${pkg.name}: ${opts.distTag} ${tags[opts.distTag] ?? '(none)'} -> ${version}`);
      if (!opts.dryRun) npm(['dist-tag', 'add', `${pkg.name}@${version}`, opts.distTag]);
    }
    if (tags[STAGING_TAG] === version) {
      log(`${run}${pkg.name}: removing ${STAGING_TAG}`);
      if (!opts.dryRun) npm(['dist-tag', 'rm', pkg.name, STAGING_TAG]);
    }
  }

  if (!opts.dryRun) {
    for (const pkg of assets) {
      await waitUntil(`${pkg.name} ${opts.distTag} -> ${version}`, () => distTags(pkg.name)[opts.distTag] === version);
    }
  }
  log(`${run}done: ${assets.map((p) => p.name).join(', ')} ${version} on ${opts.distTag}`);
}

main().catch((err) => {
  process.stderr.write(`error: ${err.message}\n`);
  process.exit(1);
});

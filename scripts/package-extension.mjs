#!/usr/bin/env node
// Packages apps/extension into a clean distribution directory (excluding tests/ and package.json)
// and computes SHA256SUMS.txt for reproducible release checks.
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const extDir = join(root, 'apps', 'extension');
const manifest = JSON.parse(readFileSync(join(extDir, 'manifest.json'), 'utf8'));
const version = manifest.version;
const outDir = join(root, 'dist', `stitch-orchestrator-extension-${version}`);

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const INCLUDE = [
  'manifest.json',
  'background.js',
  'coordinator.js',
  'gateway-client.js',
  'core.js',
  'observer.js',
  'editor-bridge.js',
  'content.js',
  'panel.html',
  'panel.css',
  'panel.js',
  'panel-model.js',
  'motion.js',
  'README.md',
  'icons'
];

for (const item of INCLUDE) {
  cpSync(join(extDir, item), join(outDir, item), { recursive: true });
}

function listFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) results.push(...listFiles(abs));
    else results.push(abs);
  }
  return results.sort();
}

const files = listFiles(outDir);
const lines = files.map(f => {
  const hash = createHash('sha256').update(readFileSync(f)).digest('hex');
  const rel = relative(outDir, f).replace(/\\/g, '/');
  return `${hash}  ${rel}`;
});

writeFileSync(join(root, 'dist', `stitch-orchestrator-extension-${version}.sha256`), lines.join('\n') + '\n', 'utf8');
console.log(`Staged extension v${version} (${files.length} files) in ${relative(root, outDir)}`);

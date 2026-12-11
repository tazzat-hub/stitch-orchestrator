#!/usr/bin/env node
// Packages apps/extension and generated plugins into reproducible ZIP archives with
// deterministic timestamps, dist/release-manifest.json, and unified dist/SHA256SUMS.txt.
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const rootPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const extDir = join(root, 'apps', 'extension');
const extManifest = JSON.parse(readFileSync(join(extDir, 'manifest.json'), 'utf8'));
const extVersion = extManifest.version;
const distDir = join(root, 'dist');
const stageDir = join(distDir, `stitch-orchestrator-extension-${extVersion}`);

// Standard CRC-32 table for pure-Node deterministic ZIP archives (no external zip binary needed)
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[i] = c >>> 0;
}
function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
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

function buildDeterministicZip(sourceDir, outZipPath) {
  const files = listFiles(sourceDir);
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  // Fixed DOS timestamp: 2026-01-01 00:00:00 for reproducible hashes across runners
  const dosTime = 0;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;

  for (const filePath of files) {
    const rel = relative(sourceDir, filePath).replace(/\\/g, '/');
    const nameBuf = Buffer.from(rel, 'utf8');
    const raw = readFileSync(filePath);
    const compressed = deflateRawSync(raw, { level: 9 });
    const checksum = crc32(raw);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(8, 8); // Deflate
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  const zipBuf = Buffer.concat([...localParts, centralDirBuf, eocd]);
  writeFileSync(outZipPath, zipBuf);
  return { fileCount: files.length, bytes: zipBuf.length, sha256: createHash('sha256').update(zipBuf).digest('hex') };
}

// 1. Stage Chrome extension (strictly excluding tests/ and package.json)
rmSync(stageDir, { recursive: true, force: true });
mkdirSync(stageDir, { recursive: true });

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
  'dropdown.css',
  'panel.js',
  'panel-model.js',
  'motion.js',
  'README.md',
  'icons'
];

for (const item of INCLUDE) {
  cpSync(join(extDir, item), join(stageDir, item), { recursive: true });
}

const extFiles = listFiles(stageDir);
const extFileHashes = extFiles.map(f => {
  const hash = createHash('sha256').update(readFileSync(f)).digest('hex');
  return `${hash}  ${relative(stageDir, f).replace(/\\/g, '/')}`;
});
writeFileSync(join(distDir, `stitch-orchestrator-extension-${extVersion}.sha256`), extFileHashes.join('\n') + '\n', 'utf8');

const extZipName = `stitch-orchestrator-extension-${extVersion}.zip`;
const extZip = buildDeterministicZip(stageDir, join(distDir, extZipName));

// 2. Package per-client plugin archives
const pluginArchives = [];
for (const client of ['claude-code', 'antigravity', 'codex']) {
  const pluginDir = join(root, 'plugins', client);
  if (!existsSync(pluginDir)) continue;
  const zipName = `stitch-orchestrator-plugin-${client}-${rootPkg.version}.zip`;
  const built = buildDeterministicZip(pluginDir, join(distDir, zipName));
  pluginArchives.push({ client, file: zipName, ...built });
}

// 3. Write release-manifest.json and unified SHA256SUMS.txt
const artifacts = [
  { name: 'extension', version: extVersion, file: extZipName, ...extZip },
  ...pluginArchives.map(p => ({ name: `plugin-${p.client}`, version: rootPkg.version, file: p.file, fileCount: p.fileCount, bytes: p.bytes, sha256: p.sha256 }))
];

const sbomPath = join(distDir, 'sbom.cdx.json');
if (existsSync(sbomPath)) {
  const sbomBuf = readFileSync(sbomPath);
  artifacts.push({
    name: 'sbom',
    version: rootPkg.version,
    file: 'sbom.cdx.json',
    fileCount: 1,
    bytes: sbomBuf.length,
    sha256: createHash('sha256').update(sbomBuf).digest('hex')
  });
}

const manifest = {
  generatedAt: new Date().toISOString(),
  components: {
    extension: extVersion,
    gateway: rootPkg.version,
    cli: rootPkg.version,
    protocol: 1,
    plugins: rootPkg.version
  },
  compatibility: {
    node: rootPkg.engines.node,
    chromeMinimum: extManifest.minimum_chrome_version,
    mcpTransport: 'streamable-http'
  },
  artifacts
};

writeFileSync(join(distDir, 'release-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

const sumsLines = artifacts.map(a => `${a.sha256}  ${a.file}`);
writeFileSync(join(distDir, 'SHA256SUMS.txt'), sumsLines.join('\n') + '\n', 'utf8');

console.log(`Packaged extension v${extVersion} (${extZip.fileCount} files, ${extZip.bytes} bytes) + ${pluginArchives.length} plugin ZIPs -> dist/SHA256SUMS.txt`);

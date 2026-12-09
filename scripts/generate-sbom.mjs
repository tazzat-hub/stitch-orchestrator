#!/usr/bin/env node
// Generates a CycloneDX 1.5 JSON SBOM (dist/sbom.cdx.json) for all runtime dependencies
// and audits every runtime package license against an Apache-2.0-compatible allowlist.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const rootPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

const ALLOWED_LICENSES = new Set([
  'MIT',
  'ISC',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  '0BSD',
  'CC0-1.0',
  'BlueOak-1.0.0',
  'Python-2.0',
  'Unlicense',
  '(MIT OR Apache-2.0)',
  '(BSD-2-Clause OR MIT OR Apache-2.0)',
  '(MIT OR CC0-1.0)'
]);

const WORKSPACE_ROOTS = [
  join(root, 'packages', 'protocol'),
  join(root, 'apps', 'gateway'),
  join(root, 'apps', 'cli')
];

function normalizeLicense(pkg) {
  if (typeof pkg.license === 'string') return pkg.license.trim();
  if (pkg.license && typeof pkg.license.type === 'string') return pkg.license.type.trim();
  if (Array.isArray(pkg.licenses) && pkg.licenses.length > 0) {
    return pkg.licenses.map(l => (typeof l === 'string' ? l : l?.type || 'UNKNOWN')).join(' OR ');
  }
  return 'UNKNOWN';
}

function findPackageDir(pkgName, fromDir) {
  let cur = fromDir;
  while (true) {
    const candidate = join(cur, 'node_modules', ...pkgName.split('/'));
    if (existsSync(join(candidate, 'package.json'))) {
      return realpathSync(candidate);
    }
    const parent = dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

const visitedDirs = new Set();
const components = new Map();
const licenseIssues = [];

function walkDependencies(pkgDir, isWorkspace = false) {
  const realDir = realpathSync(pkgDir);
  if (visitedDirs.has(realDir)) return;
  visitedDirs.add(realDir);

  const pkgJsonPath = join(realDir, 'package.json');
  if (!existsSync(pkgJsonPath)) return;
  const pkg = JSON.parse(readFileSync(pkgJsonPath, 'utf8'));

  if (!isWorkspace && pkg.name && pkg.version) {
    const key = `${pkg.name}@${pkg.version}`;
    if (!components.has(key)) {
      const license = normalizeLicense(pkg);
      if (!ALLOWED_LICENSES.has(license)) {
        licenseIssues.push({ package: key, license });
      }
      const purlName = pkg.name.startsWith('@')
        ? `%40${pkg.name.slice(1)}`
        : pkg.name;
      components.set(key, {
        type: 'library',
        name: pkg.name,
        version: pkg.version,
        purl: `pkg:npm/${purlName}@${pkg.version}`,
        licenses: [{ license: { id: license } }]
      });
    }
  }

  const deps = { ...(pkg.dependencies || {}), ...(pkg.optionalDependencies || {}) };
  for (const depName of Object.keys(deps)) {
    if (String(deps[depName]).startsWith('workspace:')) continue;
    const resolved = findPackageDir(depName, realDir);
    if (resolved) {
      walkDependencies(resolved, false);
    }
  }
}

for (const wsDir of WORKSPACE_ROOTS) {
  walkDependencies(wsDir, true);
}

const sortedComponents = [...components.values()].sort((a, b) =>
  `${a.name}@${a.version}`.localeCompare(`${b.name}@${b.version}`)
);

const licenseCounts = {};
for (const c of sortedComponents) {
  const id = c.licenses[0].license.id;
  licenseCounts[id] = (licenseCounts[id] || 0) + 1;
}

const sbom = {
  bomFormat: 'CycloneDX',
  specVersion: '1.5',
  version: 1,
  metadata: {
    timestamp: new Date().toISOString(),
    component: {
      type: 'application',
      name: rootPkg.name,
      version: rootPkg.version,
      licenses: [{ license: { id: rootPkg.license || 'Apache-2.0' } }]
    }
  },
  components: sortedComponents
};

const distDir = join(root, 'dist');
mkdirSync(distDir, { recursive: true });
const sbomPath = join(distDir, 'sbom.cdx.json');
const sbomText = JSON.stringify(sbom, null, 2) + '\n';
writeFileSync(sbomPath, sbomText, 'utf8');
const sbomSha = createHash('sha256').update(sbomText).digest('hex');

console.log(`Generated CycloneDX 1.5 SBOM (${sortedComponents.length} runtime dependencies) -> dist/sbom.cdx.json`);
console.log(`SHA-256: ${sbomSha}`);
console.log(`License breakdown: ${JSON.stringify(licenseCounts)}`);

if (licenseIssues.length > 0) {
  console.error('Disallowed or unknown runtime dependency licenses detected:');
  for (const issue of licenseIssues) {
    console.error(`  - ${issue.package}: ${issue.license}`);
  }
  process.exit(1);
}

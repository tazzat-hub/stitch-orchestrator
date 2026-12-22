import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it, expect } from 'vitest';
import { createGateway } from '@stitch-orchestrator/gateway';
import {
  applyHttpMcpRegistration,
  checkForUpdates,
  CLI_VERSION,
  compareSemver,
  createPairingCode,
  detectAllClients,
  listJobs,
  runDoctor,
  runInit,
  runUpdate,
  startGatewayDaemon,
  unpairAllBrowsers
} from '../src/index.js';

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
});

describe('@stitch-orchestrator/cli (M4)', () => {
  it('diagnoses an offline gateway independently without crashing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stitch-cli-offline-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));

    const report = await runDoctor({
      dataDir: dir,
      homeDir: dir,
      gatewayUrl: 'http://127.0.0.1:49999'
    });
    expect(report.ok).toBe(false);
    expect(report.offlineDiagnosis).toBe(true);
    expect(report.gateway.reachable).toBe(false);
    expect(report.gateway.error?.code).toBe('GATEWAY_UNAVAILABLE');
    expect(report.nextActions.some(a => a.includes('stitch-orchestrator start'))).toBe(true);
  });

  it('runs doctor, pair, jobs, and unpair against a live local gateway', async () => {
    const gw = createGateway({ port: 0, dbPath: ':memory:' });
    const started = await gw.start();
    cleanups.push(() => gw.stop());

    const dir = mkdtempSync(join(tmpdir(), 'stitch-cli-online-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));

    const ctx = { dataDir: dir, homeDir: dir, gatewayUrl: started.url, token: gw.agentToken! };
    const doctor = await runDoctor(ctx);
    expect(doctor.gateway.reachable).toBe(true);
    expect(doctor.gateway.connectedBrowsers).toBe(0);

    const pair = await createPairingCode(ctx);
    expect(pair.pairingCode).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);

    // Exchange pairing code to simulate a paired extension credential, then unpair via CLI
    const ex = await fetch(`${started.url}/api/v1/pairing/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairingCode: pair.pairingCode })
    });
    expect(ex.status).toBe(200);

    const jobs = await listJobs(ctx);
    expect(Array.isArray(jobs)).toBe(true);

    const unpair = await unpairAllBrowsers(ctx);
    expect(unpair.revokedCount).toBe(1);
  });

  it('registers Streamable HTTP MCP idempotently with backup while preserving existing official Stitch MCP credentials', () => {
    const home = mkdtempSync(join(tmpdir(), 'stitch-cli-home-'));
    cleanups.push(() => rmSync(home, { recursive: true, force: true }));

    // Pre-populate Claude Code & Codex configs with an existing official Stitch MCP entry
    const claudePath = join(home, '.claude.json');
    writeFileSync(claudePath, JSON.stringify({
      mcpServers: {
        StitchMCP: { type: 'http', url: 'https://stitch.googleapis.com/mcp', headers: { 'X-Goog-Api-Key': 'KEEP_EXISTING_KEY' } }
      }
    }, null, 2));

    const codexDir = join(home, '.codex');
    mkdirSync(codexDir, { recursive: true });
    const codexPath = join(codexDir, 'config.toml');
    writeFileSync(codexPath, '[mcp_servers.stitch]\nurl = "https://stitch.googleapis.com/mcp"\n');

    // Dry-run does not write
    const dry = applyHttpMcpRegistration({
      client: 'claude-code',
      mcpUrl: 'http://127.0.0.1:27831/mcp',
      dryRun: true,
      homeDir: home
    });
    expect(dry.action).toBe('update');
    expect(dry.backupPath).toBeNull();
    expect(readFileSync(claudePath, 'utf8')).not.toContain('stitch-orchestrator');

    // Apply writes backup and preserves StitchMCP untouched!
    const appliedClaude = applyHttpMcpRegistration({
      client: 'claude-code',
      mcpUrl: 'http://127.0.0.1:27831/mcp',
      dryRun: false,
      homeDir: home
    });
    expect(appliedClaude.backupPath).not.toBeNull();
    expect(existsSync(appliedClaude.backupPath!)).toBe(true);
    const updatedClaude = JSON.parse(readFileSync(claudePath, 'utf8'));
    expect(updatedClaude.mcpServers.StitchMCP.headers['X-Goog-Api-Key']).toBe('KEEP_EXISTING_KEY');
    expect(updatedClaude.mcpServers['stitch-orchestrator'].type).toBe('http');
    expect(updatedClaude.mcpServers['stitch-orchestrator'].url).toBe('http://127.0.0.1:27831/mcp');

    // Second apply is idempotent (unchanged, no duplicate)
    const secondClaude = applyHttpMcpRegistration({
      client: 'claude-code',
      mcpUrl: 'http://127.0.0.1:27831/mcp',
      dryRun: false,
      homeDir: home
    });
    expect(secondClaude.action).toBe('unchanged');

    // Codex TOML apply preserves official [mcp_servers.stitch]
    applyHttpMcpRegistration({
      client: 'codex',
      mcpUrl: 'http://127.0.0.1:27831/mcp',
      dryRun: false,
      homeDir: home
    });
    const updatedCodex = readFileSync(codexPath, 'utf8');
    expect(updatedCodex).toContain('[mcp_servers.stitch]');
    expect(updatedCodex).toContain('[mcp_servers.stitch-orchestrator]');

    // Detection sees both official and orchestrator with zero duplicates
    const detected = detectAllClients({ homeDir: home });
    const claudeDet = detected.find(d => d.client === 'claude-code')!;
    expect(claudeDet.officialStitchServers).toEqual(['StitchMCP']);
    expect(claudeDet.orchestratorServers).toEqual(['stitch-orchestrator']);
    expect(claudeDet.duplicateOrchestrator).toBe(false);
  });

  it('fails closed when another service occupies the configured gateway port', async () => {
    const decoy = createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, service: 'unrelated-local-app' }));
    });
    await new Promise<void>(resolve => decoy.listen(0, '127.0.0.1', () => resolve()));
    const addr = decoy.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    cleanups.push(() => new Promise<void>(resolve => decoy.close(() => resolve())));

    const dir = mkdtempSync(join(tmpdir(), 'stitch-cli-decoy-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));

    const url = `http://127.0.0.1:${port}`;
    const report = await runDoctor({ dataDir: dir, homeDir: dir, gatewayUrl: url });
    expect(report.ok).toBe(false);
    expect(report.gateway.reachable).toBe(false);
    expect(report.gateway.error?.code).toBe('GATEWAY_UNAVAILABLE');
    expect(report.gateway.error?.message).toMatch(/occupied by another service/i);
    expect(report.nextActions.some(a => a.includes('STITCH_ORCHESTRATOR_PORT'))).toBe(true);

    await expect(startGatewayDaemon({ dataDir: dir, homeDir: dir, gatewayUrl: url })).rejects.toThrow(/occupied by another service/i);
  });

  it('runInit auto-wires local gateway bearer token into client configs while redacting preview output', async () => {
    const home = mkdtempSync(join(tmpdir(), 'stitch-cli-init-'));
    cleanups.push(() => rmSync(home, { recursive: true, force: true }));

    const gw = createGateway({ port: 0, dbPath: ':memory:' });
    const started = await gw.start();
    cleanups.push(() => gw.stop());

    const res = await runInit({
      dataDir: home,
      homeDir: home,
      gatewayUrl: started.url,
      token: gw.agentToken!,
      clients: ['claude-code', 'codex', 'antigravity'],
      apply: true,
      startDaemon: false
    });

    expect(res.authMode).toBe('local-bearer-token');
    for (const plan of res.plans) {
      expect(plan.preview).not.toContain(gw.agentToken!);
      expect(plan.preview).toContain('<REDACTED_TOKEN>');
    }
    const claudeCfg = JSON.parse(readFileSync(join(home, '.claude.json'), 'utf8'));
    expect(claudeCfg.mcpServers['stitch-orchestrator'].headers.Authorization).toBe(`Bearer ${gw.agentToken}`);
    const agyCfg = JSON.parse(readFileSync(join(home, '.gemini', 'config', 'mcp_config.json'), 'utf8'));
    expect(agyCfg.mcpServers['stitch-orchestrator'].headers.Authorization).toBe(`Bearer ${gw.agentToken}`);
    const codexCfg = readFileSync(join(home, '.codex', 'config.toml'), 'utf8');
    expect(codexCfg).toContain(`Bearer ${gw.agentToken}`);
  });

  it('compares semver accurately, surfaces update notices in doctor, and runs dry-run/apply update safely', async () => {
    expect(compareSemver('0.1.0-alpha.1', '0.1.0-alpha.2')).toBe(-1);
    expect(compareSemver('0.1.0-alpha.2', '0.1.0')).toBe(-1);
    expect(compareSemver('0.1.0', '0.2.0')).toBe(-1);
    expect(compareSemver('0.1.0-alpha.1', '0.1.0-alpha.1')).toBe(0);
    expect(compareSemver('0.2.0', '0.1.9')).toBe(1);

    // Local mock npm registry returning newer 0.1.0-alpha.2
    let advertised = '0.1.0-alpha.2';
    const mockReg = createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ name: '@stitch-orchestrator/cli', version: advertised }));
    });
    await new Promise<void>(resolve => mockReg.listen(0, '127.0.0.1', () => resolve()));
    const addr = mockReg.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    cleanups.push(() => new Promise<void>(resolve => mockReg.close(() => resolve())));
    const registryUrl = `http://127.0.0.1:${port}/latest`;

    // 1. Update available detected cleanly
    const avail = await checkForUpdates({
      currentCliVersion: '0.1.0-alpha.1',
      registryUrl,
      releasesApiUrl: null
    });
    expect(avail.checked).toBe(true);
    expect(avail.cli.latest).toBe('0.1.0-alpha.2');
    expect(avail.cli.updateAvailable).toBe(true);

    // 2. Doctor surfaces update notice in report.updates & nextActions
    // Doctor compares against the installed package version, which changes each release.
    advertised = `${Number(CLI_VERSION.split('.')[0]) + 1}.0.0`;
    const dir = mkdtempSync(join(tmpdir(), 'stitch-cli-upd-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const doc = await runDoctor({
      dataDir: dir,
      homeDir: dir,
      gatewayUrl: 'http://127.0.0.1:49998',
      checkUpdates: true,
      registryUrl,
      releasesApiUrl: null
    });
    expect(doc.updates?.cli.latest).toBe(advertised);
    expect(doc.updates?.cli.updateAvailable).toBe(true);
    expect(doc.nextActions.some(a => a.includes('stitch-orchestrator update --apply'))).toBe(true);

    // 3. Dry-run update returns commands without installing
    advertised = '0.1.0-alpha.2';
    let installedSpec: string | null = null;
    let restarted = false;
    const dryUpd = await runUpdate({
      currentCliVersion: '0.1.0-alpha.1',
      registryUrl,
      releasesApiUrl: null,
      apply: false,
      runNpmInstall: spec => { installedSpec = spec; return { status: 0 }; }
    });
    expect(dryUpd.ok).toBe(true);
    expect(dryUpd.applied).toBe(false);
    expect(installedSpec).toBeNull();
    expect(dryUpd.commands).toContain('npm install -g @stitch-orchestrator/cli@0.1.0-alpha.2');

    // 4. Apply update installs latest and restarts running gateway
    const appliedUpd = await runUpdate({
      currentCliVersion: '0.1.0-alpha.1',
      registryUrl,
      releasesApiUrl: null,
      apply: true,
      gatewayWasRunning: true,
      runNpmInstall: spec => { installedSpec = spec; return { status: 0 }; },
      restartGateway: async () => { restarted = true; }
    });
    expect(appliedUpd.ok).toBe(true);
    expect(appliedUpd.updated).toBe(true);
    expect(appliedUpd.restartedGateway).toBe(true);
    expect(installedSpec).toBe('@stitch-orchestrator/cli@0.1.0-alpha.2');
    expect(restarted).toBe(true);

    // 5. Up-to-date version reports updateAvailable: false
    advertised = '0.1.0-alpha.1';
    const upToDate = await runUpdate({
      currentCliVersion: '0.1.0-alpha.1',
      registryUrl,
      releasesApiUrl: null,
      apply: false
    });
    expect(upToDate.ok).toBe(true);
    expect(upToDate.check.cli.updateAvailable).toBe(false);

    // 6. Offline/unreachable registry degrades gracefully without throwing
    const offline = await checkForUpdates({
      currentCliVersion: '0.1.0-alpha.1',
      registryUrl: 'http://127.0.0.1:49997/latest',
      releasesApiUrl: null,
      timeoutMs: 300
    });
    expect(offline.checked).toBe(false);
    expect(offline.cli.updateAvailable).toBe(false);
    expect(offline.error).toBeTruthy();
  });
});

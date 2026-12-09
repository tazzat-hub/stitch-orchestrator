import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it, expect } from 'vitest';
import { createGateway } from '@tazzat/stitch-orchestrator-gateway';
import {
  applyHttpMcpRegistration,
  createPairingCode,
  detectAllClients,
  listJobs,
  runDoctor,
  runInit,
  startGatewayDaemon,
  unpairAllBrowsers
} from '../src/index.js';

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
});

describe('@tazzat/stitch-orchestrator-cli (M4)', () => {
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
      mcpUrl: 'http://127.0.0.1:47831/mcp',
      dryRun: true,
      homeDir: home
    });
    expect(dry.action).toBe('update');
    expect(dry.backupPath).toBeNull();
    expect(readFileSync(claudePath, 'utf8')).not.toContain('stitch-orchestrator');

    // Apply writes backup and preserves StitchMCP untouched!
    const appliedClaude = applyHttpMcpRegistration({
      client: 'claude-code',
      mcpUrl: 'http://127.0.0.1:47831/mcp',
      dryRun: false,
      homeDir: home
    });
    expect(appliedClaude.backupPath).not.toBeNull();
    expect(existsSync(appliedClaude.backupPath!)).toBe(true);
    const updatedClaude = JSON.parse(readFileSync(claudePath, 'utf8'));
    expect(updatedClaude.mcpServers.StitchMCP.headers['X-Goog-Api-Key']).toBe('KEEP_EXISTING_KEY');
    expect(updatedClaude.mcpServers['stitch-orchestrator'].type).toBe('http');
    expect(updatedClaude.mcpServers['stitch-orchestrator'].url).toBe('http://127.0.0.1:47831/mcp');

    // Second apply is idempotent (unchanged, no duplicate)
    const secondClaude = applyHttpMcpRegistration({
      client: 'claude-code',
      mcpUrl: 'http://127.0.0.1:47831/mcp',
      dryRun: false,
      homeDir: home
    });
    expect(secondClaude.action).toBe('unchanged');

    // Codex TOML apply preserves official [mcp_servers.stitch]
    applyHttpMcpRegistration({
      client: 'codex',
      mcpUrl: 'http://127.0.0.1:47831/mcp',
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
});

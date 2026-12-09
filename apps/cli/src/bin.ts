#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { resolveAppPaths } from '@tazzat/stitch-orchestrator-gateway';
import type { SupportedClient } from './client-config.js';
import {
  createPairingCode,
  listJobs,
  listLocks,
  runInit,
  startGatewayDaemon,
  stopGatewayDaemon,
  unpairAllBrowsers
} from './commands.js';
import { runDoctor } from './doctor.js';

function printHelp(): void {
  console.log(`Stitch Orchestrator CLI

Usage: stitch-orchestrator <command> [options]

Commands:
  status        Show local gateway health, URL, and connected browser count
  doctor        Read-only diagnostics (works even when the gateway is offline)
  start         Start or reuse the shared local HTTP MCP gateway daemon
  stop          Stop the running local gateway daemon
  restart       Restart the local gateway daemon
  pair          Generate an expiring one-time Chrome extension pairing code
  unpair        Revoke all paired Chrome extension credentials (kill switch)
  jobs          List recent browser orchestration jobs
  locks         List active and uncertain cooperative project locks
  init          Detect clients and preview (or --apply) HTTP MCP registration
  logs          Print recent local gateway log lines

Options:
  --json         Output machine-readable JSON
  --apply        Apply configuration changes during init (creates backup first)
  --use-env-var  Write \${STITCH_ORCHESTRATOR_TOKEN} reference instead of local bearer token
  --client <c>   Limit init to claude-code, codex, or antigravity
`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const cmd = args[0] || 'help';
  const asJson = args.includes('--json');
  const apply = args.includes('--apply');
  const useEnvVar = args.includes('--use-env-var');
  const clientIdx = args.indexOf('--client');
  const selectedClient = clientIdx !== -1 ? (args[clientIdx + 1] as SupportedClient | undefined) : undefined;

  switch (cmd) {
    case 'help':
    case '--help':
    case '-h':
      printHelp();
      return;

    case 'status':
    case 'doctor': {
      const report = await runDoctor();
      if (asJson) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        console.log(`Node.js:  ${report.runtime.nodeVersion} (${report.runtime.meetsNode24 ? 'OK' : 'UPGRADE REQUIRED'})`);
        console.log(`Gateway:  ${report.gateway.reachable ? `ONLINE v${report.gateway.version} at ${report.gateway.url}` : `OFFLINE (${report.gateway.url})`}`);
        console.log(`Browsers: ${report.gateway.connectedBrowsers} connected`);
        console.log(`Locks:    ${report.locks.activeCount} active (${report.locks.uncertainCount} uncertain)`);
        for (const c of report.clients) {
          console.log(`Client ${c.client}: config=${c.configExists ? 'found' : 'missing'}, official=[${c.officialStitchServers.join(', ')}], orchestrator=[${c.orchestratorServers.join(', ')}]`);
        }
        if (report.nextActions.length > 0) {
          console.log('\nNext actions:');
          for (const a of report.nextActions) console.log(`  - ${a}`);
        }
      }
      if (cmd === 'doctor' && !report.ok) process.exitCode = 1;
      return;
    }

    case 'start': {
      const res = await startGatewayDaemon();
      console.log(asJson ? JSON.stringify(res, null, 2) : `Gateway ${res.alreadyRunning ? 'already running' : 'started'} at ${res.url} (pid ${res.pid ?? 'unknown'})`);
      return;
    }

    case 'stop': {
      const res = await stopGatewayDaemon();
      console.log(asJson ? JSON.stringify(res, null, 2) : (res.stopped ? 'Gateway stopped.' : 'No running gateway PID found.'));
      return;
    }

    case 'restart': {
      await stopGatewayDaemon();
      const res = await startGatewayDaemon();
      console.log(asJson ? JSON.stringify(res, null, 2) : `Gateway restarted at ${res.url} (pid ${res.pid ?? 'unknown'})`);
      return;
    }

    case 'pair': {
      const res = await createPairingCode();
      if (asJson) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(`One-time pairing code: ${res.pairingCode}`);
        console.log(`Expires at: ${new Date(res.expiresAt).toISOString()}`);
        console.log('Open the Chrome extension popup -> "Local gateway & pairing" -> paste code -> click "Pair gateway".');
      }
      return;
    }

    case 'unpair': {
      const res = await unpairAllBrowsers();
      console.log(asJson ? JSON.stringify(res, null, 2) : `Revoked ${res.revokedCount} browser credential(s).`);
      return;
    }

    case 'jobs': {
      const jobs = await listJobs();
      console.log(JSON.stringify({ jobs }, null, 2));
      return;
    }

    case 'locks': {
      const locks = await listLocks();
      console.log(JSON.stringify({ locks }, null, 2));
      return;
    }

    case 'init': {
      const res = await runInit({
        clients: selectedClient ? [selectedClient] : undefined,
        apply,
        startDaemon: apply,
        useEnvVar
      });
      if (asJson) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(`Init mode: ${apply ? 'APPLIED (backups created)' : 'DRY-RUN PREVIEW (pass --apply to write)'}`);
        console.log(`Streamable HTTP MCP URL: ${res.mcpUrl}`);
        for (const p of res.plans) {
          console.log(`  - ${p.client}: ${p.action} (${p.configPath})${p.backupPath ? ` [backup: ${p.backupPath}]` : ''}`);
        }
        const paths = resolveAppPaths();
        if (res.authMode === 'local-bearer-token') {
          console.log(
            apply
              ? 'Local loopback bearer auth configured automatically from runtime-state.json (redacted in output). Reload your coding agent to connect.'
              : 'Preview will configure local loopback bearer auth automatically when you pass --apply (pass --use-env-var to reference STITCH_ORCHESTRATOR_TOKEN instead).'
          );
        } else {
          console.log(`Export STITCH_ORCHESTRATOR_TOKEN from ${paths.statePath} (never paste tokens into agent chat).`);
        }
      }
      return;
    }

    case 'logs': {
      const paths = resolveAppPaths();
      if (!existsSync(paths.logPath)) {
        console.log(`No gateway log found at ${paths.logPath}.`);
        return;
      }
      const lines = readFileSync(paths.logPath, 'utf8').split(/\r?\n/).slice(-80);
      console.log(lines.join('\n'));
      return;
    }

    default:
      console.error(`Unknown command: ${cmd}`);
      printHelp();
      process.exitCode = 1;
  }
}

main().catch(err => {
  console.error('stitch-orchestrator error:', err instanceof Error ? err.message : err);
  process.exit(1);
});

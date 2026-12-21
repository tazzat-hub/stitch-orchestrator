#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { resolveAppPaths } from '@stitch-orchestrator/gateway';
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
import { runUpdate } from './update.js';

function printHelp(): void {
  console.log(`Stitch Orchestrator CLI

Usage: stitch-orchestrator <command> [options]

Commands:
  status        Show local gateway health, URL, and connected browser count
  doctor        Read-only diagnostics + update notice (works offline)
  start         Start or reuse the shared local HTTP MCP gateway daemon
  stop          Stop the running local gateway daemon
  restart       Restart the local gateway daemon
  pair          Generate an expiring one-time Chrome extension pairing code
  unpair        Revoke all paired Chrome extension credentials (kill switch)
  jobs          List recent browser orchestration jobs
  locks         List active and uncertain cooperative project locks
  init          Detect clients and preview (or --apply) HTTP MCP registration
  update        Check npm for a newer CLI/gateway version (pass --apply to install & restart)
  logs          Print recent local gateway log lines

Options:
  --json             Output machine-readable JSON
  --apply            Apply configuration or update changes
  --use-env-var      Write \${STITCH_ORCHESTRATOR_TOKEN} reference instead of local bearer token
  --no-update-check  Skip outbound npm update check during doctor/status
  --client <c>       Limit init to claude-code, codex, or antigravity
`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const cmd = args[0] || 'help';
  const asJson = args.includes('--json');
  const apply = args.includes('--apply');
  const useEnvVar = args.includes('--use-env-var');
  const skipUpdateCheck = args.includes('--no-update-check');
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
      const report = await runDoctor({ checkUpdates: !skipUpdateCheck, stitchCli: true });
      if (asJson) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        console.log(`CLI:      v${report.runtime.cliVersion}`);
        console.log(`Node.js:  ${report.runtime.nodeVersion} (${report.runtime.meetsNode24 ? 'OK' : 'UPGRADE REQUIRED'})`);
        console.log(`Gateway:  ${report.gateway.reachable ? `ONLINE v${report.gateway.version} at ${report.gateway.url}` : `OFFLINE (${report.gateway.url})`}`);
        console.log(`Browsers: ${report.gateway.connectedBrowsers} connected${report.gateway.connectedExtensionVersion ? ` (extension v${report.gateway.connectedExtensionVersion})` : ''}`);
        console.log(`Locks:    ${report.locks.activeCount} active (${report.locks.uncertainCount} uncertain)`);
        if (report.updates?.checked) {
          console.log(
            `Updates:  ${report.updates.cli.updateAvailable ? `UPDATE AVAILABLE (${report.updates.cli.current} -> ${report.updates.cli.latest})` : `up to date (v${report.updates.cli.current})`}`
          );
        }
        if (report.stitchCli) {
          const sc = report.stitchCli;
          console.log(
            `Stitch CLI: ${
              !sc.installed && !sc.error
                ? 'not installed (optional; browser path only)'
                : sc.error
                  ? `CHECK FAILED (${sc.error})`
                  : `v${sc.version ?? 'unknown'}, ${sc.authenticated ? `authenticated (${sc.authMethod ?? 'unknown'})` : 'NOT AUTHENTICATED'}`
            }`
          );
        }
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

    case 'update': {
      const doctorBefore = await runDoctor({ checkUpdates: false });
      const res = await runUpdate({
        apply,
        connectedExtensionVersion: doctorBefore.gateway.connectedExtensionVersion,
        gatewayWasRunning: doctorBefore.gateway.reachable,
        restartGateway: async () => {
          await stopGatewayDaemon();
          await startGatewayDaemon();
        }
      });
      if (asJson) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(res.message);
        if (!apply && res.commands.length > 0) {
          console.log('\nManual commands:');
          for (const c of res.commands) console.log(`  ${c}`);
        }
        if (res.check.extension.connectedVersion || res.check.extension.latestReleaseTag) {
          console.log(
            `Chrome extension: connected=${res.check.extension.connectedVersion ?? 'unknown'}, latest release=${res.check.extension.latestReleaseTag ?? 'check GitHub Releases'} (${res.check.extension.releasesPageUrl})`
          );
        }
      }
      if (!res.ok) process.exitCode = 1;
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

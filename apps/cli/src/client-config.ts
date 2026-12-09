import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export type SupportedClient = 'claude-code' | 'codex' | 'antigravity';

export interface ClientDetection {
  client: SupportedClient;
  configPath: string;
  configExists: boolean;
  officialStitchServers: string[];
  orchestratorServers: string[];
  duplicateOrchestrator: boolean;
}

export interface ClientConfigOptions {
  homeDir?: string;
}

function defaultConfigPath(client: SupportedClient, home: string): string {
  switch (client) {
    case 'claude-code':
      return join(home, '.claude.json');
    case 'codex':
      return join(home, '.codex', 'config.toml');
    case 'antigravity': {
      const modern = join(home, '.gemini', 'config', 'mcp_config.json');
      const legacy = join(home, '.gemini', 'antigravity', 'mcp_config.json');
      if (existsSync(modern) || !existsSync(legacy)) return modern;
      return legacy;
    }
  }
}

export function detectClientConfig(client: SupportedClient, opts: ClientConfigOptions = {}): ClientDetection {
  const home = opts.homeDir || homedir();
  const configPath = defaultConfigPath(client, home);
  if (!existsSync(configPath)) {
    return {
      client,
      configPath,
      configExists: false,
      officialStitchServers: [],
      orchestratorServers: [],
      duplicateOrchestrator: false
    };
  }

  const raw = readFileSync(configPath, 'utf8');
  const officialStitchServers: string[] = [];
  const orchestratorServers: string[] = [];

  if (configPath.endsWith('.json')) {
    try {
      const parsed = JSON.parse(raw) as { mcpServers?: Record<string, unknown> };
      const servers = parsed.mcpServers && typeof parsed.mcpServers === 'object' ? parsed.mcpServers : {};
      for (const name of Object.keys(servers)) {
        if (/stitch[-_]?orchestrator/i.test(name)) {
          orchestratorServers.push(name);
        } else if (/stitch/i.test(name)) {
          officialStitchServers.push(name);
        }
      }
    } catch {
      // Unparseable JSON handled cleanly as empty detection.
    }
  } else {
    // Parse TOML [mcp_servers.<name>] headers read-only without touching secrets
    for (const line of raw.split(/\r?\n/)) {
      const m = /^\s*\[mcp_servers\.["']?([^\]"']+)["']?\]\s*$/.exec(line);
      if (!m?.[1]) continue;
      const name = m[1];
      if (/stitch[-_]?orchestrator/i.test(name)) {
        orchestratorServers.push(name);
      } else if (/stitch/i.test(name)) {
        officialStitchServers.push(name);
      }
    }
  }

  return {
    client,
    configPath,
    configExists: true,
    officialStitchServers,
    orchestratorServers,
    duplicateOrchestrator: orchestratorServers.length > 1
  };
}

export function detectAllClients(opts: ClientConfigOptions = {}): ClientDetection[] {
  return (['claude-code', 'codex', 'antigravity'] as const).map(c => detectClientConfig(c, opts));
}

export interface RegistrationPlan {
  client: SupportedClient;
  configPath: string;
  action: 'create' | 'update' | 'unchanged';
  backupPath: string | null;
  preview: string;
}

// Idempotent, backup-protected HTTP MCP registration.
// Never modifies or removes existing official Stitch MCP entries or credentials.
export function applyHttpMcpRegistration(opts: {
  client: SupportedClient;
  mcpUrl: string;
  bearerEnvVar?: string;
  bearerToken?: string;
  dryRun?: boolean;
  homeDir?: string;
}): RegistrationPlan {
  const home = opts.homeDir || homedir();
  const configPath = defaultConfigPath(opts.client, home);
  const exists = existsSync(configPath);
  const authHeaderValue = opts.bearerToken
    ? `Bearer ${opts.bearerToken}`
    : `Bearer \${${opts.bearerEnvVar || 'STITCH_ORCHESTRATOR_TOKEN'}}`;

  let nextContent = '';
  let action: 'create' | 'update' | 'unchanged' = exists ? 'update' : 'create';

  if (configPath.endsWith('.json')) {
    const baseObj: Record<string, unknown> = exists ? JSON.parse(readFileSync(configPath, 'utf8')) : {};
    const existingServers =
      baseObj.mcpServers && typeof baseObj.mcpServers === 'object'
        ? { ...(baseObj.mcpServers as Record<string, unknown>) }
        : {};

    const entry =
      opts.client === 'antigravity'
        ? {
            url: opts.mcpUrl,
            headers: { Authorization: authHeaderValue }
          }
        : {
            type: 'http',
            url: opts.mcpUrl,
            headers: { Authorization: authHeaderValue }
          };

    const prevSerialized = JSON.stringify(existingServers['stitch-orchestrator']);
    const nextSerialized = JSON.stringify(entry);
    if (exists && prevSerialized === nextSerialized) {
      action = 'unchanged';
    }
    existingServers['stitch-orchestrator'] = entry;
    baseObj.mcpServers = existingServers;
    nextContent = JSON.stringify(baseObj, null, 2) + '\n';
  } else {
    // Codex config.toml: append or replace only [mcp_servers.stitch-orchestrator]
    const current = exists ? readFileSync(configPath, 'utf8') : '';
    const block = [
      '[mcp_servers.stitch-orchestrator]',
      `url = "${opts.mcpUrl}"`,
      opts.bearerToken
        ? `http_headers = { Authorization = "Bearer ${opts.bearerToken}" }`
        : `bearer_token_env_var = "${opts.bearerEnvVar || 'STITCH_ORCHESTRATOR_TOKEN'}"`
    ].join('\n');

    const sectionRe = /\[mcp_servers\.stitch-orchestrator\][\s\S]*?(?=\r?\n\[|\s*$)/;
    if (sectionRe.test(current)) {
      nextContent = current.replace(sectionRe, block);
      if (nextContent === current) action = 'unchanged';
    } else {
      nextContent = (current.trimEnd() ? current.trimEnd() + '\n\n' : '') + block + '\n';
    }
  }

  let backupPath: string | null = null;
  if (!opts.dryRun && action !== 'unchanged') {
    mkdirSync(dirname(configPath), { recursive: true });
    if (exists) {
      backupPath = `${configPath}.bak-${Date.now()}`;
      copyFileSync(configPath, backupPath);
    }
    try {
      writeFileSync(configPath, nextContent, 'utf8');
    } catch (err) {
      if (backupPath && existsSync(backupPath)) {
        copyFileSync(backupPath, configPath);
      }
      throw err;
    }
  }

  // Redact actual bearer token in preview text
  const preview = opts.bearerToken
    ? nextContent.replaceAll(opts.bearerToken, '<REDACTED_TOKEN>')
    : nextContent;

  return { client: opts.client, configPath, action, backupPath, preview };
}

#!/usr/bin/env node
// Generates thin client plugin adapters (plugins/claude-code, plugins/antigravity, plugins/codex)
// and repository-level marketplace catalogs (.claude-plugin/marketplace.json, .agents/plugins/marketplace.json)
// from the single shared skills/ source directory.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const rootPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const skillsSrc = join(root, 'skills');
const checkOnly = process.argv.includes('--check');

const VERSION = rootPkg.version;
const REPO_URL = 'https://github.com/tazzat-hub/stitch-orchestrator';
const MCP_URL = 'http://127.0.0.1:47831/mcp';
const LOGO_SVG = readFileSync(join(root, 'apps', 'extension', 'icons', 'logo.svg'), 'utf8');
const SKILL_NAMES = readdirSync(skillsSrc, { withFileTypes: true })
  .filter(d => d.isDirectory())
  .map(d => d.name)
  .sort();

function desiredFiles() {
  const files = new Map();

  const addSkills = prefix => {
    for (const name of SKILL_NAMES) {
      const content = readFileSync(join(skillsSrc, name, 'SKILL.md'), 'utf8');
      files.set(`${prefix}/skills/${name}/SKILL.md`, content);
    }
  };

  // 1. Claude Code plugin (plugins/claude-code/.claude-plugin/plugin.json + .mcp.json + skills/)
  files.set(
    'plugins/claude-code/.claude-plugin/plugin.json',
    JSON.stringify(
      {
        name: 'stitch-orchestrator',
        version: VERSION,
        description: 'Streamable HTTP MCP configuration and orchestration-only skills for Google Stitch.',
        author: { name: 'Tazzat Lab', url: REPO_URL },
        homepage: REPO_URL,
        repository: REPO_URL,
        license: 'Apache-2.0',
        keywords: ['stitch', 'mcp', 'orchestration', 'chrome-extension']
      },
      null,
      2
    ) + '\n'
  );
  files.set(
    'plugins/claude-code/.mcp.json',
    JSON.stringify(
      {
        mcpServers: {
          'stitch-orchestrator': {
            type: 'http',
            url: MCP_URL,
            headers: {
              Authorization: 'Bearer ${STITCH_ORCHESTRATOR_TOKEN}'
            }
          }
        }
      },
      null,
      2
    ) + '\n'
  );
  addSkills('plugins/claude-code');

  // 2. Antigravity plugin (plugins/antigravity/plugin.json + assets/logo.svg + mcp_config.json + skills/)
  files.set(
    'plugins/antigravity/plugin.json',
    JSON.stringify(
      {
        name: 'stitch-orchestrator',
        displayName: 'Stitch Orchestrator',
        version: VERSION,
        description: 'Browser-backed Streamable HTTP MCP bridge and orchestration-only skills for Google Stitch.',
        logo: 'assets/logo.svg',
        author: { name: 'Tazzat Lab', url: REPO_URL },
        homepage: REPO_URL,
        repository: REPO_URL,
        suggestedPrompts: [
          'Check Stitch Orchestrator gateway and Chrome pairing diagnostics',
          'Prepare a Stitch prompt with @0001 screen references without submitting',
          'Reconcile my latest Stitch generation job against official Stitch MCP'
        ]
      },
      null,
      2
    ) + '\n'
  );
  files.set('plugins/antigravity/assets/logo.svg', LOGO_SVG);
  files.set(
    'plugins/antigravity/mcp_config.json',
    JSON.stringify(
      {
        mcpServers: {
          gw: {
            url: MCP_URL,
            variables: [
              {
                name: 'STITCH_ORCHESTRATOR_TOKEN',
                description: 'Local gateway bearer token from runtime-state.json (never paste into chat).',
                sensitive: true
              }
            ],
            headers: {
              Authorization: 'Bearer ${STITCH_ORCHESTRATOR_TOKEN}'
            }
          }
        }
      },
      null,
      2
    ) + '\n'
  );
  addSkills('plugins/antigravity');

  // 3. Codex plugin (plugins/codex/.codex-plugin/plugin.json + .mcp.json + codex-mcp.snippet.toml + skills/)
  files.set(
    'plugins/codex/.codex-plugin/plugin.json',
    JSON.stringify(
      {
        name: 'stitch-orchestrator',
        version: VERSION,
        description: 'Browser-backed Streamable HTTP MCP bridge and orchestration-only skills for Google Stitch.',
        author: { name: 'Tazzat Lab', url: REPO_URL },
        homepage: REPO_URL,
        repository: REPO_URL,
        license: 'Apache-2.0',
        skills: './skills/',
        mcpServers: './.mcp.json',
        interface: {
          displayName: 'Stitch Orchestrator',
          shortDescription: 'Browser-backed HTTP MCP orchestration bridge for Google Stitch',
          developerName: 'Tazzat Lab',
          category: 'Developer Tools',
          capabilities: ['Interactive', 'Write']
        }
      },
      null,
      2
    ) + '\n'
  );
  files.set(
    'plugins/codex/.mcp.json',
    JSON.stringify(
      {
        mcpServers: {
          'stitch-orchestrator': {
            type: 'http',
            url: MCP_URL,
            headers: {
              Authorization: 'Bearer ${STITCH_ORCHESTRATOR_TOKEN}'
            }
          }
        }
      },
      null,
      2
    ) + '\n'
  );
  files.set(
    'plugins/codex/codex-mcp.snippet.toml',
    [
      '# Add to ~/.codex/config.toml (or run: stitch-orchestrator init --client codex --apply)',
      '[mcp_servers.stitch-orchestrator]',
      `url = "${MCP_URL}"`,
      'bearer_token_env_var = "STITCH_ORCHESTRATOR_TOKEN"',
      ''
    ].join('\n')
  );
  addSkills('plugins/codex');

  // 4. Repository-level Claude Code & Antigravity marketplace catalog (.claude-plugin/marketplace.json)
  files.set(
    '.claude-plugin/marketplace.json',
    JSON.stringify(
      {
        $schema: 'https://anthropic.com/claude-code/marketplace.schema.json',
        name: 'tazzat-lab-stitch-orchestrator',
        description: 'Browser-backed Streamable HTTP MCP bridge and orchestration-only skills for Google Stitch.',
        owner: {
          name: 'Tazzat Lab',
          url: REPO_URL
        },
        plugins: [
          {
            name: 'stitch-orchestrator',
            source: './plugins/claude-code',
            description: 'Streamable HTTP MCP configuration and orchestration-only skills for Google Stitch.',
            version: VERSION,
            license: 'Apache-2.0',
            keywords: ['stitch', 'mcp', 'orchestration', 'chrome-extension']
          }
        ]
      },
      null,
      2
    ) + '\n'
  );

  // 5. Repository-level Codex marketplace catalog (.agents/plugins/marketplace.json)
  files.set(
    '.agents/plugins/marketplace.json',
    JSON.stringify(
      {
        name: 'tazzat-lab-stitch-orchestrator',
        interface: {
          displayName: 'Stitch Orchestrator'
        },
        plugins: [
          {
            name: 'stitch-orchestrator',
            source: {
              source: 'local',
              path: './plugins/codex'
            },
            policy: {
              installation: 'AVAILABLE',
              authentication: 'ON_INSTALL'
            },
            category: 'Developer Tools'
          }
        ]
      },
      null,
      2
    ) + '\n'
  );

  return files;
}

const expected = desiredFiles();

if (checkOnly) {
  let drift = 0;
  for (const [rel, content] of expected.entries()) {
    const abs = join(root, rel);
    if (!existsSync(abs) || readFileSync(abs, 'utf8') !== content) {
      console.error(`Plugin/marketplace drift detected: ${rel}`);
      drift++;
    }
  }
  if (drift > 0) {
    console.error(`Run 'pnpm plugins:build' to regenerate ${drift} outdated file(s).`);
    process.exit(1);
  }
  console.log(`Plugin adapters & marketplace catalogs verified clean (${expected.size} files across claude-code, antigravity, codex).`);
} else {
  for (const dir of ['plugins/claude-code', 'plugins/antigravity', 'plugins/codex']) {
    rmSync(join(root, dir), { recursive: true, force: true });
  }
  for (const [rel, content] of expected.entries()) {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
  console.log(`Generated ${expected.size} plugin adapter & marketplace files from shared skills/.`);
}

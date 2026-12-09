#!/usr/bin/env node
// Generates thin client plugin adapters for Claude Code, Codex, and Antigravity
// from the single shared skills/ source directory.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const skillsSrc = join(root, 'skills');
const pluginsDir = join(root, 'plugins');
const checkOnly = process.argv.includes('--check');

const VERSION = '0.1.0-alpha.1';
const MCP_URL = 'http://127.0.0.1:47831/mcp';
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

  // 1. Claude Code plugin (.claude-plugin/plugin.json + .mcp.json + skills/)
  files.set(
    'claude-code/.claude-plugin/plugin.json',
    JSON.stringify(
      {
        name: 'stitch-orchestrator',
        version: VERSION,
        description: 'Streamable HTTP MCP configuration and orchestration-only skills for Google Stitch.',
        keywords: ['stitch', 'mcp', 'orchestration', 'chrome-extension']
      },
      null,
      2
    ) + '\n'
  );
  files.set(
    'claude-code/.mcp.json',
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
  addSkills('claude-code');

  // 2. Antigravity plugin (plugin.json + mcp_config.json + skills/)
  files.set(
    'antigravity/plugin.json',
    JSON.stringify(
      {
        name: 'stitch-orchestrator',
        displayName: 'Stitch Orchestrator',
        version: VERSION,
        description: 'Streamable HTTP MCP bridge and orchestration-only skills for Google Stitch.'
      },
      null,
      2
    ) + '\n'
  );
  files.set(
    'antigravity/mcp_config.json',
    JSON.stringify(
      {
        mcpServers: {
          'stitch-orchestrator': {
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
  addSkills('antigravity');

  // 3. Codex plugin adapter (codex-mcp.snippet.toml + skills/)
  files.set(
    'codex/codex-mcp.snippet.toml',
    [
      '# Add to ~/.codex/config.toml (or run: stitch-orchestrator init --client codex --apply)',
      '[mcp_servers.stitch-orchestrator]',
      `url = "${MCP_URL}"`,
      'bearer_token_env_var = "STITCH_ORCHESTRATOR_TOKEN"',
      ''
    ].join('\n')
  );
  addSkills('codex');

  return files;
}

const expected = desiredFiles();

if (checkOnly) {
  let drift = 0;
  for (const [rel, content] of expected.entries()) {
    const abs = join(pluginsDir, rel);
    if (!existsSync(abs) || readFileSync(abs, 'utf8') !== content) {
      console.error(`Plugin adapter drift detected: plugins/${rel}`);
      drift++;
    }
  }
  if (drift > 0) {
    console.error(`Run 'pnpm plugins:build' to regenerate ${drift} outdated file(s).`);
    process.exit(1);
  }
  console.log(`Plugin adapters verified clean (${expected.size} files across claude-code, antigravity, codex).`);
} else {
  for (const dir of ['claude-code', 'antigravity', 'codex']) {
    rmSync(join(pluginsDir, dir), { recursive: true, force: true });
  }
  for (const [rel, content] of expected.entries()) {
    const abs = join(pluginsDir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
  console.log(`Generated ${expected.size} plugin adapter files from shared skills/.`);
}

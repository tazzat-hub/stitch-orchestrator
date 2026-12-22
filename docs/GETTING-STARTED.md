# Getting started

Set up Stitch Orchestrator in under 3 minutes so Claude Code, Codex, and Antigravity share one local Streamable HTTP MCP gateway (`http://127.0.0.1:27831/mcp`) backed by your authenticated Chrome session.

## Prerequisites

- **Node.js 24 LTS or newer** (`node -v`, tested on Node 24/26 LTS)
- **Google Chrome 116+** signed into `https://stitch.google.com`
- At least one coding agent: **Claude Code**, **Codex**, or **Antigravity**
- *(Recommended)* Google's official Stitch CLI (`npm install -g @google/stitch`) for inventory, metadata, asset retrieval and `DESIGN_V2` generation (Step 4); the official Stitch MCP is an optional fallback

## Step 1: Install the CLI and start the shared local gateway

**From npm:**

```bash
npm install -g @stitch-orchestrator/cli
stitch-orchestrator start
```

**From source (during private pre-release or local development):**

```bash
git clone https://github.com/tazzat-hub/stitch-orchestrator.git
cd stitch-orchestrator
pnpm install --frozen-lockfile --ignore-scripts
pnpm build
node apps/cli/dist/bin.js start
```

This starts one persistent loopback daemon on `http://127.0.0.1:27831`:

- Streamable HTTP MCP: `http://127.0.0.1:27831/mcp`
- Authenticated extension WebSocket: `ws://127.0.0.1:27831/ws`
- Auto-unlocking local dashboard: `http://127.0.0.1:27831/`

If port `27831` is already used by another local app, `stitch-orchestrator` fails closed and tells you to pick another port via `STITCH_ORCHESTRATOR_PORT=27832`. If the system reserves the port, `start` reports the gateway's bind error (`EADDRINUSE` or `EACCES`) and the same fix applies. On Windows, WSL in mirrored networking mode and Hyper-V reserve port ranges that `netsh int ipv4 show excludedportrange` may not list. A custom port also has to go into the extension's **Local gateway URL**.

**Upgrading from 0.6.0:** the default port was `47831`, which WSL mirrored networking can reserve. After upgrading, run `stitch-orchestrator stop`, then `stitch-orchestrator init --apply` (it starts the gateway on `27831` and rewrites the MCP client configs). In the extension, set **Local gateway URL** to `http://127.0.0.1:27831` and pair again. To keep the old port, set `STITCH_ORCHESTRATOR_PORT=47831` instead.

## Step 2: Install and pair the Chrome extension (once per Chrome profile)

1. Download the extension ZIP and `SHA256SUMS.txt` from the [GitHub release you want to install](https://github.com/tazzat-hub/stitch-orchestrator/releases). For source development, load `apps/extension/` instead. Verify the ZIP checksum before installing:
   ```bash
   sha256sum -c SHA256SUMS.txt --ignore-missing
   ```
2. Unzip the archive, open `chrome://extensions`, enable **Developer mode**, and click **Load unpacked** on the extracted folder.
3. Open (or reload) a Stitch project tab at `https://stitch.google.com/projects/<projectId>`.
4. Click the **Stitch Orchestrator** toolbar icon, expand **Local gateway & pairing**, and click **1-click connect (localhost)**.
5. Chrome automatically opens the local dashboard (`http://127.0.0.1:27831/?approve=pair_...`). Click **Approve pairing** once.

Within ~1.5 seconds the extension connects and stays paired across Chrome and gateway restarts. You can close the extension popup — agents run through the MV3 background coordinator and never require the popup or dashboard to remain open.

*(For CLI-only, headless, or LAN pairing, use `stitch-orchestrator pair` and paste the expiring 12-character code under **Manual pairing code (CLI / LAN)**.)*

## Step 3: Connect your coding agent(s)

### Option A — One-command automatic MCP registration (recommended)

Preview changes first, then apply (creates timestamped backups and preserves existing official Stitch MCP credentials):

```bash
stitch-orchestrator init
stitch-orchestrator init --apply
```

`init --apply` starts the gateway if needed and automatically wires `http://127.0.0.1:27831/mcp` plus your local loopback bearer token into `~/.claude.json`, `~/.codex/config.toml`, and `~/.gemini/config/mcp_config.json` (pass `--client <claude-code|codex|antigravity>` to target one client, or `--use-env-var` to reference `${STITCH_ORCHESTRATOR_TOKEN}` instead).

### Option B — Install orchestration skills & plugins from Marketplace (no ZIP downloads)

Once the repository is public, install the skills directly from the repository's native marketplace catalogs:

- **Claude Code** (`.claude-plugin/marketplace.json`):
  ```bash
  /plugin marketplace add tazzat-hub/stitch-orchestrator
  /plugin install stitch-orchestrator@tazzat-lab-stitch-orchestrator
  ```
- **Antigravity** (`plugins/antigravity/plugin.json`):
  ```bash
  agy plugin install https://github.com/tazzat-hub/stitch-orchestrator/tree/main/plugins/antigravity
  ```
  *(And via 1-click install once listed in the Antigravity Agent Marketplace.)*
- **Codex** (`.agents/plugins/marketplace.json` & `plugins/codex/.codex-plugin/plugin.json`):
  ```bash
  npx codex-marketplace add tazzat-hub/stitch-orchestrator --plugins
  ```

*(Fallback plugin ZIPs are also published on GitHub Releases for air-gapped or pinned offline installs.)*

## Step 4 (recommended): Install the official Stitch CLI

Agents use Google's official Stitch CLI first for inventory, renames and moves, downloads and `DESIGN_V2` generation; the browser path stays available as a fallback.

```bash
npm install -g @google/stitch
stitch login                      # browser sign-in (or set the STITCH_API_KEY environment variable)
stitch status --json              # expect "authenticated": true
```

Run the login in your own terminal; never paste keys into agent chat.

## Step 5: Verify setup and run your first prompt

Run read-only diagnostics:

```bash
stitch-orchestrator doctor
```

You should see Node 24+, `Gateway: ONLINE`, `Browsers: 1 connected`, `Locks: 0 active (0 uncertain)`, and `Stitch CLI: v<version>, authenticated (...)`.

Reload your coding agent and test a safe dry-run first:

- *"Check Stitch Orchestrator status with `doctor_run` and `browser_get_status`."*
- *"Prepare a prompt referencing `@0001` on my Stitch project without submitting."*
- *"Submit a prompt to create a light-mode variant of `@0001`, wait for completion, and reconcile it with `stitch find nodes`."*
- *"Using the Stitch CLI, list the screens on my project and rename `@0001` to `0001 Home | Light`."*

## Updating

Check for newer CLI/gateway versions or apply an update in one step (preserves SQLite state, agent tokens, and browser pairings):

```bash
stitch-orchestrator update          # dry-run check against npm
stitch-orchestrator update --apply  # installs the newest @stitch-orchestrator/cli and restarts the gateway
```

On Windows, `update --apply` needs an installed CLI of 0.2.2 or newer. From an older one, run `npm install -g @stitch-orchestrator/cli@latest`, then `stitch-orchestrator restart`.

`stitch-orchestrator doctor` also displays a non-blocking update notice whenever a newer CLI version is published (disable with `--no-update-check` or `STITCH_ORCHESTRATOR_NO_UPDATE_CHECK=1`).

## Troubleshooting

- **`EDITOR_UNAVAILABLE` right after installing/reloading the extension:** Refresh the already-open Stitch tab once (`Ctrl+R` / `Cmd+R`) so Chrome injects the `document_start` editor bridge.
- **`DRAFT_CONFLICT`:** The Stitch composer already has unsent text. Inspect it in Stitch or authorize `clearExistingDraft: true`.
- **`SUBMISSION_UNCERTAIN`:** Connection dropped during Send. Never retry blindly — check Stitch and `stitch find nodes` (or official `list_screens`), then call `browser_reconcile_job` to close the job and release the project lock.
- **Emergency stop:** Click **Kill switch & unpair** in the extension popup or run `stitch-orchestrator unpair` to revoke all browser credentials immediately.

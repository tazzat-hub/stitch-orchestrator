import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { renderDashboardHtml } from '../apps/gateway/src/dashboard.ts';

const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');
const dirs = 'apps/extension/';
const extensionVersion = JSON.parse(await read(dirs + 'manifest.json')).version;
const gatewayVersion = JSON.parse(await read('package.json')).version;
const output = new URL('site/demos/', root);
const policy = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data:',
  "base-uri 'none'",
  "form-action 'none'"
].join('; ');

function isolate(html) {
  return html.replace('<head>', '<head>\n<meta http-equiv="Content-Security-Policy" content="' + policy + '">')
    .replace(/<a\b[^>]*\bhref="[^"]*"[^>]*>/g, tag => tag.replace(/\s+href="[^"]*"/, ' aria-disabled="true"'))
    .replace('<!doctype html>', '<!doctype html>\n<!-- Generated with node scripts/generate-pages-demos.mjs. -->');
}

function extensionFixture(version) {
  const events = { addListener() {} };
  const first = '12345678901234567890';
  const second = '12345678901234567891';
  const saved = '12345678901234567892';
  const url = id => 'https://stitch.google.com/projects/' + id;
  const projects = new Map([[first, 'Example Stitch project'], [second, 'Onboarding exploration'], [saved, 'Archived concepts']]);
  const tabs = [...projects].slice(0, 2).map(([id, name], i) => ({
    id: i + 1, windowId: 1, url: url(id), title: name, active: i === 0
  }));
  const storage = { stitch_ui_draft_v1: { prompt: 'Use @0101 and @0102 as references for the next screen.' } };
  const refs = ['0101 — Example screen', '0102 — Next screen'];
  const localOnly = { status: 'disabled' };

  function prepare(payload) {
    const chips = [];
    const skipped = [];
    const events = ['Demo preparation uses sample screens.'];
    for (const ref of StitchCore.parse(payload.prompt).filter(token => token.kind === 'mention')) {
      const match = StitchCore.choose(ref, refs.map(label => ({ label })));
      if (match.status !== 'unique') {
        const message = ref.raw + ' does not match a sample screen.';
        if (match.status === 'ambiguous' || payload.missingPolicy === 'strict') {
          return { ok: false, job: { events: [...events, 'STOP: ' + message] }, error: { message } };
        }
        skipped.push(ref.raw);
        events.push('Skipped ' + ref.raw + ' — no match in the sample project');
        continue;
      }
      const id = 'node_example_' + match.option.label.slice(0, 4);
      chips.push({ id, label: match.option.label });
      events.push('Matched ' + ref.raw + ' → ' + match.option.label, 'Verified native chip ' + id);
    }
    events.push('Prepared ' + chips.length + ' native mention(s). Final verification passed.');
    const promptSubmitted = payload.autoSubmit && (!skipped.length || payload.missingPolicy === 'send-literal');
    if (promptSubmitted) events.push('Send clicked in demo only. No prompt was sent to Stitch.');
    if (skipped.length && !promptSubmitted) events.push('Auto-submit held for manual review.');
    return { ok: true, job: { chips, skipped, events, promptSubmitted } };
  }

  return {
    runtime: {
      getManifest: () => ({ version }),
      onMessage: events,
      async sendMessage({ coordinator, payload, projectId }) {
        switch (coordinator) {
          case 'getKnownProjects':
            return { knownProjects: [...projects].map(([projectId, name]) => ({ projectId, name })) };
          case 'rememberProjects':
            return { ok: true };
          case 'getState':
            return { gateway: localOnly };
          case 'prepare':
            return prepare(payload);
          case 'openProject':
            tabs.forEach(tab => { tab.active = false; });
            tabs.push({ id: tabs.length + 1, windowId: 1, url: url(projectId), title: projects.get(projectId), active: true });
            return { ok: true };
          default:
            return { ok: false, error: { message: 'This action requires the installed extension.' } };
        }
      }
    },
    tabs: {
      onCreated: events, onRemoved: events, onUpdated: events, onAttached: events, onActivated: events,
      query: async () => tabs,
      get: async id => tabs.find(tab => tab.id === id),
      async update(id) {
        tabs.forEach(tab => { tab.active = tab.id === id; });
      },
      async sendMessage(id) {
        return { name: tabs.find(tab => tab.id === id)?.title };
      }
    },
    windows: { getAll: async () => [{ id: 1, focused: true }], update: async () => ({ id: 1 }) },
    webNavigation: {
      getAllFrames: async id => [{ frameId: 0, url: tabs.find(tab => tab.id === id)?.url }]
    },
    storage: { local: { get: async () => storage, set: async entries => Object.assign(storage, entries) } }
  };
}

function disableDemoActions(selector) {
  const disable = () => {
    for (const control of document.querySelectorAll(selector)) {
      if (!control.disabled) control.disabled = true;
      control.title = 'Available in the installed product';
    }
  };
  disable();
  new MutationObserver(disable).observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['disabled']
  });
}

function dashboardFixture(gatewayVersion, extensionVersion) {
  const now = Date.now();
  const first = '12345678901234567890';
  const second = '12345678901234567891';
  const projectNames = { [first]: 'Example Stitch project', [second]: 'Onboarding exploration' };
  const gateway = { host: '127.0.0.1', port: 47831, node: 'v24.0.0', version: gatewayVersion };
  const fixtures = {
    '/health': { ok: true, connectedBrowsers: 1, uptimeSec: 185 },
    '/api/v1/doctor': { ok: true, gateway, memoryMb: 82, browser: { connectedCount: 1 } },
    '/api/v1/sessions': { sessions: [{
      sessionId: 'browser_example', extensionVersion, connectedAt: now - 185000,
      capabilities: ['prepare', 'submit', 'observe']
    }] },
    '/api/v1/locks': { locks: [] },
    '/api/v1/pairing/requests': { requests: [] },
    '/api/v1/credentials': { credentials: [
      { id: 'cred_browser_demo', kind: 'browser', label: 'Example Chrome profile' },
      { id: 'cred_agent_demo', kind: 'agent', label: 'Local coding agent' }
    ] },
    '/api/v1/projects': { projects: [
      { projectId: first, name: projectNames[first], jobCount: 2, eventCount: 9 },
      { projectId: second, name: projectNames[second], jobCount: 1, eventCount: 2 }
    ] },
    '/api/v1/jobs': {
      projectNames,
      jobs: [
        { jobId: 'job_example_completed', projectId: first, mode: 'submit', state: 'completed',
          updatedAt: now - 60000, chips: [{ label: '@0101' }, { label: '@0102' }],
          observedNodeIds: ['node_example_0103'], promptSubmitted: true },
        { jobId: 'job_example_prepared', projectId: first, mode: 'prepare', state: 'prepared',
          updatedAt: now - 180000, chips: [{ label: '@0101' }] },
        { jobId: 'job_example_stopped', projectId: second, mode: 'prepare', state: 'failed',
          updatedAt: now - 370000, chips: [],
          error: { code: 'DRAFT_CONFLICT', message: 'Stitch already contains a draft.' } }
      ]
    }
  };

  return async (path, options) => {
    const fixture = Object.hasOwn(fixtures, path) ? fixtures[path] : null;
    const ok = Boolean(fixture) && (!options?.method || options.method === 'GET');
    return {
      ok,
      status: ok ? 200 : 403,
      json: async () => ok ? fixture : { error: { message: 'This action requires a local gateway.' } }
    };
  };
}

const [panel, css, logo, core, model, panelScript] = await Promise.all(
  ['panel.html', 'panel.css', 'icons/logo.svg', 'core.js', 'panel-model.js', 'panel.js'].map(file => read(dirs + file))
);
const logoUrl = 'data:image/svg+xml;base64,' + Buffer.from(logo).toString('base64');
const panelMock = 'const chrome = (' + extensionFixture + ')(' + JSON.stringify(extensionVersion) + ');';
const extensionControls = 'disableDemoActions("#toggleViewMode, #clearStitch, #remoteEnabled, #oneClickPair, #pairGateway, #unpairGateway");';
const demoPanelScript = panelScript.replace(
  'skipped. Check Stitch for confirmation.',
  'skipped. No prompt was sent to Stitch.'
);
const panelScripts = [panelMock, core, model, demoPanelScript, String(disableDemoActions),
  extensionControls, 'document.querySelector("#referenceDetails").open = true;'];
const extension = isolate(panel
  .replace(/<link rel="icon"[^>]*>/, '')
  .replace('<link rel="stylesheet" href="panel.css">', '<style>' + css + '\nheader small{display:none}header h1{margin-right:auto}</style>')
  .replace('src="icons/logo.svg"', 'src="' + logoUrl + '"')
  .replace(/<script src="core.js"><\/script>[\s\S]*?(?=<\/body>)/, () =>
    panelScripts.map(script => '<script>\n' + script + '\n</script>').join('\n')));

const dashboardMocks = [
  'const sessionStorage = { getItem: () => null };',
  'const fetch = (' + dashboardFixture + ')(' + [gatewayVersion, extensionVersion].map(value => JSON.stringify(value)).join(', ') + ');',
  'const EventSource = class { constructor() { queueMicrotask(() => this.onopen?.()); } addEventListener() {} };'
].join('\n');
const dashboard = isolate(renderDashboardHtml(gatewayVersion, { loopbackAutoAuth: true, csrfToken: 'demo' })
  .replace('<script>', '<script>\n' + dashboardMocks)
  .replace("'Live SSE · ' + hostPort", "'Sample data · ' + hostPort")
  .replace("refreshAll();\n\n// Live", [
    String(disableDemoActions),
    'disableDemoActions("#pairBtn, [data-revoke], [data-prj-list], [data-prj-data]");',
    'refreshAll();\n\n// Live'
  ].join('\n')));

await mkdir(output, { recursive: true });
await Promise.all([
  writeFile(new URL('extension.html', output), extension),
  writeFile(new URL('dashboard.html', output), dashboard)
]);

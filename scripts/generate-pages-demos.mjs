import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { renderDashboardHtml } from '../apps/gateway/src/dashboard.ts';
import { dashboardFixture, dashboardScenarios, extensionFixture, extensionScenarios } from './pages-demo-fixtures.mjs';

const root = new URL('../', import.meta.url);
const extensionRoot = new URL('apps/extension/', root);
const output = new URL('site/demos/', root);
const [manifest, gatewayPackage] = await Promise.all(
  [new URL('manifest.json', extensionRoot), new URL('apps/gateway/package.json', root)]
    .map(async file => JSON.parse(await readFile(file, 'utf8')))
);
const policy = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data:',
  "base-uri 'none'",
  "form-action 'none'"
].join('; ');

function replaceRequired(source, match, replacement) {
  if (!source.includes(match)) throw new Error('Demo source changed: expected ' + match);
  return source.replace(match, () => replacement);
}

function serialize(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

function escapeHtml(value) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
}

function script(code) {
  return '<script>\n' + code.replace(/<\/script/gi, '<\\/script') + '\n</script>';
}

function mountScenarioPicker(scenarios) {
  const picker = document.querySelector('#demoScenarioPicker');
  const trigger = picker.querySelector('#demoScenario');
  const menu = picker.querySelector('#demoScenarioMenu');
  const options = [...menu.querySelectorAll('[role="option"]')];
  const requested = new URLSearchParams(location.search).get('scenario');
  const key = Object.hasOwn(scenarios, requested) ? requested : Object.keys(scenarios)[0];
  const selected = options.find(option => option.dataset.scenario === key);
  selected.setAttribute('aria-selected', 'true');
  picker.querySelector('#demoScenarioValue').textContent = scenarios[key].label;

  function close() {
    menu.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
  }

  function open() {
    menu.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    selected.focus();
  }

  trigger.addEventListener('click', () => {
    if (menu.hidden) open();
    else close();
  });
  trigger.addEventListener('keydown', event => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    open();
  });
  menu.addEventListener('keydown', event => {
    const index = options.indexOf(document.activeElement);
    let next;
    switch (event.key) {
      case 'ArrowDown': next = (index + 1) % options.length; break;
      case 'ArrowUp': next = (index - 1 + options.length) % options.length; break;
      case 'Home': next = 0; break;
      case 'End': next = options.length - 1; break;
      default: return;
    }
    event.preventDefault();
    options[next].focus();
  });
  menu.addEventListener('click', event => {
    const option = event.target.closest('[role="option"]');
    if (!option) return;
    if (option === selected) {
      close();
      trigger.focus();
      return;
    }
    location.replace('?scenario=' + encodeURIComponent(option.dataset.scenario));
  });
  picker.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || menu.hidden) return;
    event.preventDefault();
    close();
    trigger.focus();
  });
  picker.addEventListener('focusout', event => {
    if (!picker.contains(event.relatedTarget)) close();
  });
  document.addEventListener('pointerdown', event => {
    if (!picker.contains(event.target)) close();
  });
  return scenarios[key];
}

function disableDemoActions(selector) {
  const disable = () => {
    for (const control of document.querySelectorAll(selector)) {
      if (!control.disabled) {
        control.disabled = true;
        control.title = 'Available in the installed product';
      }
    }
  };
  disable();
  new MutationObserver(disable).observe(document.body, {
    childList: true, subtree: true, attributes: true, attributeFilter: ['disabled']
  });
}

function initializeExtensionDemo(scenario) {
  disableDemoActions('#toggleViewMode, #clearStitch, #retry, #remoteEnabled, #oneClickPair, #pairGateway, #unpairGateway');
  document.querySelector('#referenceDetails').open = true;
  if (scenario.gateway) document.querySelector('#gatewayDetails').open = true;
  if (scenario.closed) {
    const menu = document.querySelector('#projectMenu');
    const observer = new MutationObserver(selectSavedProject);
    function selectSavedProject() {
      if (!menu.querySelector('[data-value^="closed:"]')) return;
      observer.disconnect();
      setTimeout(() => menu.querySelector('[data-value^="closed:"]')?.click(), 0);
    }
    observer.observe(menu, { childList: true });
    selectSavedProject();
  }
  if (!scenario.start) return;
  const prepare = document.querySelector('#prepare');
  const observer = new MutationObserver(start);
  function start() {
    if (prepare.disabled) return;
    observer.disconnect();
    prepare.click();
  }
  observer.observe(prepare, { attributes: true, attributeFilter: ['disabled'] });
  start();
}

function addDemoChrome(html, scenarios, label, setup, dropdownStyles = '') {
  const options = Object.entries(scenarios).map(([key, scenario]) =>
    '<button class="select-option" type="button" role="option" aria-selected="false" tabindex="-1" data-scenario="' +
    escapeHtml(key) + '"><span class="select-option-title">' + escapeHtml(scenario.label) + '</span></button>').join('\n');
  const picker = '<div class="demo-bar"><label id="demoScenarioLabel" for="demoScenario">' + escapeHtml(label) + '</label>' +
    '<div id="demoScenarioPicker" class="custom-select">' +
    '<button id="demoScenario" class="select-trigger" type="button" role="combobox" aria-haspopup="listbox" ' +
    'aria-expanded="false" aria-controls="demoScenarioMenu" aria-labelledby="demoScenarioLabel demoScenarioValue">' +
    '<span id="demoScenarioValue" class="select-trigger-text"></span>' +
    '<svg class="select-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>' +
    '</button><div id="demoScenarioMenu" class="select-menu" role="listbox" aria-labelledby="demoScenarioLabel" hidden>' +
    options + '</div></div></div>';
  const styles = '<style>\n' + dropdownStyles +
    '.demo-bar { display:flex; align-items:center; flex-wrap:wrap; gap:8px; margin:0 0 12px; ' +
    'padding:8px 12px; border:1px solid var(--border); border-radius:12px; background:var(--surface); color:var(--text); }\n' +
    '.demo-bar label { font-size:12px; font-weight:600; }\n' +
    '.demo-bar .custom-select { flex:1 1 180px; }\n' +
    '.demo-bar .custom-select:focus-within { z-index:61; }\n' +
    '.demo-bar .select-option-title { white-space:normal; }\n</style>';
  const controls = 'const demoScenario = (' + mountScenarioPicker + ')(' + serialize(scenarios) + ');\n' +
    String(disableDemoActions) + '\n' + setup;

  html = replaceRequired(html, '<head>', '<head>\n<meta http-equiv="Content-Security-Policy" content="' + policy + '">');
  html = replaceRequired(html, '</head>', styles + '\n</head>');
  html = replaceRequired(html, '<body>', '<body>\n' + picker + '\n' + script(controls));
  return html
    .replace(/<a\b[^>]*\bhref="[^"]*"[^>]*>/g, tag => tag.replace(/\s+href="[^"]*"/, ' aria-disabled="true"'))
    .replace('<!doctype html>', '<!doctype html>\n<!-- Generated with node scripts/generate-pages-demos.mjs. -->');
}

async function replaceAssets(source, pattern, render) {
  const matches = [...source.matchAll(pattern)];
  for (const [tag, path] of matches) {
    const file = new URL(path, extensionRoot);
    if (!file.href.startsWith(extensionRoot.href)) throw new Error('Demo asset must be inside the extension: ' + path);
    source = replaceRequired(source, tag, await render(tag, file));
  }
  return source;
}

let panel = await readFile(new URL('panel.html', extensionRoot), 'utf8');
panel = panel.replace(/<link rel="icon"[^>]*>/g, '');
panel = await replaceAssets(panel, /<link rel="stylesheet" href="([^"]+)">/g,
  async (_tag, file) => '<style>\n' + await readFile(file, 'utf8') + '\n</style>');
panel = await replaceAssets(panel, /<img\b[^>]*\bsrc="([^"]+)"[^>]*>/g, async (tag, file) => {
  const types = { '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp' };
  const type = types[file.pathname.match(/\.[^.]+$/)?.[0]];
  if (!type) throw new Error('Unsupported demo image type: ' + file.pathname);
  const image = 'data:' + type + ';base64,' + (await readFile(file)).toString('base64');
  return tag.replace(/\bsrc="[^"]+"/, 'src="' + image + '"');
});
panel = await replaceAssets(panel, /<script src="([^"]+)"><\/script>/g, async (_tag, file) =>
  script((await readFile(file, 'utf8')).replaceAll('skipped. Check Stitch for confirmation.', 'skipped. No prompt was sent to Stitch.')));
const extension = addDemoChrome(panel, extensionScenarios, 'Extension scenario',
  'const chrome = (' + extensionFixture + ')(' + serialize(manifest.version) + ', demoScenario);');
const extensionHtml = replaceRequired(extension, '</body>', script('(' + initializeExtensionDemo + ')(demoScenario);') + '\n</body>');

let dashboard = renderDashboardHtml(gatewayPackage.version, { loopbackAutoAuth: true, csrfToken: 'demo' });
dashboard = dashboard.replace("'Live SSE · ' + hostPort", "'Sample data · ' + hostPort");
dashboard = addDemoChrome(dashboard, dashboardScenarios, 'Dashboard scenario', [
  'const sessionStorage = { getItem: () => null };',
  'const fetch = (' + dashboardFixture + ')(' + [gatewayPackage.version, manifest.version, process.version].map(serialize).join(', ') + ', demoScenario);',
  'const EventSource = class { constructor() { queueMicrotask(() => this.onopen?.()); } addEventListener() {} };'
].join('\n'), ':root { --low:var(--surface-low); --strong:var(--border-strong); }\n' +
  await readFile(new URL('dropdown.css', extensionRoot), 'utf8'));
const dashboardHtml = replaceRequired(dashboard, '</body>', script(
  'disableDemoActions("#pairBtn, [data-revoke], [data-prj-list], [data-prj-data], #tokenInput, #saveTokenBtn");'
) + '\n</body>');

await mkdir(output, { recursive: true });
await Promise.all([
  writeFile(new URL('extension.html', output), extensionHtml),
  writeFile(new URL('dashboard.html', output), dashboardHtml)
]);

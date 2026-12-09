const { test } = require('node:test');
const assert = require('node:assert/strict');
const model = require('../panel-model.js');
const core = require('../core.js');
const { createCoordinator, STORAGE_KEY } = require('../coordinator.js');

function createHarness({ tabs: initialTabs, prepareBehavior, storageFail = false } = {}) {
  const tabs = initialTabs || [
    { id: 11, windowId: 1, url: 'https://stitch.google.com/projects/demo1', title: 'Stitch - Projects', active: true }
  ];
  const store = {};
  const calls = [];
  const emitted = [];
  let nextTabId = 100;

  const chrome = {
    storage: {
      local: {
        async get(key) { return { [key]: store[key] }; },
        async set(obj) {
          if (storageFail) throw new Error('Quota exceeded');
          Object.assign(store, structuredClone(obj));
        }
      }
    },
    tabs: {
      async query() { return [...tabs]; },
      async get(id) {
        const t = tabs.find(x => x.id === id);
        if (!t) throw new Error('Tab closed');
        return t;
      },
      async create({ url, active }) {
        calls.push(['create', url, active]);
        const created = { id: ++nextTabId, windowId: 1, url, title: 'Stitch - Projects', active: !!active };
        tabs.push(created);
        return created;
      },
      async update(id, props) {
        calls.push(['activate', id, props]);
        return tabs.find(x => x.id === id);
      },
      async sendMessage(tabId, msg, opts) {
        calls.push([msg.stitch, tabId, opts, msg]);
        if (msg.stitch === 'projectInfo') return { name: 'Demo Workspace' };
        if (msg.stitch === 'probe') return { count: 1, active: false };
        if (msg.stitch === 'observeSnapshot') return { ts: 100, url: `https://stitch.google.com/projects/demo1`, editorEmpty: false, nodeIds: ['node_1'] };
        if (msg.stitch === 'clear') return { ok: true, events: ['Draft text and native references cleared; attachments unchanged.'] };
        if (msg.stitch === 'cancel') return { ok: true };
        if (msg.stitch === 'prepare') {
          if (prepareBehavior) return prepareBehavior(tabId, msg, opts);
          return {
            ok: true,
            chips: [{ id: 'node_1', label: '0001 Overview' }],
            skipped: [],
            submissionRequested: msg.autoSubmit === true,
            events: ['Prepared 1 native mention(s). Final verification passed.']
          };
        }
        return { active: false, events: [] };
      }
    },
    webNavigation: {
      async getAllFrames({ tabId }) {
        const tab = tabs.find(t => t.id === tabId);
        if (!tab) return [];
        const path = new URL(tab.url).pathname;
        return [{ url: `https://app-companion-430619.appspot.com${path}`, documentId: `doc-${tabId}` }];
      }
    },
    windows: {
      async update(id, props) { calls.push(['focus', id, props]); }
    }
  };

  const coordinator = createCoordinator({
    chrome,
    model,
    core,
    onEvent: e => emitted.push(e)
  });

  return { coordinator, chrome, tabs, store, calls, emitted };
}

test('A1: remote prepare works with popup closed and returns verified chips', async () => {
  const h = createHarness();
  const res = await h.coordinator.runPrepare({
    source: 'remote',
    projectId: 'demo1',
    prompt: 'Update @0001 layout.\nKeep header.',
    autoSubmit: false,
    commandId: 'cmd-1'
  });
  assert.equal(res.ok, true);
  assert.equal(res.job.state, 'prepared');
  assert.equal(res.job.promptSubmitted, false);
  assert.equal(res.job.chips.length, 1);
  // Deduplicates identical commandId
  const dup = await h.coordinator.runPrepare({
    source: 'remote',
    projectId: 'demo1',
    prompt: 'Update @0001 layout.\nKeep header.',
    commandId: 'cmd-1'
  });
  assert.equal(dup.deduplicated, true);
  assert.equal(dup.job.jobId, res.job.jobId);
});

test('A2: opens missing Stitch tab and deduplicates concurrent opens', async () => {
  const h = createHarness({ tabs: [] });
  const [a, b] = await Promise.all([
    h.coordinator.openOrReuseProject({ projectId: 'fresh123', openIfMissing: true }),
    h.coordinator.openOrReuseProject({ projectId: 'fresh123', openIfMissing: true })
  ]);
  assert.equal(a.tabId, b.tabId);
  assert.equal(h.calls.filter(c => c[0] === 'create').length, 1);
  assert.equal(h.calls.find(c => c[0] === 'create')[1], 'https://stitch.google.com/projects/fresh123');
});

test('A3: multiple duplicate project tabs fail closed with AMBIGUOUS_TARGET unless tabId provided', async () => {
  const h = createHarness({
    tabs: [
      { id: 11, windowId: 1, url: 'https://stitch.google.com/projects/demo1', active: true },
      { id: 12, windowId: 2, url: 'https://stitch.google.com/projects/demo1', active: false }
    ]
  });
  const res = await h.coordinator.runPrepare({ source: 'remote', projectId: 'demo1', prompt: 'Check @0001' });
  assert.equal(res.ok, false);
  assert.equal(res.error.code, 'AMBIGUOUS_TARGET');

  const ok = await h.coordinator.runPrepare({ source: 'remote', projectId: 'demo1', tabId: 12, prompt: 'Check @0001' });
  assert.equal(ok.ok, true);
  assert.equal(ok.job.tabId, 12);
});

test('A4: focusMode never skips tab activation and window focus', async () => {
  const h = createHarness();
  const res = await h.coordinator.runPrepare({
    source: 'remote',
    projectId: 'demo1',
    prompt: 'Background test',
    focusMode: 'never'
  });
  assert.equal(res.ok, true);
  assert.equal(h.calls.some(c => c[0] === 'activate' || c[0] === 'focus'), false);
});

test('A8: conflicting manual and remote operations on same project are blocked by shared lock', async () => {
  let release;
  const h = createHarness({
    prepareBehavior: async () => {
      await new Promise(r => { release = r; });
      return { ok: true, chips: [], skipped: [], submissionRequested: false, events: [] };
    }
  });
  const first = h.coordinator.runPrepare({ source: 'remote', projectId: 'demo1', prompt: 'Remote job' });
  await new Promise(r => setTimeout(r, 15));
  const conflict = await h.coordinator.runPrepare({ source: 'manual', projectId: 'demo1', prompt: 'Manual job' });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.error.code, 'PROJECT_LOCKED');
  release();
  const done = await first;
  assert.equal(done.ok, true);
});

test('Crash-around-Send: transport error after send_intent_recorded marks submission_uncertain and preserves lock', async () => {
  const h = createHarness({
    prepareBehavior: async () => { throw new Error('Message channel closed'); }
  });
  const res = await h.coordinator.runPrepare({
    source: 'remote',
    projectId: 'demo1',
    prompt: 'Submit once',
    autoSubmit: true
  });
  assert.equal(res.ok, false);
  assert.equal(res.job.state, 'submission_uncertain');
  assert.equal(res.job.sideEffectStatus, 'possible');
  assert.equal(res.job.safeToRetry, false);

  // Subsequent attempt must remain blocked until explicit resolution
  const blocked = await h.coordinator.runPrepare({
    source: 'remote',
    projectId: 'demo1',
    prompt: 'Retry attempt',
    autoSubmit: true
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error.code, 'SUBMISSION_UNCERTAIN');

  // Rehydrating in a fresh coordinator instance preserves the uncertain lock!
  const reloaded = createCoordinator({ chrome: h.chrome, model, core });
  const stillBlocked = await reloaded.runPrepare({
    source: 'manual',
    projectId: 'demo1',
    prompt: 'After restart'
  });
  assert.equal(stillBlocked.ok, false);
  assert.equal(stillBlocked.error.code, 'SUBMISSION_UNCERTAIN');

  // Explicit audited resolution releases the lock
  const resolved = await reloaded.resolveUncertainLock('demo1', 'Verified manually in Stitch');
  assert.equal(resolved.released, true);
});

test('Storage failure before Send fails closed without dispatching prepare', async () => {
  const h = createHarness({ storageFail: true });
  const res = await h.coordinator.runPrepare({
    source: 'remote',
    projectId: 'demo1',
    prompt: 'Must not send without durable intent',
    autoSubmit: true
  });
  assert.equal(res.ok, false);
  assert.equal(res.error.code, 'STORAGE_UNAVAILABLE');
  assert.equal(h.calls.some(c => c[0] === 'prepare'), false);
});

test('Invalid project IDs fail closed without opening arbitrary URLs', async () => {
  const h = createHarness({ tabs: [] });
  const res = await h.coordinator.runPrepare({
    source: 'remote',
    projectId: '../evil?x=1',
    prompt: 'Test'
  });
  assert.equal(res.ok, false);
  assert.equal(h.calls.some(c => c[0] === 'create'), false);
});

test('Post-send observation loop emits generation_started and generation_observed with new node IDs', async () => {
  const observer = require('../observer.js');
  const snapshots = [
    // Baseline before Send
    { ts: 1, url: 'https://stitch.google.com/projects/demo1', hidden: false, editorPresent: true, editorEmpty: false, stopVisible: false, busyVisible: false, quotaDetected: false, errorDetected: false, clarifyingQuestions: false, nodeIds: ['node_1001'], nodeCount: 1 },
    // Immediate after Send
    { ts: 2, url: 'https://stitch.google.com/projects/demo1', hidden: false, editorPresent: true, editorEmpty: true, stopVisible: true, busyVisible: false, quotaDetected: false, errorDetected: false, clarifyingQuestions: false, nodeIds: ['node_1001'], nodeCount: 1 },
    // Poll 1: actively generating
    { ts: 3, url: 'https://stitch.google.com/projects/demo1', hidden: false, editorPresent: true, editorEmpty: true, stopVisible: true, busyVisible: false, quotaDetected: false, errorDetected: false, clarifyingQuestions: false, nodeIds: ['node_1001'], nodeCount: 1 },
    // Poll 2: finished + new screen node_1003 appeared
    { ts: 4, url: 'https://stitch.google.com/projects/demo1', hidden: false, editorPresent: true, editorEmpty: true, stopVisible: false, busyVisible: false, quotaDetected: false, errorDetected: false, clarifyingQuestions: false, nodeIds: ['node_1001', 'node_1003'], nodeCount: 2 }
  ];
  let snapIdx = 0;
  const h = createHarness();
  const origSend = h.chrome.tabs.sendMessage;
  h.chrome.tabs.sendMessage = async (tabId, msg, opts) => {
    if (msg.stitch === 'observeSnapshot') {
      return snapshots[Math.min(snapIdx++, snapshots.length - 1)];
    }
    return origSend(tabId, msg, opts);
  };
  const emitted = [];
  const coord = createCoordinator({
    chrome: h.chrome,
    model,
    core,
    observer,
    observeIntervalMs: 15,
    onEvent: e => emitted.push(e)
  });

  const res = await coord.runPrepare({
    source: 'remote',
    projectId: 'demo1',
    prompt: 'Design @0001 in light mode',
    autoSubmit: true
  });
  assert.equal(res.ok, true);
  assert.equal(res.job.state, 'send_dispatched');

  await new Promise(r => setTimeout(r, 90));
  const types = emitted.map(e => e.type);
  assert.ok(types.includes('generation_started'), `expected generation_started in ${types.join(',')}`);
  assert.ok(types.includes('generation_observed'), `expected generation_observed in ${types.join(',')}`);
  const obsEvent = emitted.find(e => e.type === 'generation_observed');
  assert.deepEqual(obsEvent.observedNodeIds, ['node_1003']);
});

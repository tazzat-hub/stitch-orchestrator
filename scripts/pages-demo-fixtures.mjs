export const extensionScenarios = {
  ready: { label: 'Ready to prepare' },
  'no-projects': { label: 'No Stitch projects', empty: true },
  'saved-project': { label: 'Saved project, tab closed', closed: true },
  preparing: { label: 'Preparing and verifying', start: true, slow: true },
  prepared: { label: 'Prepared for manual review', start: true },
  'missing-reference': { label: 'Missing reference, review required', start: true, missing: true, autoSubmit: true },
  'strict-matching': { label: 'Strict matching stops preparation', start: true, missing: true, strict: true },
  sent: { label: 'Auto-submit dispatched', start: true, autoSubmit: true },
  'draft-conflict': { label: 'Existing draft blocks preparation', start: true, conflict: true },
  uncertain: { label: 'Submission outcome uncertain', gateway: 'connected', uncertain: true },
  connected: { label: 'Paired gateway connected', gateway: 'connected' },
  disconnected: { label: 'Paired gateway offline', gateway: 'disconnected' }
};

export const dashboardScenarios = {
  overview: { label: 'Connected overview' },
  'first-run': { label: 'First run, no paired browser', disconnected: true, empty: true },
  pairing: { label: 'Pairing request awaiting approval', disconnected: true, empty: true, pairing: true },
  running: { label: 'Generation in progress', running: true },
  recovery: { label: 'Uncertain submission and project lock', recovery: true },
  disconnected: { label: 'Browser disconnected, history available', disconnected: true },
  offline: { label: 'Gateway offline', offline: true }
};

export function extensionFixture(version, scenario) {
  const noopEvent = { addListener() {} };
  const messageListeners = [];
  const dispatch = stitchCoordinatorEvent => {
    for (const listener of messageListeners) listener({ stitchCoordinatorEvent });
  };
  const first = '12345678901234567890';
  const second = '12345678901234567891';
  const saved = '12345678901234567892';
  const url = id => 'https://stitch.google.com/projects/' + id;
  const entries = [[first, 'Example Stitch project'], [second, 'Onboarding exploration'], [saved, 'Archived concepts']];
  const projects = new Map(scenario.empty ? [] : scenario.closed ? [entries[2]] : entries);
  const tabs = scenario.empty || scenario.closed ? [] : entries.slice(0, 2).map(([id, name], i) => ({
    id: i + 1, windowId: 1, url: url(id), title: name, active: i === 0
  }));
  const draft = {
    prompt: scenario.empty ? '' : 'Use @0101 and ' + (scenario.missing ? '@0999' : '@0102') + ' as references for the next screen.',
    autoSubmit: Boolean(scenario.autoSubmit),
    missingPolicy: scenario.strict ? 'strict' : 'keep-literal'
  };
  const storage = { stitch_ui_draft_v1: draft };
  const refs = ['0101 — Example screen', '0102 — Next screen'].map(label => ({ label }));
  const gateway = scenario.gateway
    ? { status: scenario.gateway, paired: true, remoteEnabled: true, browserSessionId: 'browser_example' }
    : { status: 'disabled' };

  let finishSamplePreparation;
  function simulatePreparation(payload) {
    if (scenario.conflict && !payload.clearFirst) {
      const message = 'Stitch already contains a draft. Clear it manually before preparing a new prompt.';
      return { ok: false, job: { events: ['STOP: ' + message] }, error: { message } };
    }

    const chips = [];
    const skipped = [];
    const events = ['Demo preparation uses sample screens.'];
    for (const ref of StitchCore.parse(payload.prompt).filter(token => token.kind === 'mention')) {
      const match = StitchCore.choose(ref, refs);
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

  function prepare(payload) {
    if (!scenario.slow) return simulatePreparation(payload);
    dispatch({
      type: 'job_accepted', jobId: 'job_example_preparing', source: 'manual', state: 'verifying',
      events: ['Demo preparation uses sample screens.', 'Matched @0101 → ' + refs[0].label,
        'Verified native chip node_example_0101']
    });
    return new Promise(resolve => {
      const finish = cancelled => {
        clearTimeout(timer);
        finishSamplePreparation = undefined;
        resolve(cancelled
          ? { ok: false, job: { events: ['STOP: Sample preparation cancelled.'] }, error: { message: 'Sample preparation cancelled.' } }
          : simulatePreparation(payload));
      };
      const timer = setTimeout(() => finish(false), 8000);
      finishSamplePreparation = finish;
    });
  }

  return {
    runtime: {
      getManifest: () => ({ version }),
      onMessage: { addListener: listener => messageListeners.push(listener) },
      async sendMessage({ coordinator, payload, projectId }) {
        switch (coordinator) {
          case 'getKnownProjects':
            return { knownProjects: [...projects].map(([projectId, name]) => ({ projectId, name })) };
          case 'rememberProjects':
            return { ok: true };
          case 'getState':
            if (scenario.uncertain) {
              setTimeout(() => dispatch({
                jobId: 'job_example_uncertain', source: 'remote', state: 'submission_uncertain',
                events: ['STOP: The connection dropped at Send. Check the Stitch canvas before retrying.']
              }), 0);
            }
            return { gateway };
          case 'prepare':
            return prepare(payload);
          case 'cancel':
            setTimeout(() => finishSamplePreparation?.(true), 0);
            return { ok: true };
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
      onCreated: noopEvent, onRemoved: noopEvent, onUpdated: noopEvent, onAttached: noopEvent, onActivated: noopEvent,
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

export function dashboardFixture(gatewayVersion, extensionVersion, nodeVersion, scenario) {
  const now = Date.now();
  const first = '12345678901234567890';
  const second = '12345678901234567891';
  const projectNames = { [first]: 'Example Stitch project', [second]: 'Onboarding exploration' };
  const gateway = { host: '127.0.0.1', port: 47831, node: nodeVersion, version: gatewayVersion };
  const session = {
    sessionId: 'browser_example', extensionVersion, connectedAt: now - 185000,
    capabilities: ['prepare', 'submit', 'observe']
  };
  const credentials = [
    { id: 'cred_browser_demo', kind: 'browser', label: 'Example Chrome profile' },
    { id: 'cred_agent_demo', kind: 'agent', label: 'Local coding agent' }
  ];
  let sessions = scenario.disconnected ? [] : [session];
  let activeCredentials = scenario.empty ? [] : credentials;
  let requests = scenario.pairing ? [{
    requestId: 'pair_example', extensionId: 'example-extension', extensionVersion, expiresAt: now + 300000
  }] : [];

  const jobs = scenario.empty ? [] : [
    { jobId: 'job_example_completed', projectId: first, mode: 'submit', state: 'completed',
      updatedAt: now - 60000, chips: [{ label: '@0101' }, { label: '@0102' }],
      observedNodeIds: ['node_example_0103'], promptSubmitted: true },
    { jobId: 'job_example_prepared', projectId: first, mode: 'prepare', state: 'prepared',
      updatedAt: now - 180000, chips: [{ label: '@0101' }] },
    { jobId: 'job_example_stopped', projectId: second, mode: 'prepare', state: 'failed',
      updatedAt: now - 370000, chips: [], error: { code: 'DRAFT_CONFLICT', message: 'Stitch already contains a draft.' } }
  ];
  const locks = [];
  if (scenario.running || scenario.recovery) {
    const state = scenario.running ? 'generating' : 'submission_uncertain';
    const reason = scenario.running ? 'Generation in progress' : 'Connection lost at Send. Check the Stitch canvas before retrying.';
    const jobId = 'job_example_' + state;
    locks.push({ projectId: first, owner: jobId, uncertain: Boolean(scenario.recovery), reason });
    jobs.unshift({
      jobId, projectId: first, mode: 'submit', state, updatedAt: now - 10000,
      traceId: 'trace_example_' + state, chips: [{ label: '@0101' }],
      ...(scenario.recovery
        ? { error: { code: 'SUBMISSION_UNCERTAIN', message: reason } }
        : { promptSubmitted: true, events: ['Stitch accepted the sample prompt and generation started.'] })
    });
  }

  const projects = scenario.empty ? [] : Object.entries(projectNames).map(([projectId, name], i) => ({
    projectId, name, jobCount: jobs.filter(job => job.projectId === projectId).length, eventCount: i === 0 ? 9 : 2,
    locked: locks.some(lock => lock.projectId === projectId),
    activeJobs: scenario.running && projectId === first ? 1 : 0
  }));
  const routes = {
    '/health': () => ({ ok: Boolean(sessions.length), connectedBrowsers: sessions.length, uptimeSec: 185 }),
    '/api/v1/doctor': () => ({ ok: Boolean(sessions.length), gateway, memoryMb: 82, browser: { connectedCount: sessions.length } }),
    '/api/v1/sessions': () => ({ sessions }),
    '/api/v1/locks': () => ({ locks }),
    '/api/v1/pairing/requests': () => ({ requests }),
    '/api/v1/credentials': () => ({ credentials: activeCredentials }),
    '/api/v1/projects': () => ({ projects }),
    '/api/v1/jobs': () => ({ projectNames: scenario.empty ? {} : projectNames, jobs })
  };

  function response(status, data) {
    return { ok: status === 200, status, json: async () => data };
  }

  return async (path, options) => {
    if (scenario.offline) throw new Error('Sample gateway is offline.');
    if (options?.method === 'POST' && requests.length) {
      const prefix = '/api/v1/pairing/requests/pair_example/';
      if (path === prefix + 'approve' || path === prefix + 'reject') {
        requests = [];
        if (path.endsWith('/approve')) {
          sessions = [session];
          activeCredentials = credentials;
        }
        return response(200, { ok: true });
      }
    }
    if ((!options?.method || options.method === 'GET') && Object.hasOwn(routes, path)) {
      return response(200, routes[path]());
    }
    return response(403, { error: { message: 'This action requires a local gateway.' } });
  };
}

(() => {
  // MV3 background execution coordinator.
  // Owns project locking, durable checkpoints, tab opening/verification,
  // and execution for both manual popup requests and remote gateway commands.
  const STORAGE_KEY = 'stitch_coordinator_state_v1';
  const KNOWN_PROJECTS_KEY = 'stitch_known_projects_v1';
  const PROJECT_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
  const STITCH_ORIGIN = 'https://stitch.google.com';

  function createCoordinator(deps = {}) {
    const chromeApi = deps.chrome || globalThis.chrome;
    const model = deps.model || globalThis.StitchPanelModel;
    const core = deps.core || globalThis.StitchCore;
    const observer = deps.observer || globalThis.StitchObserver;
    const now = deps.now || (() => Date.now());
    const emit = deps.onEvent || (() => {});
    const observeIntervalMs = deps.observeIntervalMs ?? 2000;

    // Active per-project locks: projectId -> { jobId, source, owner, startedAt, uncertain }
    const locks = new Map();
    // Deduplicate concurrent tab opens per projectId
    const openingTabs = new Map();
    // Deduplicate remote commands by commandId
    const commandJobs = new Map();
    // In-memory job records (mirrored to chrome.storage.local)
    const jobs = new Map();
    // Active poll timers by jobId
    const timers = new Map();
    // Active post-send observation loops by jobId
    const observers = new Map();
    let hydrated = false;

    function projectPathFor(projectId) {
      if (typeof projectId !== 'string' || !PROJECT_ID_RE.test(projectId)) {
        const err = new Error('Invalid Stitch project identifier.');
        err.code = 'PROJECT_NOT_FOUND';
        throw err;
      }
      return `/projects/${projectId}`;
    }

    function projectIdFromPath(path) {
      if (typeof path !== 'string') return null;
      const m = /^\/projects\/([^/]+)\/?$/.exec(path);
      return m ? m[1] : null;
    }

    function structuredError(code, category, message, extra = {}) {
      return {
        code,
        category,
        message,
        recoverable: extra.recoverable ?? true,
        retryable: extra.retryable ?? false,
        requiresUserAction: extra.requiresUserAction ?? false,
        safeToRetry: extra.safeToRetry ?? false,
        sideEffectStatus: extra.sideEffectStatus ?? 'none',
        suggestedActions: extra.suggestedActions ?? [],
        ...extra
      };
    }

    async function persist() {
      if (!chromeApi?.storage?.local?.set) return;
      const snapshot = {
        schemaVersion: 1,
        updatedAt: now(),
        locks: [...locks.entries()].map(([projectId, lock]) => ({ projectId, ...lock })),
        jobs: [...jobs.values()].slice(-50)
      };
      try {
        await chromeApi.storage.local.set({ [STORAGE_KEY]: snapshot });
      } catch {
        // Storage failure is surfaced when persisting critical send intent.
      }
    }

    async function persistCritical() {
      if (!chromeApi?.storage?.local?.set) return;
      const snapshot = {
        schemaVersion: 1,
        updatedAt: now(),
        locks: [...locks.entries()].map(([projectId, lock]) => ({ projectId, ...lock })),
        jobs: [...jobs.values()].slice(-50)
      };
      try {
        await chromeApi.storage.local.set({ [STORAGE_KEY]: snapshot });
      } catch (e) {
        const err = new Error('Failed to persist execution checkpoint: ' + (e?.message || e));
        err.code = 'STORAGE_UNAVAILABLE';
        throw err;
      }
    }

    async function hydrate() {
      if (hydrated) return;
      hydrated = true;
      if (!chromeApi?.storage?.local?.get) return;
      try {
        const data = await chromeApi.storage.local.get(STORAGE_KEY);
        const saved = data?.[STORAGE_KEY];
        if (!saved || typeof saved !== 'object') return;
        for (const job of saved.jobs || []) {
          // Crash recovery: if SW died inside send_intent_recorded or send_dispatched, mark uncertain and keep lock!
          if (job.state === 'send_intent_recorded' || job.state === 'send_dispatched') {
            job.state = 'submission_uncertain';
            job.sideEffectStatus = 'possible';
            job.promptSubmitted = null;
            job.safeToRetry = false;
            job.error = structuredError(
              'SUBMISSION_UNCERTAIN',
              'execution',
              'Service worker restarted during Send dispatch. Reconcile Stitch before retrying; never resend automatically.',
              { sideEffectStatus: 'possible', safeToRetry: false, requiresUserAction: true }
            );
            locks.set(job.projectId, {
              jobId: job.jobId,
              source: job.source,
              uncertain: true,
              startedAt: job.createdAt
            });
          } else if (['accepted', 'preflight', 'preparing', 'verifying'].includes(job.state)) {
            job.state = 'failed';
            job.sideEffectStatus = 'none';
            job.promptSubmitted = false;
            job.safeToRetry = false;
            job.error = structuredError(
              'RECOVERY_REQUIRED',
              'recovery',
              'Service worker restarted before Send. Inspect Stitch draft before retrying.',
              { sideEffectStatus: 'none', safeToRetry: false, requiresUserAction: true }
            );
          }
          jobs.set(job.jobId, job);
        }
        for (const lock of saved.locks || []) {
          if (lock.uncertain && !locks.has(lock.projectId)) {
            locks.set(lock.projectId, {
              jobId: lock.jobId,
              source: lock.source,
              uncertain: true,
              startedAt: lock.startedAt
            });
          }
        }
        await persist();
      } catch {
        // Ignore corrupt read during hydration; fail closed on next mutation.
      }
    }

    function pushJobEvent(job, type, payload = {}) {
      job.seq = (job.seq || 0) + 1;
      job.updatedAt = now();
      const event = {
        jobId: job.jobId,
        projectId: job.projectId,
        seq: job.seq,
        type,
        state: job.state,
        ts: job.updatedAt,
        ...payload
      };
      job.eventHistory = job.eventHistory || [];
      job.eventHistory.push(event);
      if (job.eventHistory.length > 200) job.eventHistory.shift();
      emit(event);
      return event;
    }

    function destination(tabId, frame) {
      return {
        tabId,
        options: frame.documentId ? { documentId: frame.documentId } : { frameId: frame.frameId }
      };
    }

    function sendToFrame(dest, action, data = {}) {
      return chromeApi.tabs.sendMessage(dest.tabId, { stitch: action, ...data }, dest.options);
    }

    async function framesFor(tabId, projectPath) {
      const frames = await chromeApi.webNavigation.getAllFrames({ tabId });
      return (frames || []).filter(
        f => model.frameMatches(f.url, projectPath) && (!f.documentLifecycle || f.documentLifecycle === 'active')
      );
    }

    async function ensureInjected(tabId) {
      if (!chromeApi?.scripting?.executeScript || !Number.isInteger(tabId)) return false;
      try {
        await chromeApi.scripting.executeScript({
          target: { tabId, allFrames: true },
          world: 'MAIN',
          files: ['editor-bridge.js']
        });
        await chromeApi.scripting.executeScript({
          target: { tabId, allFrames: true },
          files: ['core.js', 'observer.js', 'content.js']
        });
        return true;
      } catch {
        return false;
      }
    }

    async function getProjectName(tabId, projectPath) {
      const readOnce = async () => {
        const frames = await framesFor(tabId, projectPath);
        let responded = false;
        const names = await Promise.all(
          frames.map(async f => {
            try {
              const res = await sendToFrame(destination(tabId, f), 'projectInfo');
              responded = true;
              return res?.name || null;
            } catch {
              return null;
            }
          })
        );
        const unique = [...new Set(names.filter(Boolean))];
        return { responded, name: unique.length === 1 ? unique[0] : null };
      };
      try {
        const first = await readOnce();
        if (first.name) return first.name;
        if (await ensureInjected(tabId)) {
          const second = await readOnce();
          return second.name;
        }
        return null;
      } catch {
        return null;
      }
    }

    async function listProjects({ includeNames = true } = {}) {
      const tabs = await chromeApi.tabs.query({ url: `${STITCH_ORIGIN}/projects/*` });
      const items = model.projects(tabs).map(p => ({
        ...p,
        projectId: projectIdFromPath(p.path)
      }));
      if (!includeNames) return items;
      return Promise.all(
        items.map(async p => ({
          ...p,
          name: await getProjectName(p.tabId, p.path)
        }))
      );
    }

    async function assertTab(tabId, projectPath) {
      let tab;
      try {
        tab = await chromeApi.tabs.get(tabId);
      } catch {
        const err = new Error('Target Stitch tab was closed.');
        err.code = 'TAB_CLOSED';
        throw err;
      }
      if (model.projectPath(tab.url) !== projectPath) {
        const err = new Error('Selected tab changed projects. Refresh and select the intended project.');
        err.code = 'TARGET_CHANGED';
        throw err;
      }
      return tab;
    }

    async function findEditorTarget(tabId, projectPath) {
      const tab = await assertTab(tabId, projectPath);
      const scan = async () => {
        const frames = await framesFor(tab.id, projectPath);
        const found = [];
        let anyResponded = false;
        for (const f of frames) {
          try {
            const dest = destination(tab.id, f);
            const probe = await sendToFrame(dest, 'probe');
            anyResponded = true;
            if (probe?.count) found.push({ ...dest, count: probe.count, active: !!probe.active });
          } catch {
            // Frame not ready or not an editor frame.
          }
        }
        return { found, anyResponded };
      };
      let { found, anyResponded } = await scan();
      if (!anyResponded && (await ensureInjected(tab.id))) {
        ({ found } = await scan());
      }
      if (found.length !== 1 || found[0].count !== 1) {
        const err = new Error(
          'Could not identify exactly one editor in the selected project. Reload Stitch and verify sign-in.'
        );
        err.code = 'EDITOR_UNAVAILABLE';
        throw err;
      }
      if (found[0].active) {
        const err = new Error('An operation is already running in this project.');
        err.code = 'PROJECT_BUSY';
        throw err;
      }
      return { ...found[0], windowId: tab.windowId };
    }

    async function waitForEditorReady(tabId, projectPath, timeoutMs = 15000) {
      const deadline = now() + timeoutMs;
      let lastError = null;
      while (now() < deadline) {
        try {
          return await findEditorTarget(tabId, projectPath);
        } catch (err) {
          if (err.code === 'TAB_CLOSED' || err.code === 'TARGET_CHANGED' || err.code === 'PROJECT_BUSY') {
            throw err;
          }
          lastError = err;
          await new Promise(r => setTimeout(r, 250));
        }
      }
      throw lastError || Object.assign(new Error('Timed out waiting for Stitch editor readiness.'), { code: 'EDITOR_UNAVAILABLE' });
    }

    async function openOrReuseProject({ projectId, tabId = null, openIfMissing = true, activate = false } = {}) {
      const path = projectPathFor(projectId);
      const existing = (await listProjects({ includeNames: false })).filter(p => p.path === path);

      if (tabId !== null && tabId !== undefined) {
        const bound = existing.find(p => p.tabId === tabId);
        if (!bound) {
          const err = new Error('Requested tab is no longer on the target Stitch project.');
          err.code = 'TARGET_CHANGED';
          throw err;
        }
        if (activate) await activateTab(bound);
        return { ...bound, opened: false };
      }

      if (existing.length === 1) {
        if (activate) await activateTab(existing[0]);
        return { ...existing[0], opened: false };
      }

      if (existing.length > 1) {
        const err = new Error(`Multiple tabs are open for project ${projectId}. Specify tabId to disambiguate.`);
        err.code = 'AMBIGUOUS_TARGET';
        err.tabs = existing.map(p => ({ tabId: p.tabId, windowId: p.windowId, active: p.active }));
        throw err;
      }

      if (!openIfMissing) {
        const err = new Error(
          `No open Stitch tab found for project ${projectId}. Ask the user whether to open https://stitch.google.com/projects/${projectId} in their active browser via browser_open_project (openIfMissing: true, activate: true) or let them open it manually.`
        );
        err.code = 'TAB_CLOSED';
        err.requiresUserAction = true;
        throw err;
      }

      // Deduplicate concurrent tab opens for the same projectId.
      if (openingTabs.has(projectId)) {
        return openingTabs.get(projectId);
      }

      const openPromise = (async () => {
        const url = `${STITCH_ORIGIN}${path}`;
        let targetWindowId = null;
        try {
          if (chromeApi.windows?.getLastFocused) {
            const w = await chromeApi.windows.getLastFocused({ windowTypes: ['normal'] });
            if (w && Number.isInteger(w.id)) targetWindowId = w.id;
          }
        } catch {
          // Fall back to Chrome default window selection.
        }
        const createOpts = { url, active: !!activate };
        if (targetWindowId !== null) createOpts.windowId = targetWindowId;
        const created = await chromeApi.tabs.create(createOpts);
        if (activate && chromeApi.windows?.update && Number.isInteger(created.windowId)) {
          try {
            await chromeApi.windows.update(created.windowId, { focused: true });
          } catch {
            // Non-fatal if OS blocks window focus.
          }
        }
        return {
          tabId: created.id,
          windowId: created.windowId,
          path,
          projectId,
          title: created.title || '',
          active: !!created.active,
          opened: true
        };
      })();
      openingTabs.set(projectId, openPromise);
      try {
        return await openPromise;
      } finally {
        openingTabs.delete(projectId);
      }
    }

    async function activateTab(target) {
      const tab = await assertTab(target.tabId, target.path);
      await chromeApi.tabs.update(target.tabId, { active: true });
      const current = await assertTab(target.tabId, target.path);
      if (chromeApi.windows?.update && current.windowId !== undefined) {
        await chromeApi.windows.update(current.windowId, { focused: true });
      }
      await assertTab(target.tabId, target.path);
      return current;
    }

    function acquireLock(projectId, jobId, source) {
      const current = locks.get(projectId);
      if (current) {
        const code = current.uncertain ? 'SUBMISSION_UNCERTAIN' : 'PROJECT_LOCKED';
        const message = current.uncertain
          ? `Project ${projectId} is blocked by uncertain job ${current.jobId}. Reconcile or explicitly resolve before running another operation.`
          : `Project ${projectId} is currently locked by ${current.source} job ${current.jobId}.`;
        const err = new Error(message);
        err.code = code;
        err.lockOwner = current;
        throw err;
      }
      locks.set(projectId, { jobId, source, uncertain: false, startedAt: now() });
    }

    function releaseLock(projectId, jobId, { force = false } = {}) {
      const current = locks.get(projectId);
      if (!current) return false;
      if (!force && current.jobId !== jobId) return false;
      if (!force && current.uncertain) return false;
      locks.delete(projectId);
      return true;
    }

    async function resolveUncertainLock(projectId, reason = 'Explicit audited resolution') {
      await hydrate();
      const current = locks.get(projectId);
      if (!current) return { ok: true, released: false };
      locks.delete(projectId);
      const job = jobs.get(current.jobId);
      if (job) {
        pushJobEvent(job, 'lock_resolved', { reason });
      }
      await persist();
      return { ok: true, released: true, previousJobId: current.jobId };
    }

    function stopObservationLoop(jobId) {
      const handle = observers.get(jobId);
      if (handle) {
        clearInterval(handle);
        observers.delete(jobId);
      }
    }

    function startObservationLoop(job, baselineObs, deadlineMs = 180000) {
      if (!observer?.classifyTransition || !baselineObs) return;
      stopObservationLoop(job.jobId);
      const deadline = now() + Math.max(5000, Math.min(600000, deadlineMs));
      let history = { accepted: true, sawRunning: false };
      let lastState = job.state;
      let settledPolls = 0;
      let inFlight = false;

      const handle = setInterval(async () => {
        if (inFlight) return;
        inFlight = true;
        try {
          if (now() >= deadline) {
            stopObservationLoop(job.jobId);
            job.state = 'completion_uncertain';
            job.error = structuredError('COMPLETION_UNCERTAIN', 'generation', 'Observation deadline expired before a reliable terminal signal was observed.', {
              sideEffectStatus: 'observed',
              safeToRetry: false
            });
            pushJobEvent(job, 'generation_timed_out', { error: job.error });
            await persist();
            return;
          }

          const obs = await observeJob(job.jobId);
          if (!obs.ok || !obs.snapshot) {
            // Transient frame unavailability; keep waiting until deadline unless tab closed
            if (obs.error?.code === 'TAB_CLOSED' || obs.error?.code === 'TARGET_CHANGED') {
              stopObservationLoop(job.jobId);
              job.state = 'observation_interrupted';
              pushJobEvent(job, 'observation_interrupted', { error: obs.error });
              await persist();
            }
            return;
          }

          const cls = observer.classifyTransition(baselineObs, obs.snapshot, history);
          history = {
            accepted: Boolean(history.accepted || cls.accepted),
            sawRunning: Boolean(history.sawRunning || cls.sawRunning)
          };
          const newNodeIds = Array.isArray(cls.newNodeIds) ? cls.newNodeIds : [];

          if (cls.state === 'generating') {
            settledPolls = 0;
            if (lastState !== 'generating') {
              lastState = 'generating';
              job.state = 'generating';
              pushJobEvent(job, 'generation_started', { reason: cls.reason, confidence: cls.confidence, observedNodeIds: newNodeIds });
              await persist();
            }
            return;
          }

          if (cls.state === 'waiting_for_prerequisite') {
            stopObservationLoop(job.jobId);
            job.state = 'waiting_for_prerequisite';
            pushJobEvent(job, 'generation_clarifying_questions', { outcomeKind: cls.outcomeKind, reason: cls.reason, observedNodeIds: newNodeIds });
            await persist();
            return;
          }

          if (cls.state === 'failed') {
            stopObservationLoop(job.jobId);
            job.state = 'failed';
            job.error = structuredError(cls.errorCode || 'GENERATION_FAILED', 'generation', cls.reason, {
              sideEffectStatus: 'observed',
              safeToRetry: false
            });
            pushJobEvent(job, 'generation_failed', { error: job.error, reason: cls.reason });
            await persist();
            return;
          }

          if (cls.state === 'reconciling') {
            settledPolls++;
            // Require 2 consecutive settled polls so multi-screen Stitch updates finish settling
            if (settledPolls >= 2 || newNodeIds.length > 0) {
              stopObservationLoop(job.jobId);
              job.state = 'reconciling';
              job.observedNodeIds = newNodeIds;
              pushJobEvent(job, 'generation_observed', {
                outcomeKind: cls.outcomeKind,
                confidence: cls.confidence,
                reason: cls.reason,
                observedNodeIds: newNodeIds
              });
              await persist();
            }
          }
        } catch {
          // Non-fatal; continue until bounded deadline.
        } finally {
          inFlight = false;
        }
      }, observeIntervalMs);

      observers.set(job.jobId, handle);
    }

    async function runPrepare(req) {
      await hydrate();
      if (req.commandId && commandJobs.has(req.commandId)) {
        const existingId = commandJobs.get(req.commandId);
        return { ok: true, deduplicated: true, job: jobs.get(existingId) };
      }

      const source = req.source === 'remote' ? 'remote' : 'manual';
      const projectId = req.projectId || projectIdFromPath(req.projectPath);
      let projectPath;
      try {
        projectPath = projectPathFor(projectId);
      } catch (e) {
        return {
          ok: false,
          error: structuredError(e.code || 'PROJECT_NOT_FOUND', 'project', e.message)
        };
      }
      const autoSubmit = req.autoSubmit === true;
      const missingPolicy = ['strict', 'keep-literal', 'send-literal'].includes(req.missingPolicy)
        ? req.missingPolicy
        : source === 'remote' ? 'strict' : 'keep-literal';
      const focusMode = ['auto', 'always', 'never'].includes(req.focusMode) ? req.focusMode : 'auto';
      const jobId = req.jobId || `ext_${now()}_${Math.random().toString(36).slice(2, 8)}`;

      // Validate prompt before acquiring tab/lock
      if (core?.parse) {
        try {
          core.parse(req.prompt || '');
        } catch (e) {
          return {
            ok: false,
            error: structuredError('VERIFICATION_FAILED', 'references', e.message)
          };
        }
      }
      if (!String(req.prompt || '').trim()) {
        return {
          ok: false,
          error: structuredError('VERIFICATION_FAILED', 'execution', 'Prompt is empty.')
        };
      }

      try {
        acquireLock(projectId, jobId, source);
      } catch (e) {
        return {
          ok: false,
          error: structuredError(e.code || 'PROJECT_LOCKED', 'project', e.message, {
            lockOwner: e.lockOwner
          })
        };
      }

      const job = {
        jobId,
        commandId: req.commandId || null,
        source,
        projectId,
        projectPath,
        tabId: req.tabId ?? null,
        windowId: null,
        mode: autoSubmit ? 'submit' : 'prepare',
        missingPolicy,
        focusMode,
        state: 'accepted',
        sideEffectStatus: 'none',
        promptSubmitted: false,
        safeToRetry: false,
        chips: [],
        skipped: [],
        events: [],
        eventHistory: [],
        observation: null,
        error: null,
        createdAt: now(),
        updatedAt: now(),
        seq: 0
      };
      jobs.set(jobId, job);
      if (req.commandId) commandJobs.set(req.commandId, jobId);
      pushJobEvent(job, 'job_accepted');
      await persist();

      let targetDest = null;
      let pollSeq = 0;
      let keepUncertainLock = false;

      try {
        job.state = 'preflight';
        pushJobEvent(job, 'preflight_started');

        const tabInfo = await openOrReuseProject({
          projectId,
          tabId: req.tabId ?? null,
          openIfMissing: req.openIfMissing !== false,
          activate: focusMode === 'always'
        });
        job.tabId = tabInfo.tabId;
        job.windowId = tabInfo.windowId;

        targetDest = tabInfo.opened
          ? await waitForEditorReady(tabInfo.tabId, projectPath, req.editorTimeoutMs || 15000)
          : await findEditorTarget(tabInfo.tabId, projectPath);
        job.windowId = targetDest.windowId;
        job.documentId = targetDest.options.documentId || null;
        job.frameId = targetDest.options.frameId ?? null;

        if (focusMode !== 'never') {
          await activateTab({ tabId: targetDest.tabId, path: projectPath });
        }

        if (req.clearFirst) {
          const cleared = await sendToFrame(targetDest, 'clear', { projectPath });
          job.events = cleared?.events || [];
          pushJobEvent(job, 'draft_cleared', { events: job.events });
          if (!cleared?.ok) {
            throw Object.assign(new Error(cleared?.error || 'Clear failed.'), { code: 'VERIFICATION_FAILED' });
          }
          await assertTab(targetDest.tabId, projectPath);
        }

        job.state = 'preparing';
        pushJobEvent(job, 'preparing_started', { tabId: targetDest.tabId, openedTab: tabInfo.opened });

        // Capture pre-send observer baseline when available
        let baselineObs = null;
        try {
          baselineObs = await sendToFrame(targetDest, 'observeSnapshot');
        } catch {
          baselineObs = null;
        }

        // Persist Send intent BEFORE dispatching any autoSubmit command (crash safety!)
        if (autoSubmit) {
          job.state = 'send_intent_recorded';
          job.sendIntentRecordedAt = now();
          pushJobEvent(job, 'send_intent_recorded');
          await persistCritical();
        } else {
          await persist();
        }

        // Poll progress events from content script while preparing
        const currentPoll = ++pollSeq;
        let inFlight = false;
        let latestLen = 0;
        const timer = setInterval(async () => {
          if (inFlight) return;
          inFlight = true;
          try {
            const st = await sendToFrame(targetDest, 'status');
            if (currentPoll === pollSeq && st?.active && Array.isArray(st.events) && st.events.length > latestLen) {
              latestLen = st.events.length;
              job.events = [...st.events];
              pushJobEvent(job, 'prepare_progress', { events: job.events });
            }
          } catch {
            // Transient poll failure ignored until prepare resolves or rejects.
          } finally {
            inFlight = false;
          }
        }, 250);
        timers.set(jobId, timer);

        let result;
        try {
          result = await sendToFrame(targetDest, 'prepare', {
            prompt: req.prompt,
            autoSubmit,
            missingPolicy,
            projectPath
          });
        } catch (transportErr) {
          if (autoSubmit) {
            // Connection loss after Send intent was persisted => UNCERTAIN, NEVER retry!
            keepUncertainLock = true;
            const lock = locks.get(projectId);
            if (lock) lock.uncertain = true;
            job.state = 'submission_uncertain';
            job.sideEffectStatus = 'possible';
            job.promptSubmitted = null;
            job.safeToRetry = false;
            job.error = structuredError(
              'SUBMISSION_UNCERTAIN',
              'execution',
              'Connection lost while Send was authorized: ' + (transportErr?.message || transportErr),
              { sideEffectStatus: 'possible', safeToRetry: false, requiresUserAction: true }
            );
            pushJobEvent(job, 'submission_uncertain', { error: job.error });
            await persist();
            return { ok: false, job, error: job.error };
          }
          throw transportErr;
        } finally {
          pollSeq++;
          clearInterval(timer);
          timers.delete(jobId);
        }

        job.events = result?.events || [];
        job.chips = result?.chips || [];
        job.skipped = result?.skipped || [];

        if (!result?.ok) {
          job.state = 'failed';
          job.sideEffectStatus = 'none';
          job.promptSubmitted = false;
          job.safeToRetry = false;
          const msg = result?.error || 'Prompt preparation failed.';
          const code = /already contains a draft/i.test(msg)
            ? 'DRAFT_CONFLICT'
            : /multiple exact matches/i.test(msg)
              ? 'REFERENCE_AMBIGUOUS'
              : /no stable exact match/i.test(msg)
                ? 'REFERENCE_NOT_FOUND'
                : /changed projects/i.test(msg)
                  ? 'TARGET_CHANGED'
                  : /Cancelled by user/i.test(msg)
                    ? 'RECOVERY_REQUIRED'
                    : 'VERIFICATION_FAILED';
          if (/Cancelled by user/i.test(msg)) job.state = 'cancelled';
          job.error = structuredError(code, 'execution', msg, {
            sideEffectStatus: 'none',
            safeToRetry: false
          });
          pushJobEvent(job, 'job_failed', { error: job.error, events: job.events });
          await persist();
          return { ok: false, job, error: job.error };
        }

        if (result.submissionRequested) {
          job.state = 'send_dispatched';
          job.sideEffectStatus = 'observed';
          job.promptSubmitted = true;
          job.safeToRetry = false;
          pushJobEvent(job, 'send_dispatched', { chips: job.chips, skipped: job.skipped, events: job.events });
          // Capture immediate post-send observer snapshot and launch bounded background observation loop
          try {
            const afterObs = await sendToFrame(targetDest, 'observeSnapshot');
            job.observation = { baseline: baselineObs, latest: afterObs };
          } catch {
            job.observation = { baseline: baselineObs, latest: null };
          }
          startObservationLoop(job, baselineObs, req.observeDeadlineMs || 180000);
        } else {
          job.state = 'prepared';
          job.sideEffectStatus = 'none';
          job.promptSubmitted = false;
          job.safeToRetry = false;
          pushJobEvent(job, 'job_prepared', { chips: job.chips, skipped: job.skipped, events: job.events });
        }

        await persist();
        return { ok: true, job };
      } catch (err) {
        const code = err.code || 'VERIFICATION_FAILED';
        job.state = 'failed';
        job.sideEffectStatus = 'none';
        job.promptSubmitted = false;
        job.safeToRetry = false;
        job.error = structuredError(code, 'browser', err.message || String(err), {
          tabs: err.tabs
        });
        pushJobEvent(job, 'job_failed', { error: job.error });
        await persist();
        return { ok: false, job, error: job.error };
      } finally {
        if (!keepUncertainLock) {
          releaseLock(projectId, jobId);
          await persist();
        }
      }
    }

    async function runClear(req) {
      await hydrate();
      const source = req.source === 'remote' ? 'remote' : 'manual';
      const projectId = req.projectId || projectIdFromPath(req.projectPath);
      let projectPath;
      try {
        projectPath = projectPathFor(projectId);
      } catch (e) {
        return {
          ok: false,
          events: [],
          error: structuredError(e.code || 'PROJECT_NOT_FOUND', 'project', e.message)
        };
      }
      const jobId = req.jobId || `clr_${now()}_${Math.random().toString(36).slice(2, 8)}`;

      try {
        acquireLock(projectId, jobId, source);
      } catch (e) {
        return {
          ok: false,
          error: structuredError(e.code || 'PROJECT_LOCKED', 'project', e.message, { lockOwner: e.lockOwner })
        };
      }

      try {
        const tabInfo = await openOrReuseProject({
          projectId,
          tabId: req.tabId ?? null,
          openIfMissing: false,
          activate: false
        });
        const dest = await findEditorTarget(tabInfo.tabId, projectPath);
        await assertTab(dest.tabId, projectPath);
        const result = await sendToFrame(dest, 'clear', { projectPath });
        return result?.ok
          ? { ok: true, events: result.events || [] }
          : { ok: false, events: result?.events || [], error: structuredError('VERIFICATION_FAILED', 'execution', result?.error || 'Clear failed.') };
      } catch (err) {
        return {
          ok: false,
          events: [],
          error: structuredError(err.code || 'EDITOR_UNAVAILABLE', 'browser', err.message || String(err))
        };
      } finally {
        releaseLock(projectId, jobId);
        await persist();
      }
    }

    async function cancelJob(jobId) {
      await hydrate();
      const job = jobs.get(jobId);
      if (!job) {
        return { ok: false, error: structuredError('PROJECT_NOT_FOUND', 'recovery', `Unknown job ${jobId}.`) };
      }
      if (['send_dispatched', 'generating', 'reconciling', 'completed', 'submission_uncertain'].includes(job.state)) {
        stopObservationLoop(jobId);
        return {
          ok: true,
          monitoringOnly: true,
          state: job.state,
          message: 'Send already dispatched; cannot safely guarantee Stitch server cancellation.'
        };
      }
      if (job.tabId !== null && job.projectPath) {
        try {
          const frames = await framesFor(job.tabId, job.projectPath);
          await Promise.all(
            frames.map(f => sendToFrame(destination(job.tabId, f), 'cancel').catch(() => null))
          );
        } catch {
          // Tab already gone.
        }
      }
      return { ok: true, monitoringOnly: false, state: job.state };
    }

    async function observeJob(jobId) {
      await hydrate();
      const job = jobs.get(jobId);
      if (!job || job.tabId === null) {
        return { ok: false, error: structuredError('PROJECT_NOT_FOUND', 'recovery', 'Job or tab binding not found.') };
      }
      try {
        await assertTab(job.tabId, job.projectPath);
        if (job.documentId || job.frameId !== undefined && job.frameId !== null) {
          const boundOpts = job.documentId ? { documentId: job.documentId } : { frameId: job.frameId };
          try {
            const snap = await sendToFrame({ tabId: job.tabId, options: boundOpts }, 'observeSnapshot');
            if (snap?.editorPresent) {
              job.observation = job.observation || { baseline: null, latest: null };
              job.observation.latest = snap;
              return { ok: true, snapshot: snap, baseline: job.observation.baseline };
            }
          } catch {
            // Fall through to frame scan if bound document navigated/reloaded.
          }
        }
        const frames = await framesFor(job.tabId, job.projectPath);
        let fallbackSnap = null;
        for (const f of frames) {
          try {
            const snap = await sendToFrame(destination(job.tabId, f), 'observeSnapshot');
            if (snap?.editorPresent) {
              job.observation = job.observation || { baseline: null, latest: null };
              job.observation.latest = snap;
              return { ok: true, snapshot: snap, baseline: job.observation.baseline };
            }
            if (snap && !fallbackSnap) fallbackSnap = snap;
          } catch {
            // Try next frame.
          }
        }
        if (fallbackSnap) {
          job.observation = job.observation || { baseline: null, latest: null };
          job.observation.latest = fallbackSnap;
          return { ok: true, snapshot: fallbackSnap, baseline: job.observation.baseline };
        }
        return { ok: false, error: structuredError('EDITOR_UNAVAILABLE', 'browser', 'No observer frame responded.') };
      } catch (err) {
        return { ok: false, error: structuredError(err.code || 'TAB_CLOSED', 'browser', err.message) };
      }
    }

    async function rememberProjects(entries = []) {
      if (!chromeApi?.storage?.local?.get || !chromeApi?.storage?.local?.set) return {};
      try {
        const stored = (await chromeApi.storage.local.get(KNOWN_PROJECTS_KEY))?.[KNOWN_PROJECTS_KEY];
        const map = stored && typeof stored === 'object' ? { ...stored } : {};
        let changed = false;
        const ts = now();
        for (const raw of entries || []) {
          const item = typeof raw === 'string' ? { projectId: raw } : raw;
          const projectId = item?.projectId || projectIdFromPath(item?.path || '');
          if (!projectId || !PROJECT_ID_RE.test(projectId)) continue;
          const prev = map[projectId] || { projectId, path: `/projects/${projectId}`, name: null, updatedAt: ts };
          const incomingName = typeof item?.name === 'string' && item.name.trim() ? item.name.trim() : null;
          const nextName = incomingName || prev.name || null;
          const incomingWorked = Number.isFinite(item?.lastWorkedAt) ? item.lastWorkedAt : 0;
          const nextWorked = Math.max(prev.lastWorkedAt || 0, incomingWorked);
          if (!map[projectId] || nextName !== prev.name || nextWorked !== (prev.lastWorkedAt || 0)) {
            map[projectId] = {
              projectId,
              path: `/projects/${projectId}`,
              name: nextName,
              updatedAt: nextName !== prev.name || !map[projectId] ? ts : prev.updatedAt || ts,
              lastWorkedAt: nextWorked
            };
            changed = true;
          }
        }
        if (changed) {
          await chromeApi.storage.local.set({ [KNOWN_PROJECTS_KEY]: map });
        }
        return map;
      } catch {
        return {};
      }
    }

    async function forgetProjects(projectIds = null) {
      if (!chromeApi?.storage?.local?.get || !chromeApi?.storage?.local?.set) return {};
      const stored = (await chromeApi.storage.local.get(KNOWN_PROJECTS_KEY))?.[KNOWN_PROJECTS_KEY];
      const map = stored && typeof stored === 'object' ? { ...stored } : {};
      if (projectIds === null) {
        for (const id of Object.keys(map)) delete map[id];
      } else {
        for (const id of projectIds) delete map[id];
      }
      await chromeApi.storage.local.set({ [KNOWN_PROJECTS_KEY]: map });
      return map;
    }

    async function listKnownProjects() {
      await hydrate();
      let map = {};
      if (chromeApi?.storage?.local?.get) {
        try {
          const stored = (await chromeApi.storage.local.get(KNOWN_PROJECTS_KEY))?.[KNOWN_PROJECTS_KEY];
          if (stored && typeof stored === 'object') map = { ...stored };
        } catch {
          // Ignore storage read failure.
        }
      }
      for (const job of jobs.values()) {
        if (job.projectId && PROJECT_ID_RE.test(job.projectId) && !map[job.projectId]) {
          map[job.projectId] = {
            projectId: job.projectId,
            path: `/projects/${job.projectId}`,
            name: null,
            updatedAt: job.updatedAt || job.createdAt || now()
          };
        }
      }
      return Object.values(map).sort(
        (a, b) => (b.lastWorkedAt || b.updatedAt || 0) - (a.lastWorkedAt || a.updatedAt || 0)
      );
    }

    async function getState() {
      await hydrate();
      return {
        locks: [...locks.entries()].map(([projectId, lock]) => ({ projectId, ...lock })),
        jobs: [...jobs.values()].slice(-20)
      };
    }

    return {
      hydrate,
      listProjects,
      rememberProjects,
      forgetProjects,
      listKnownProjects,
      openOrReuseProject,
      activateTab,
      runPrepare,
      runClear,
      cancelJob,
      observeJob,
      resolveUncertainLock,
      getState,
      getJob: id => jobs.get(id) || null,
      getLocks: () => new Map(locks)
    };
  }

  const api = { createCoordinator, STORAGE_KEY };
  globalThis.StitchCoordinator = api;
  if (typeof module !== 'undefined') module.exports = api;
})();

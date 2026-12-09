(() => {
  // Read-only Stitch generation lifecycle observer.
  // Never mutates the page, clicks buttons, or logs prompt text or credentials.
  const COMPOSER = '[data-testid="agent-ia-composer"]';
  const EDITOR = '[data-testid="agent-prompt-input"] .tiptap.ProseMirror[contenteditable="true"]';
  const CHIP = '[data-mention-chip]';
  const STOP_BUTTON_RE = /\b(stop|cancel)\b/i;
  const QUOTA_RE = /\b(quota|rate limit|limit reached|usage limit|too many requests)\b/i;
  const ERROR_RE = /\b(something went wrong|generation failed|failed to generate|unable to generate|try again later)\b/i;
  const CLARIFYING_RE = /\basked\s+\d+\s+questions?\b/i;

  function isVisible(el) {
    return !!(el && el.isConnected && el.getClientRects && el.getClientRects().length > 0 &&
      (typeof getComputedStyle !== 'function' || getComputedStyle(el).visibility !== 'hidden'));
  }

  function collectNodeIds(doc) {
    const ids = new Set();
    for (const el of doc.querySelectorAll(CHIP)) {
      const id = el.dataset?.mentionChip || el.getAttribute?.('data-mention-chip');
      if (id && /^node_\d+$/.test(id)) ids.add(id);
    }
    return [...ids].sort();
  }

  function findStopButtons(doc) {
    const composer = doc.querySelector(COMPOSER) || doc;
    return [...composer.querySelectorAll('button')].filter(btn => {
      if (!isVisible(btn)) return false;
      const label = (btn.getAttribute?.('aria-label') || btn.textContent || '').trim();
      return STOP_BUTTON_RE.test(label);
    });
  }

  function findSendButtons(doc) {
    const composer = doc.querySelector(COMPOSER);
    if (!composer) return [];
    return [...composer.querySelectorAll('button[aria-label="Send"]')].filter(isVisible);
  }

  function detectAlertSignals(doc) {
    // Scope to ARIA alerts/status/dialog containers outside the prompt input so user prompt text never triggers false errors.
    const candidates = [...doc.querySelectorAll('[role="alert"], [data-testid*="error"], [data-testid*="quota"], [data-testid*="toast"]')];
    let quotaDetected = false;
    let errorDetected = false;
    for (const el of candidates) {
      if (!isVisible(el)) continue;
      if (el.closest?.(COMPOSER)) continue;
      const text = (el.textContent || '').trim();
      if (!text) continue;
      if (QUOTA_RE.test(text)) quotaDetected = true;
      else if (ERROR_RE.test(text)) errorDetected = true;
    }
    return { quotaDetected, errorDetected };
  }

  function detectClarifyingQuestions(doc) {
    // Matches Stitch DESIGN_V2 interactive clarifying turns (e.g. "Asked 2 questions").
    const containers = [...doc.querySelectorAll('[role="region"], article, section, button, div')];
    for (const el of containers) {
      if (!isVisible(el) || el.closest?.(COMPOSER)) continue;
      if (el.children && el.children.length > 3) continue;
      const text = (el.textContent || '').trim();
      if (text.length > 0 && text.length < 80 && CLARIFYING_RE.test(text)) {
        return true;
      }
    }
    return false;
  }

  function snapshot(doc = document) {
    const editor = [...doc.querySelectorAll(EDITOR)].find(isVisible) || null;
    const editorEmpty = editor ? !(editor.textContent || '').trim() && editor.querySelectorAll(CHIP).length === 0 : null;
    const sendButtons = findSendButtons(doc);
    const stopButtons = findStopButtons(doc);
    const busyNodes = [...doc.querySelectorAll('[aria-busy="true"], [role="progressbar"]')].filter(isVisible);
    const alerts = detectAlertSignals(doc);
    const clarifyingQuestions = detectClarifyingQuestions(doc);
    const nodeIds = collectNodeIds(doc);
    const url = typeof location !== 'undefined' ? location.origin + location.pathname : '';
    const hidden = typeof doc.hidden === 'boolean' ? doc.hidden : false;

    return {
      ts: Date.now(),
      url,
      hidden,
      editorPresent: !!editor,
      editorEmpty,
      sendButtonCount: sendButtons.length,
      sendDisabled: sendButtons.length === 1 ? !!(sendButtons[0].disabled || sendButtons[0].getAttribute?.('aria-disabled') === 'true') : null,
      stopVisible: stopButtons.length > 0,
      busyVisible: busyNodes.length > 0,
      quotaDetected: alerts.quotaDetected,
      errorDetected: alerts.errorDetected,
      clarifyingQuestions,
      nodeIds,
      nodeCount: nodeIds.length
    };
  }

  // Classify transition from baseline snapshot to current snapshot.
  // Conservative by design: never fabricates completion when terminal evidence is absent.
  function classifyTransition(baseline, current, history = {}) {
    if (!baseline || !current) {
      return { state: 'completion_uncertain', confidence: 'none', reason: 'Missing observation snapshot.' };
    }
    if (baseline.url && current.url && baseline.url !== current.url) {
      return { state: 'observation_interrupted', confidence: 'high', reason: 'Tab navigated away from target project during observation.' };
    }
    if (current.quotaDetected && !baseline.quotaDetected) {
      return { state: 'failed', errorCode: 'QUOTA_EXCEEDED', confidence: 'high', reason: 'Observed Stitch quota limit notice.' };
    }
    if (current.errorDetected && !baseline.errorDetected) {
      return { state: 'failed', errorCode: 'GENERATION_FAILED', confidence: 'high', reason: 'Observed Stitch generation error alert.' };
    }

    const baseSet = new Set(baseline.nodeIds || []);
    const newNodeIds = (current.nodeIds || []).filter(id => !baseSet.has(id));
    const isRunning = current.stopVisible || current.busyVisible;
    const accepted = !!(history.accepted || (baseline.editorEmpty === false && current.editorEmpty === true) || isRunning || newNodeIds.length > 0);
    const sawRunning = !!(history.sawRunning || isRunning);

    if (isRunning) {
      return {
        state: 'generating',
        confidence: current.stopVisible ? 'high' : 'medium',
        accepted: true,
        sawRunning: true,
        newNodeIds,
        reason: current.stopVisible ? 'Stop/cancel control active.' : 'Busy indicator active.'
      };
    }

    if (current.clarifyingQuestions && !baseline.clarifyingQuestions) {
      return {
        state: 'waiting_for_prerequisite',
        outcomeKind: 'clarifying_questions',
        confidence: 'high',
        accepted: true,
        sawRunning,
        newNodeIds,
        reason: 'Stitch requested clarifying answers before generating screens.'
      };
    }

    if (sawRunning && !isRunning) {
      if (newNodeIds.length > 0) {
        return {
          state: 'reconciling',
          outcomeKind: 'screens_observed',
          confidence: 'high',
          accepted: true,
          sawRunning: true,
          newNodeIds,
          reason: `Generation stopped running and ${newNodeIds.length} new screen node(s) appeared; reconcile with official MCP inventory.`
        };
      }
      return {
        state: 'reconciling',
        outcomeKind: 'text_or_edit_possible',
        confidence: 'medium',
        accepted: true,
        sawRunning: true,
        newNodeIds: [],
        reason: 'Generation indicator cleared without new mention chips; reconcile inventory to distinguish edit, text-only response, or silent failure.'
      };
    }

    if (accepted && newNodeIds.length > 0) {
      return {
        state: 'reconciling',
        outcomeKind: 'screens_observed',
        confidence: 'medium',
        accepted: true,
        sawRunning,
        newNodeIds,
        reason: `New screen node(s) appeared after Send; reconcile with official MCP inventory.`
      };
    }

    if (current.hidden) {
      return {
        state: 'observation_interrupted',
        confidence: 'low',
        accepted,
        sawRunning,
        newNodeIds,
        reason: 'Target tab is hidden; DOM updates may be throttled.'
      };
    }

    return {
      state: accepted ? 'send_dispatched' : 'submission_uncertain',
      confidence: 'low',
      accepted,
      sawRunning,
      newNodeIds,
      reason: accepted
        ? 'Editor cleared after Send; awaiting generation signal or inventory change.'
        : 'No acceptance or generation signal observed yet.'
    };
  }

  const api = { snapshot, classifyTransition, collectNodeIds };
  globalThis.StitchObserver = api;
  if (typeof module !== 'undefined') module.exports = api;
})();

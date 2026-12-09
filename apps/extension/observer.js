(() => {
  // Read-only Stitch generation lifecycle observer.
  // Never mutates the page, clicks buttons, or logs prompt text or credentials.
  const COMPOSER = '[data-testid="agent-ia-composer"]';
  const EDITOR = '[data-testid="agent-prompt-input"] .tiptap.ProseMirror[contenteditable="true"]';
  const CHIP = '[data-mention-chip]';
  const NODE_ID_RE = /\b(node_\d+)\b/g;
  const STOP_BUTTON_RE = /\b(stop|cancel|abort|pause)\b/i;
  const QUOTA_RE = /\b(quota|rate limit|limit reached|usage limit|too many requests)\b/i;
  const ERROR_RE = /\b(something went wrong|generation failed|failed to generate|unable to generate|try again later)\b/i;
  const CLARIFYING_RE = /\basked\s+\d+\s+questions?\b/i;
  const VIEW_SCREENS_RE = /\b\d+\s+screens?\b/i;

  function isVisible(el) {
    return !!(el && el.isConnected && el.getClientRects && el.getClientRects().length > 0 &&
      (typeof getComputedStyle !== 'function' || getComputedStyle(el).visibility !== 'hidden'));
  }

  function collectNodeIds(doc) {
    const ids = new Set();
    // 1. Native mention chips in chat history
    for (const el of doc.querySelectorAll(CHIP)) {
      if (el.closest?.(COMPOSER)) continue;
      const id = el.dataset?.mentionChip || el.getAttribute?.('data-mention-chip');
      if (id && /^node_\d+$/.test(id)) ids.add(id);
    }
    // 2. Canvas/screen DOM attributes carrying node_<digits> (excluding mention dropdown options)
    for (const el of doc.querySelectorAll('[data-node-id], [data-screen-id], [id*="node_"]')) {
      if (el.closest?.('[role="listbox"]') || el.closest?.(COMPOSER)) continue;
      for (const raw of [el.getAttribute?.('data-node-id'), el.getAttribute?.('data-screen-id'), el.id]) {
        if (!raw) continue;
        for (const m of String(raw).matchAll(NODE_ID_RE)) {
          if (m[1]) ids.add(m[1]);
        }
      }
    }
    return [...ids].sort();
  }

  function inspectComposerButtons(doc) {
    const composer = doc.querySelector(COMPOSER);
    if (!composer) return { labels: [], stopVisible: false, sendButtons: [] };
    const buttons = [...composer.querySelectorAll('button')].filter(isVisible);
    const labels = [];
    let stopVisible = false;
    const sendButtons = [];
    for (const btn of buttons) {
      const label = (btn.getAttribute?.('aria-label') || btn.textContent || '').trim();
      if (label && label.length <= 60) labels.push(label);
      if (label === 'Send') sendButtons.push(btn);
      if (STOP_BUTTON_RE.test(label)) stopVisible = true;
    }
    return { labels, stopVisible, sendButtons };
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

  function detectChatSignals(doc) {
    // Detect DESIGN_V2 clarifying turns ("Asked 2 questions") and screen summary cards ("2 Screens ... View")
    let clarifyingQuestions = false;
    let screenCardCount = 0;
    const containers = [...doc.querySelectorAll('[role="region"], article, section, button, div')];
    for (const el of containers) {
      if (!isVisible(el) || el.closest?.(COMPOSER)) continue;
      if (el.children && el.children.length > 4) continue;
      const text = (el.textContent || '').trim();
      if (!text || text.length > 100) continue;
      if (CLARIFYING_RE.test(text)) clarifyingQuestions = true;
      if (VIEW_SCREENS_RE.test(text)) screenCardCount++;
    }
    return { clarifyingQuestions, screenCardCount };
  }

  function snapshot(doc = document) {
    const editor = [...doc.querySelectorAll(EDITOR)].find(isVisible) || null;
    const editorEmpty = editor ? !(editor.textContent || '').trim() && editor.querySelectorAll(CHIP).length === 0 : null;
    const composerBtns = inspectComposerButtons(doc);
    const busyNodes = [...doc.querySelectorAll('[aria-busy="true"], [role="progressbar"], .animate-spin, .animate-pulse')].filter(
      el => isVisible(el) && !el.closest?.(COMPOSER)
    );
    const alerts = detectAlertSignals(doc);
    const chat = detectChatSignals(doc);
    const nodeIds = collectNodeIds(doc);
    const url = typeof location !== 'undefined' ? location.origin + location.pathname : '';
    const hidden = typeof doc.hidden === 'boolean' ? doc.hidden : false;

    return {
      ts: Date.now(),
      url,
      hidden,
      editorPresent: !!editor,
      editorEmpty,
      sendButtonCount: composerBtns.sendButtons.length,
      sendDisabled: composerBtns.sendButtons.length === 1
        ? !!(composerBtns.sendButtons[0].disabled || composerBtns.sendButtons[0].getAttribute?.('aria-disabled') === 'true')
        : null,
      composerButtonLabels: composerBtns.labels,
      stopVisible: composerBtns.stopVisible,
      busyVisible: busyNodes.length > 0,
      quotaDetected: alerts.quotaDetected,
      errorDetected: alerts.errorDetected,
      clarifyingQuestions: chat.clarifyingQuestions,
      screenCardCount: chat.screenCardCount,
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
    const screenCardAdded = (current.screenCardCount || 0) > (baseline.screenCardCount || 0);
    const isRunning = current.stopVisible || current.busyVisible;
    const accepted = !!(history.accepted || (baseline.editorEmpty === false && current.editorEmpty === true) || isRunning || newNodeIds.length > 0 || screenCardAdded);
    const sawRunning = !!(history.sawRunning || isRunning);

    if (isRunning) {
      return {
        state: 'generating',
        confidence: current.stopVisible ? 'high' : 'medium',
        accepted: true,
        sawRunning: true,
        newNodeIds,
        reason: current.stopVisible ? 'Stop/cancel control active.' : 'Busy/spinner indicator active.'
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
      if (newNodeIds.length > 0 || screenCardAdded) {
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

    if (accepted && (newNodeIds.length > 0 || screenCardAdded)) {
      return {
        state: 'reconciling',
        outcomeKind: 'screens_observed',
        confidence: 'medium',
        accepted: true,
        sawRunning,
        newNodeIds,
        reason: `New screen output appeared after Send (${newNodeIds.length} node IDs); reconcile with official MCP inventory.`
      };
    }

    if (current.hidden) {
      return {
        state: 'observation_interrupted',
        confidence: 'low',
        accepted,
        sawRunning,
        newNodeIds,
        reason: 'Target tab is hidden; Stitch DOM updates may be throttled until tab is visible or reconciled via official MCP.'
      };
    }

    return {
      state: accepted ? 'send_dispatched' : 'submission_uncertain',
      confidence: 'low',
      accepted,
      sawRunning,
      newNodeIds,
      reason: accepted
        ? 'Prompt sent; awaiting generation signal or inventory change.'
        : 'No acceptance or generation signal observed yet.'
    };
  }

  const api = { snapshot, classifyTransition, collectNodeIds };
  globalThis.StitchObserver = api;
  if (typeof module !== 'undefined') module.exports = api;
})();

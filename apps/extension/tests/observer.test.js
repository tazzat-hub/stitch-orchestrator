const { test } = require('node:test');
const assert = require('node:assert/strict');
const { classifyTransition } = require('../observer.js');

const base = {
  ts: 1000,
  url: 'https://stitch.google.com/projects/demo1',
  hidden: false,
  editorPresent: true,
  editorEmpty: false,
  sendButtonCount: 1,
  sendDisabled: false,
  stopVisible: false,
  busyVisible: false,
  quotaDetected: false,
  errorDetected: false,
  clarifyingQuestions: false,
  nodeIds: ['node_1001', 'node_1002'],
  nodeCount: 2
};

test('detects active generation when Stop button appears', () => {
  const res = classifyTransition(base, { ...base, editorEmpty: true, stopVisible: true });
  assert.equal(res.state, 'generating');
  assert.equal(res.confidence, 'high');
  assert.equal(res.sawRunning, true);
});

test('detects clarifying questions turn (DESIGN_V2 Asked N questions) instead of hanging', () => {
  const res = classifyTransition(base, { ...base, editorEmpty: true, clarifyingQuestions: true }, { accepted: true, sawRunning: true });
  assert.equal(res.state, 'waiting_for_prerequisite');
  assert.equal(res.outcomeKind, 'clarifying_questions');
});

test('transitions to reconciling with exact new node_<id> list when generation stops and new screen appears', () => {
  const res = classifyTransition(
    base,
    { ...base, editorEmpty: true, stopVisible: false, nodeIds: ['node_1001', 'node_1002', 'node_1003'], nodeCount: 3 },
    { accepted: true, sawRunning: true }
  );
  assert.equal(res.state, 'reconciling');
  assert.equal(res.outcomeKind, 'screens_observed');
  assert.deepEqual(res.newNodeIds, ['node_1003']);
});

test('does not claim screen creation on text-only or edit turn; requires inventory reconciliation', () => {
  const res = classifyTransition(
    base,
    { ...base, editorEmpty: true, stopVisible: false },
    { accepted: true, sawRunning: true }
  );
  assert.equal(res.state, 'reconciling');
  assert.equal(res.outcomeKind, 'text_or_edit_possible');
  assert.deepEqual(res.newNodeIds, []);
});

test('detects quota exhaustion and generation failure alerts', () => {
  const quota = classifyTransition(base, { ...base, quotaDetected: true });
  assert.equal(quota.state, 'failed');
  assert.equal(quota.errorCode, 'QUOTA_EXCEEDED');

  const err = classifyTransition(base, { ...base, errorDetected: true });
  assert.equal(err.state, 'failed');
  assert.equal(err.errorCode, 'GENERATION_FAILED');
});

test('detects tab navigation and hidden-tab observation interruption without false completion', () => {
  const nav = classifyTransition(base, { ...base, url: 'https://stitch.google.com/projects/other' });
  assert.equal(nav.state, 'observation_interrupted');

  const hidden = classifyTransition(base, { ...base, hidden: true });
  assert.equal(hidden.state, 'observation_interrupted');
});

test('returns submission_uncertain when no acceptance or generation signal is observed', () => {
  const res = classifyTransition(base, { ...base, editorEmpty: false });
  assert.equal(res.state, 'submission_uncertain');
});

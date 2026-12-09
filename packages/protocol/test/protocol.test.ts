import { describe, it, expect } from 'vitest';
import {
  ALL_ERROR_CODES,
  ERROR_CATALOG,
  JobRequestSchema,
  MAX_PROMPT_BYTES,
  canonicalRequestHash,
  createStructuredError,
  httpStatusForError
} from '../src/index.js';

describe('@tazzat/stitch-orchestrator-protocol', () => {
  it('loads all error catalog entries with valid HTTP status mappings', () => {
    expect(ALL_ERROR_CODES.length).toBeGreaterThanOrEqual(30);
    for (const code of ALL_ERROR_CODES) {
      expect(ERROR_CATALOG.has(code)).toBe(true);
      const err = createStructuredError(code);
      expect(err.code).toBe(code);
      expect(err.suggestedActions.length).toBeGreaterThan(0);
      expect(httpStatusForError(code)).toBeGreaterThanOrEqual(400);
    }
  });

  it('never marks SUBMISSION_UNCERTAIN or COMPLETION_UNCERTAIN as safeToRetry', () => {
    const sub = createStructuredError('SUBMISSION_UNCERTAIN', undefined, { safeToRetry: true });
    expect(sub.safeToRetry).toBe(false);
    expect(sub.sideEffectStatus).toBe('possible');

    const comp = createStructuredError('COMPLETION_UNCERTAIN', undefined, { safeToRetry: true });
    expect(comp.safeToRetry).toBe(false);
    expect(comp.sideEffectStatus).toBe('possible');
  });

  it('validates job requests strictly and rejects oversize prompts or invalid project IDs', () => {
    const valid = JobRequestSchema.parse({
      projectId: 'demo_123',
      prompt: 'Use @0001',
      idempotencyKey: 'idem-1'
    });
    expect(valid.mode).toBe('prepare');
    expect(valid.missingReferencePolicy).toBe('strict');

    expect(() => JobRequestSchema.parse({
      projectId: '../bad',
      prompt: 'hi',
      idempotencyKey: 'idem-2'
    })).toThrow();

    expect(() => JobRequestSchema.parse({
      projectId: 'demo_123',
      prompt: 'a'.repeat(MAX_PROMPT_BYTES + 1),
      idempotencyKey: 'idem-3'
    })).toThrow();
  });

  it('produces deterministic canonical request hashes normalizing CRLF', () => {
    const a = canonicalRequestHash({
      projectId: 'p1',
      prompt: 'Line 1\r\nLine 2',
      mode: 'prepare',
      missingReferencePolicy: 'strict',
      openIfMissing: true
    });
    const b = canonicalRequestHash({
      projectId: 'p1',
      prompt: 'Line 1\nLine 2',
      mode: 'prepare',
      missingReferencePolicy: 'strict',
      openIfMissing: true
    });
    expect(a).toBe(b);
  });
});

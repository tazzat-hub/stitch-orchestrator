import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { SideEffectStatus, StructuredError } from './errors.js';

export const PROTOCOL_VERSION = 1 as const;
export const DEFAULT_GATEWAY_HOST = '127.0.0.1';
export const DEFAULT_GATEWAY_PORT = 27831;
export const MAX_PROMPT_BYTES = 100 * 1024; // 100 KB per docs/QUALITY.md
export const PROJECT_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

export const MissingPolicySchema = z.enum(['strict', 'keep-literal', 'send-literal']);
export type MissingPolicy = z.infer<typeof MissingPolicySchema>;

export const JobModeSchema = z.enum(['prepare', 'submit']);
export type JobMode = z.infer<typeof JobModeSchema>;

export const FocusModeSchema = z.enum(['auto', 'always', 'never']);
export type FocusMode = z.infer<typeof FocusModeSchema>;

export const JobStateSchema = z.enum([
  'accepted',
  'preflight',
  'preparing',
  'verifying',
  'prepared',
  'send_intent_recorded',
  'send_dispatched',
  'generating',
  'reconciling',
  'completed',
  'waiting_for_prerequisite',
  'observation_interrupted',
  'failed',
  'cancelled',
  'timed_out',
  'submission_uncertain',
  'completion_uncertain'
]);
export type JobState = z.infer<typeof JobStateSchema>;

export const JobRequestSchema = z.object({
  projectId: z.string().regex(PROJECT_ID_RE, 'Project ID must match ^[A-Za-z0-9_-]{1,128}$'),
  prompt: z.string().min(1).refine(
    val => Buffer.byteLength(val, 'utf8') <= MAX_PROMPT_BYTES,
    `Prompt exceeds maximum size of ${MAX_PROMPT_BYTES} bytes`
  ),
  idempotencyKey: z.string().min(1).max(256),
  mode: JobModeSchema.default('prepare'),
  missingReferencePolicy: MissingPolicySchema.default('strict'),
  openIfMissing: z.boolean().default(false),
  focusMode: FocusModeSchema.default('auto'),
  clearExistingDraft: z.boolean().default(false),
  deadlineMs: z.number().int().min(1000).max(600000).default(120000),
  browserSessionId: z.string().min(1).max(128).optional(),
  tabId: z.number().int().positive().optional(),
  reservationToken: z.string().min(1).max(256).optional()
});
export type JobRequest = z.infer<typeof JobRequestSchema>;

export interface ResolvedChip {
  id: string;
  label: string;
}

export interface JobRecord {
  jobId: string;
  callerId: string;
  idempotencyKey: string;
  requestHash: string;
  provider: 'browser';
  projectId: string;
  mode: JobMode;
  missingReferencePolicy: MissingPolicy;
  state: JobState;
  sideEffectStatus: SideEffectStatus;
  promptSubmitted: boolean | null;
  safeToRetry: boolean;
  chips: ResolvedChip[];
  skipped: string[];
  events: string[];
  observedNodeIds: string[];
  browserSessionId: string | null;
  tabId: number | null;
  traceId: string;
  error: StructuredError | null;
  sendIntentRecordedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface JobEventRecord {
  id: number;
  jobId: string;
  projectId: string;
  seq: number;
  type: string;
  state: JobState;
  payload: Record<string, unknown>;
  ts: number;
}

export interface ProjectLockRecord {
  projectId: string;
  owner: string;
  reservationToken: string;
  jobId: string | null;
  uncertain: boolean;
  reason: string | null;
  acquiredAt: number;
  expiresAt: number;
}

export const WsEnvelopeSchema = z.object({
  protocolVersion: z.number().int().positive(),
  messageId: z.string().min(1).max(128),
  sessionId: z.string().nullable().optional(),
  commandId: z.string().max(128).optional(),
  inReplyTo: z.string().max(128).optional(),
  jobId: z.string().max(128).optional(),
  sequence: z.number().int().nonnegative().optional(),
  type: z.string().min(1).max(64),
  payload: z.record(z.string(), z.unknown()).default({})
});
export type WsEnvelope = z.infer<typeof WsEnvelopeSchema>;

export function canonicalRequestHash(req: Pick<
  JobRequest,
  'projectId' | 'prompt' | 'mode' | 'missingReferencePolicy' | 'openIfMissing' | 'tabId'
>): string {
  const canonical = JSON.stringify({
    projectId: req.projectId,
    prompt: req.prompt.replace(/\r\n?/g, '\n'),
    mode: req.mode,
    missingReferencePolicy: req.missingReferencePolicy,
    openIfMissing: req.openIfMissing,
    tabId: req.tabId ?? null
  });
  return createHash('sha256').update(canonical).digest('hex');
}

export function isTerminalJobState(state: JobState): boolean {
  return (
    state === 'prepared' ||
    state === 'completed' ||
    state === 'failed' ||
    state === 'cancelled' ||
    state === 'timed_out' ||
    state === 'submission_uncertain' ||
    state === 'completion_uncertain' ||
    state === 'waiting_for_prerequisite'
  );
}

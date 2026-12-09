import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

export interface ErrorCatalogEntry {
  code: ErrorCode;
  category: ErrorCategory;
  suggestedAction: string;
}

export type ErrorCategory =
  | 'connectivity'
  | 'configuration'
  | 'compatibility'
  | 'authentication'
  | 'browser'
  | 'project'
  | 'references'
  | 'execution'
  | 'generation'
  | 'recovery'
  | 'storage';

export type ErrorCode =
  | 'GATEWAY_UNAVAILABLE'
  | 'BROWSER_UNREACHABLE'
  | 'CONNECTION_LOST'
  | 'PAIRING_REQUIRED'
  | 'INVALID_CONFIGURATION'
  | 'VERSION_MISMATCH'
  | 'TOKEN_EXPIRED'
  | 'STITCH_LOGIN_REQUIRED'
  | 'ACCESS_DENIED'
  | 'TAB_CLOSED'
  | 'TARGET_CHANGED'
  | 'EDITOR_UNAVAILABLE'
  | 'PROJECT_NOT_FOUND'
  | 'PROJECT_BUSY'
  | 'PROJECT_LOCKED'
  | 'REFERENCE_NOT_FOUND'
  | 'REFERENCE_AMBIGUOUS'
  | 'DRAFT_CONFLICT'
  | 'VERIFICATION_FAILED'
  | 'SUBMISSION_UNCERTAIN'
  | 'GENERATION_FAILED'
  | 'QUOTA_EXCEEDED'
  | 'COMPLETION_UNCERTAIN'
  | 'UNSUPPORTED_PROJECT_TYPE'
  | 'MCP_CAPABILITY_UNAVAILABLE'
  | 'STITCH_UI_CHANGED'
  | 'RECOVERY_REQUIRED'
  | 'RECOVERY_EXHAUSTED'
  | 'STATE_CONFLICT'
  | 'STORAGE_UNAVAILABLE'
  | 'IDEMPOTENCY_CONFLICT'
  | 'REMOTE_DISABLED'
  | 'AMBIGUOUS_TARGET';

export type SideEffectStatus = 'none' | 'possible' | 'observed';

export interface SuggestedAction {
  kind: 'tool' | 'cli' | 'user';
  action: string;
  description: string;
}

export interface StructuredError {
  code: ErrorCode;
  category: ErrorCategory;
  message: string;
  recoverable: boolean;
  retryable: boolean;
  retryAfterMs?: number;
  requiresUserAction: boolean;
  suggestedActions: SuggestedAction[];
  traceId?: string;
  jobId?: string;
  sideEffectStatus: SideEffectStatus;
  safeToRetry: boolean;
}

interface RawCatalog {
  version: number;
  description: string;
  errors: ErrorCatalogEntry[];
}

const here = dirname(fileURLToPath(import.meta.url));
// Works from both src/ (vitest) and dist/ (compiled)
const catalogPath = resolve(here, '..', 'error-catalog.json');
const rawCatalog: RawCatalog = JSON.parse(readFileSync(catalogPath, 'utf8'));

export const ERROR_CATALOG: ReadonlyMap<ErrorCode, ErrorCatalogEntry> = new Map(
  rawCatalog.errors.map(entry => [entry.code, entry])
);

export const ALL_ERROR_CODES: readonly ErrorCode[] = rawCatalog.errors.map(e => e.code);

const USER_ACTION_CODES = new Set<ErrorCode>([
  'BROWSER_UNREACHABLE',
  'PAIRING_REQUIRED',
  'STITCH_LOGIN_REQUIRED',
  'ACCESS_DENIED',
  'DRAFT_CONFLICT',
  'SUBMISSION_UNCERTAIN',
  'COMPLETION_UNCERTAIN',
  'QUOTA_EXCEEDED',
  'REMOTE_DISABLED',
  'AMBIGUOUS_TARGET',
  'REFERENCE_AMBIGUOUS'
]);

const NEVER_SAFE_RETRY_CODES = new Set<ErrorCode>([
  'SUBMISSION_UNCERTAIN',
  'COMPLETION_UNCERTAIN',
  'QUOTA_EXCEEDED',
  'DRAFT_CONFLICT',
  'REFERENCE_AMBIGUOUS',
  'IDEMPOTENCY_CONFLICT',
  'STORAGE_UNAVAILABLE'
]);

export function createStructuredError(
  code: ErrorCode,
  message?: string,
  overrides: Partial<Omit<StructuredError, 'code' | 'category'>> = {}
): StructuredError {
  const entry = ERROR_CATALOG.get(code);
  const category: ErrorCategory = entry?.category ?? 'execution';
  const sideEffectStatus: SideEffectStatus = overrides.sideEffectStatus ?? (
    code === 'SUBMISSION_UNCERTAIN' || code === 'COMPLETION_UNCERTAIN' ? 'possible' : 'none'
  );
  const safeToRetry = NEVER_SAFE_RETRY_CODES.has(code) || sideEffectStatus !== 'none'
    ? false
    : (overrides.safeToRetry ?? false);

  return {
    code,
    category,
    message: message || entry?.suggestedAction || code,
    recoverable: overrides.recoverable ?? true,
    retryable: overrides.retryable ?? safeToRetry,
    ...(overrides.retryAfterMs !== undefined ? { retryAfterMs: overrides.retryAfterMs } : {}),
    requiresUserAction: overrides.requiresUserAction ?? USER_ACTION_CODES.has(code),
    suggestedActions: overrides.suggestedActions ?? (
      entry ? [{ kind: 'user', action: code.toLowerCase(), description: entry.suggestedAction }] : []
    ),
    ...(overrides.traceId ? { traceId: overrides.traceId } : {}),
    ...(overrides.jobId ? { jobId: overrides.jobId } : {}),
    sideEffectStatus,
    safeToRetry
  };
}

export function httpStatusForError(code: ErrorCode): number {
  switch (code) {
    case 'TOKEN_EXPIRED':
      return 401;
    case 'ACCESS_DENIED':
    case 'REMOTE_DISABLED':
    case 'PAIRING_REQUIRED':
      return 403;
    case 'INVALID_CONFIGURATION':
    case 'VERIFICATION_FAILED':
    case 'REFERENCE_NOT_FOUND':
    case 'REFERENCE_AMBIGUOUS':
    case 'UNSUPPORTED_PROJECT_TYPE':
    case 'VERSION_MISMATCH':
      return 400;
    case 'PROJECT_NOT_FOUND':
      return 404;
    case 'PROJECT_LOCKED':
    case 'PROJECT_BUSY':
    case 'DRAFT_CONFLICT':
    case 'IDEMPOTENCY_CONFLICT':
    case 'STATE_CONFLICT':
    case 'SUBMISSION_UNCERTAIN':
    case 'COMPLETION_UNCERTAIN':
    case 'AMBIGUOUS_TARGET':
      return 409;
    case 'QUOTA_EXCEEDED':
      return 429;
    case 'GATEWAY_UNAVAILABLE':
    case 'BROWSER_UNREACHABLE':
    case 'CONNECTION_LOST':
    case 'STORAGE_UNAVAILABLE':
    case 'EDITOR_UNAVAILABLE':
    case 'TAB_CLOSED':
    case 'TARGET_CHANGED':
    case 'STITCH_LOGIN_REQUIRED':
    case 'STITCH_UI_CHANGED':
    case 'MCP_CAPABILITY_UNAVAILABLE':
    case 'GENERATION_FAILED':
    case 'RECOVERY_REQUIRED':
    case 'RECOVERY_EXHAUSTED':
      return 503;
  }
}

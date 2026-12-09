import type { IncomingHttpHeaders } from 'node:http';
import { createStructuredError } from '@stitch-orchestrator/protocol';
import type { CredentialKind, CredentialRecord, GatewayStore } from './store.js';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

export function isLoopbackHostHeader(hostHeader: string | undefined, allowLan = false): boolean {
  if (!hostHeader) return false;
  if (allowLan) return true;
  // Strip optional port (handles IPv6 [::1]:47831 too)
  const hostname = hostHeader.startsWith('[')
    ? hostHeader.slice(0, hostHeader.indexOf(']') + 1)
    : hostHeader.split(':')[0] || '';
  return LOOPBACK_HOSTS.has(hostname.toLowerCase());
}

export function isAllowedOrigin(originHeader: string | undefined, expectedPort: number, allowLan = false): boolean {
  // Non-browser HTTP clients (CLI, MCP SDK clients) omit Origin.
  if (!originHeader) return true;
  if (originHeader.startsWith('chrome-extension://')) return true;
  try {
    const u = new URL(originHeader);
    if (allowLan && u.protocol === 'https:') return true;
    const isLoopback = LOOPBACK_HOSTS.has(u.hostname.toLowerCase()) || u.hostname === '::1';
    if (!isLoopback) return false;
    const port = u.port ? Number(u.port) : u.protocol === 'https:' ? 443 : 80;
    return port === expectedPort;
  } catch {
    return false;
  }
}

export function extractBearerToken(headers: IncomingHttpHeaders): string | null {
  const auth = headers.authorization;
  if (typeof auth !== 'string') return null;
  const m = /^Bearer\s+([^\s]+)$/i.exec(auth.trim());
  return m ? (m[1] ?? null) : null;
}

export function hasQueryTokenAttempt(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  const qIndex = rawUrl.indexOf('?');
  if (qIndex === -1) return false;
  const params = new URLSearchParams(rawUrl.slice(qIndex + 1));
  return params.has('token') || params.has('access_token') || params.has('authorization') || params.has('bearer');
}

export function authenticateRequest(
  store: GatewayStore,
  headers: IncomingHttpHeaders,
  rawUrl: string | undefined,
  expectedKinds?: CredentialKind[]
): { ok: true; credential: CredentialRecord } | { ok: false; status: number; error: ReturnType<typeof createStructuredError> } {
  if (hasQueryTokenAttempt(rawUrl)) {
    return {
      ok: false,
      status: 400,
      error: createStructuredError(
        'ACCESS_DENIED',
        'Bearer tokens are forbidden in URL query parameters. Pass Authorization: Bearer <token> header.'
      )
    };
  }
  const token = extractBearerToken(headers);
  if (!token) {
    return {
      ok: false,
      status: 401,
      error: createStructuredError('TOKEN_EXPIRED', 'Missing Authorization bearer token.')
    };
  }
  const cred = store.verifyCredential(token);
  if (!cred) {
    return {
      ok: false,
      status: 401,
      error: createStructuredError('TOKEN_EXPIRED', 'Invalid, expired, or revoked credential.')
    };
  }
  if (expectedKinds && !expectedKinds.includes(cred.kind)) {
    return {
      ok: false,
      status: 403,
      error: createStructuredError('ACCESS_DENIED', `Credential kind '${cred.kind}' is not permitted for this endpoint.`)
    };
  }
  return { ok: true, credential: cred };
}

export function isProjectPermitted(cred: CredentialRecord, projectId: string): boolean {
  if (!cred.projectScope || cred.projectScope.length === 0) return true;
  return cred.projectScope.includes(projectId);
}

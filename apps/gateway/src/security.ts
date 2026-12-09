import { timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { createStructuredError } from '@tazzat/stitch-orchestrator-protocol';
import type { CredentialKind, CredentialRecord, GatewayStore } from './store.js';

export function hashSafeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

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

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

export function isSameOriginFetchMetadata(headers: IncomingHttpHeaders, method: string): boolean {
  const site = typeof headers['sec-fetch-site'] === 'string' ? headers['sec-fetch-site'].toLowerCase() : null;
  if (!site) return false;
  if (site === 'same-origin') return true;
  if (site === 'none' && (method === 'GET' || method === 'HEAD')) return true;
  return false;
}

export interface DashboardSession {
  id: string;
  csrfToken: string;
  credential: CredentialRecord;
  createdAt: number;
  expiresAt: number;
}

export function authenticateRequest(
  store: GatewayStore,
  headers: IncomingHttpHeaders,
  rawUrl: string | undefined,
  expectedKinds?: CredentialKind[],
  opts?: {
    method?: string;
    allowLoopbackSession?: boolean;
    dashboardSessions?: Map<string, DashboardSession>;
  }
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
  if (token) {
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

  // Loopback-only automatic dashboard session (HttpOnly SameSite=Strict cookie + Sec-Fetch-Site + CSRF header on mutations)
  if (opts?.allowLoopbackSession && opts.dashboardSessions && (!expectedKinds || expectedKinds.includes('dashboard'))) {
    const method = (opts.method || 'GET').toUpperCase();
    const cookies = parseCookies(headers.cookie);
    const sid = cookies['stitch_dash_session'];
    if (sid) {
      const sess = opts.dashboardSessions.get(sid);
      if (sess && sess.expiresAt > Date.now()) {
        if (!isSameOriginFetchMetadata(headers, method)) {
          return {
            ok: false,
            status: 403,
            error: createStructuredError('ACCESS_DENIED', 'Cross-site dashboard session requests are blocked (Sec-Fetch-Site mismatch).')
          };
        }
        const isMutation = method !== 'GET' && method !== 'HEAD';
        if (isMutation) {
          const csrf = typeof headers['x-stitch-csrf'] === 'string' ? headers['x-stitch-csrf'] : '';
          if (!csrf || !hashSafeCompare(csrf, sess.csrfToken)) {
            return {
              ok: false,
              status: 403,
              error: createStructuredError('ACCESS_DENIED', 'Missing or invalid X-Stitch-CSRF header for dashboard mutation.')
            };
          }
        }
        return { ok: true, credential: sess.credential };
      }
    }
  }

  return {
    ok: false,
    status: 401,
    error: createStructuredError('TOKEN_EXPIRED', 'Missing Authorization bearer token.')
  };
}

export function isProjectPermitted(cred: CredentialRecord, projectId: string): boolean {
  if (!cred.projectScope || cred.projectScope.length === 0) return true;
  return cred.projectScope.includes(projectId);
}

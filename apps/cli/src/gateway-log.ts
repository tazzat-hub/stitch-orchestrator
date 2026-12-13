import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs';

/** Socket errors that mean the gateway could not bind its address. */
const BIND_ERROR_CODES = ['EADDRINUSE', 'EACCES', 'EADDRNOTAVAIL'] as const;
export type BindErrorCode = (typeof BIND_ERROR_CODES)[number];

export interface StartFailure {
  /** The bind error code, or null when the gateway failed for another reason. */
  code: BindErrorCode | null;
  /** The first line of the logged error, for showing to the user. */
  line: string;
}

const START_FAILED_MARKER = 'Stitch Orchestrator Gateway failed to start:';
const LISTENING_MARKER = /Stitch Orchestrator Gateway v\S+ listening on /;

export function logSize(logPath: string): number {
  try {
    return existsSync(logPath) ? statSync(logPath).size : 0;
  } catch {
    return 0;
  }
}

/** Reads the log from byte `from` (default: the last `maxBytes`). */
export function readLog(logPath: string, from?: number, maxBytes = 64 * 1024): string {
  const size = logSize(logPath);
  const start = Math.max(from ?? 0, size - maxBytes, 0);
  if (size <= start) return '';
  const fd = openSync(logPath, 'r');
  try {
    const buf = Buffer.alloc(size - start);
    readSync(fd, buf, 0, buf.length, start);
    return buf.toString('utf8');
  } finally {
    closeSync(fd);
  }
}

/**
 * Finds the last "failed to start" report in gateway log text, unless the gateway
 * logged a successful start after it.
 */
export function findStartFailure(logText: string): StartFailure | null {
  const at = logText.lastIndexOf(START_FAILED_MARKER);
  if (at === -1) return null;
  const after = logText.slice(at);
  if (LISTENING_MARKER.test(after)) return null;
  const firstLine = after.slice(START_FAILED_MARKER.length).trim().split(/\r?\n/)[0]?.trim() ?? '';
  const code = BIND_ERROR_CODES.find(c => new RegExp(`\\b${c}\\b`).test(after)) ?? null;
  return { code, line: firstLine };
}

/** A user-facing explanation of a bind failure, with what to do next. */
export function bindFailureMessage(code: BindErrorCode, host: string, port: number): string {
  if (code === 'EADDRNOTAVAIL') {
    return `Gateway could not listen on ${host}:${port} (EADDRNOTAVAIL): the address is not available on this machine. Check STITCH_ORCHESTRATOR_HOST.`;
  }
  return (
    `Gateway could not listen on ${host}:${port} (${code}): the port is in use or reserved by the system. ` +
    'On Windows, WSL (mirrored networking) and Hyper-V reserve port ranges that `netsh int ipv4 show excludedportrange` may not list. ' +
    'Set STITCH_ORCHESTRATOR_PORT=<free port> and retry.'
  );
}

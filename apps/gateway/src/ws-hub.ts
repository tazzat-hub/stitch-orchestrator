import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { PROTOCOL_VERSION, WsEnvelopeSchema, createStructuredError } from '@stitch-orchestrator/protocol';
import { hasQueryTokenAttempt, isAllowedOrigin, isLoopbackHostHeader } from './security.js';
import type { GatewayStore } from './store.js';

export interface BrowserSessionInfo {
  sessionId: string;
  credentialId: string;
  extensionVersion: string;
  capabilities: string[];
  connectedAt: number;
  lastSeenAt: number;
}

interface ActiveSocket {
  ws: WebSocket;
  info: BrowserSessionInfo;
}

interface PendingCommand {
  resolve: (value: Record<string, unknown>) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
  sessionId: string;
}

export class ExtensionWsHub {
  private readonly wss: WebSocketServer;
  private readonly sessions = new Map<string, ActiveSocket>();
  private readonly pending = new Map<string, PendingCommand>();
  private seq = 0;

  constructor(
    private readonly store: GatewayStore,
    private readonly opts: {
      port: number;
      allowLan?: boolean;
      handshakeTimeoutMs?: number;
      onJobEvent?: (sessionId: string, event: Record<string, unknown>) => void;
      onSessionChange?: () => void;
    }
  ) {
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
    this.wss.on('connection', (ws: WebSocket) => this.handleConnection(ws));
  }

  handleUpgrade(req: IncomingMessage, socket: import('node:stream').Duplex, head: Buffer): void {
    if (!isLoopbackHostHeader(req.headers.host, this.opts.allowLan)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }
    if (!isAllowedOrigin(req.headers.origin, this.opts.port, this.opts.allowLan)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }
    if (hasQueryTokenAttempt(req.url)) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }
    this.wss.handleUpgrade(req, socket, head, ws => {
      this.wss.emit('connection', ws, req);
    });
  }

  private handleConnection(ws: WebSocket): void {
    let authedSessionId: string | null = null;
    const handshakeTimer = setTimeout(() => {
      if (!authedSessionId) {
        ws.close(4001, 'Authentication handshake timeout');
      }
    }, this.opts.handshakeTimeoutMs ?? 3000);

    ws.on('message', raw => {
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(raw.toString('utf8'));
      } catch {
        ws.close(4002, 'Invalid JSON');
        return;
      }
      const parsed = WsEnvelopeSchema.safeParse(parsedJson);
      if (!parsed.success) {
        ws.close(4003, 'Invalid envelope');
        return;
      }
      const msg = parsed.data;

      if (!authedSessionId) {
        if (msg.type !== 'hello') {
          ws.close(4001, 'Expected hello handshake');
          return;
        }
        clearTimeout(handshakeTimer);
        if (msg.protocolVersion !== PROTOCOL_VERSION) {
          this.sendRaw(ws, 'hello_ack', {
            ok: false,
            error: createStructuredError('VERSION_MISMATCH', `Unsupported protocol version ${msg.protocolVersion}.`)
          });
          ws.close(4004, 'Protocol mismatch');
          return;
        }
        const token = typeof msg.payload.token === 'string' ? msg.payload.token : '';
        const cred = this.store.verifyCredential(token, 'browser');
        if (!cred) {
          this.sendRaw(ws, 'hello_ack', {
            ok: false,
            error: createStructuredError('TOKEN_EXPIRED', 'Invalid or revoked browser pairing credential.')
          });
          ws.close(4001, 'Unauthorized');
          return;
        }
        const sessionId = cred.subjectId;
        const previous = this.sessions.get(sessionId);
        if (previous) {
          previous.ws.close(4000, 'Replaced by newer connection');
        }
        const now = Date.now();
        const info: BrowserSessionInfo = {
          sessionId,
          credentialId: cred.id,
          extensionVersion: typeof msg.payload.extensionVersion === 'string' ? msg.payload.extensionVersion : 'unknown',
          capabilities: Array.isArray(msg.payload.capabilities)
            ? msg.payload.capabilities.filter((c): c is string => typeof c === 'string')
            : [],
          connectedAt: now,
          lastSeenAt: now
        };
        authedSessionId = sessionId;
        this.sessions.set(sessionId, { ws, info });
        const knownProjects = this.store.listKnownProjects().map(p => ({ projectId: p.projectId, name: p.name }));
        this.sendRaw(ws, 'hello_ack', {
          ok: true,
          sessionId,
          protocolVersion: PROTOCOL_VERSION,
          knownProjectIds: knownProjects.map(p => p.projectId),
          knownProjects
        });
        this.opts.onSessionChange?.();
        return;
      }

      const active = this.sessions.get(authedSessionId);
      if (active) active.info.lastSeenAt = Date.now();

      if (msg.type === 'ping') {
        this.sendRaw(ws, 'pong', { ts: Date.now() }, authedSessionId);
        return;
      }

      if (msg.type === 'projects_sync') {
        const list = Array.isArray(msg.payload?.projects) ? msg.payload.projects : [];
        const entries = list
          .filter((item): item is { projectId: string; name?: string | null } => Boolean(item && typeof item === 'object' && typeof (item as { projectId?: unknown }).projectId === 'string'))
          .map(item => ({ projectId: item.projectId, name: typeof item.name === 'string' ? item.name : null }));
        if (entries.length > 0) {
          this.store.upsertKnownProjects(entries);
        }
        return;
      }

      if (msg.type === 'job_event') {
        this.opts.onJobEvent?.(authedSessionId, msg.payload);
        return;
      }

      if (msg.type === 'command_result') {
        const key = msg.commandId || msg.inReplyTo;
        if (key && this.pending.has(key)) {
          const entry = this.pending.get(key)!;
          clearTimeout(entry.timer);
          this.pending.delete(key);
          entry.resolve(msg.payload);
        }
      }
    });

    ws.on('close', () => {
      clearTimeout(handshakeTimer);
      if (authedSessionId) {
        const current = this.sessions.get(authedSessionId);
        if (current?.ws === ws) {
          this.sessions.delete(authedSessionId);
        }
        // Fail all in-flight commands for this disconnected session
        for (const [cid, pending] of this.pending.entries()) {
          if (pending.sessionId === authedSessionId) {
            clearTimeout(pending.timer);
            this.pending.delete(cid);
            const err = new Error('Browser WebSocket disconnected while command was in flight.');
            (err as Error & { code?: string }).code = 'CONNECTION_LOST';
            pending.reject(err);
          }
        }
        this.opts.onSessionChange?.();
      }
    });
  }

  private sendRaw(ws: WebSocket, type: string, payload: Record<string, unknown>, sessionId?: string): void {
    if (ws.readyState !== 1) return;
    ws.send(JSON.stringify({
      protocolVersion: PROTOCOL_VERSION,
      messageId: `gw_${Date.now()}_${++this.seq}`,
      sessionId: sessionId ?? null,
      type,
      payload
    }));
  }

  listSessions(): BrowserSessionInfo[] {
    return [...this.sessions.values()].map(s => ({ ...s.info }));
  }

  pickSession(requestedSessionId?: string): BrowserSessionInfo | null {
    if (requestedSessionId) {
      return this.sessions.get(requestedSessionId)?.info ?? null;
    }
    const list = this.listSessions();
    if (list.length === 1) return list[0]!;
    if (list.length > 1) {
      // Pick most recently active session if caller did not specify
      return list.sort((a, b) => b.lastSeenAt - a.lastSeenAt)[0]!;
    }
    return null;
  }

  /** Best-effort: tell connected extensions to drop projects from their saved list. */
  async forgetProjectsOnExtensions(projectIds: string[]): Promise<number> {
    let notified = 0;
    for (const sessionId of [...this.sessions.keys()]) {
      try {
        await this.sendCommand(sessionId, 'forget_projects', { projectIds }, { timeoutMs: 5000 });
        notified += 1;
      } catch {
        // Extension offline or older version: it keeps its local list until the user clears it.
      }
    }
    return notified;
  }

  async sendCommand(
    sessionId: string,
    type: string,
    payload: Record<string, unknown>,
    opts: { commandId?: string; timeoutMs?: number } = {}
  ): Promise<Record<string, unknown>> {
    const active = this.sessions.get(sessionId);
    if (!active || active.ws.readyState !== 1) {
      const err = new Error('Browser extension is not connected.');
      (err as Error & { code?: string }).code = 'BROWSER_UNREACHABLE';
      throw err;
    }
    const commandId = opts.commandId || `cmd_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const timeoutMs = Math.max(1000, Math.min(300000, opts.timeoutMs ?? 60000));

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(commandId);
        const err = new Error(`Command ${type} timed out after ${timeoutMs} ms.`);
        (err as Error & { code?: string }).code = 'CONNECTION_LOST';
        reject(err);
      }, timeoutMs);

      this.pending.set(commandId, { resolve, reject, timer, sessionId });
      active.ws.send(JSON.stringify({
        protocolVersion: PROTOCOL_VERSION,
        messageId: commandId,
        commandId,
        sessionId,
        type,
        payload
      }));
    });
  }

  disconnectByCredentialId(credentialId: string): number {
    let closed = 0;
    for (const [sessionId, active] of this.sessions.entries()) {
      if (active.info.credentialId === credentialId) {
        this.sendRaw(active.ws, 'revoked', { reason: 'Credential revoked.' }, sessionId);
        active.ws.close(4005, 'Credential revoked');
        closed++;
      }
    }
    return closed;
  }

  closeAll(): void {
    for (const [, pending] of this.pending.entries()) {
      clearTimeout(pending.timer);
      pending.reject(new Error('Gateway shutting down.'));
    }
    this.pending.clear();
    for (const active of this.sessions.values()) {
      active.ws.close(1001, 'Gateway shutting down');
    }
    this.sessions.clear();
    this.wss.close();
  }
}

(() => {
  // Authenticated loopback WebSocket client for MV3 background coordinator.
  // Remote automation is OFF by default; no network connections occur while disabled.
  const CONFIG_KEY = 'stitch_gateway_config_v1';
  const PROTOCOL_VERSION = 1;
  const BACKOFF_MS = [1000, 2000, 4000, 8000, 16000, 30000];
  const HEARTBEAT_MS = 20000;

  function isAllowedGatewayUrl(rawUrl) {
    try {
      const u = new URL(rawUrl);
      const loopback = u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]';
      if (u.protocol === 'ws:') return loopback;
      if (u.protocol === 'wss:') return true;
      return false;
    } catch {
      return false;
    }
  }

  function createGatewayClient({ coordinator, chrome: chromeApi = globalThis.chrome, WebSocketImpl = globalThis.WebSocket, extensionVersion = '0.5.0', onStatusChange = () => {} }) {
    let config = {
      remoteEnabled: false,
      gatewayUrl: 'ws://127.0.0.1:47831/ws',
      browserSessionId: null,
      token: null,
      pairedAt: null
    };
    let ws = null;
    let status = 'disabled'; // disabled | disconnected | connecting | connected | error
    let lastError = null;
    let attempt = 0;
    let reconnectTimer = null;
    let heartbeatTimer = null;
    let messageSeq = 0;

    function setStatus(next, err = null) {
      status = next;
      lastError = err;
      onStatusChange(getStatus());
    }

    function getStatus() {
      return {
        status,
        remoteEnabled: !!config.remoteEnabled,
        paired: !!(config.token && config.browserSessionId),
        gatewayUrl: config.gatewayUrl,
        browserSessionId: config.browserSessionId,
        pairedAt: config.pairedAt,
        lastError
      };
    }

    async function loadConfig() {
      if (!chromeApi?.storage?.local?.get) return config;
      try {
        const saved = (await chromeApi.storage.local.get(CONFIG_KEY))?.[CONFIG_KEY];
        if (saved && typeof saved === 'object') {
          config = { ...config, ...saved };
        }
      } catch {
        // Keep safe default (remote disabled).
      }
      return config;
    }

    async function saveConfig() {
      if (!chromeApi?.storage?.local?.set) return;
      await chromeApi.storage.local.set({ [CONFIG_KEY]: config });
    }

    function clearTimers() {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
    }

    function sendFrame(type, payload = {}, extra = {}) {
      if (!ws || ws.readyState !== 1) return false;
      const envelope = {
        protocolVersion: PROTOCOL_VERSION,
        messageId: `ext_${Date.now()}_${++messageSeq}`,
        sessionId: config.browserSessionId,
        type,
        payload,
        ...extra
      };
      ws.send(JSON.stringify(envelope));
      return true;
    }

    async function handleCommand(envelope) {
      const { messageId, commandId, type, payload = {} } = envelope;
      const cid = commandId || messageId;
      if (!config.remoteEnabled) {
        sendFrame('command_result', {
          ok: false,
          error: {
            code: 'REMOTE_DISABLED',
            category: 'configuration',
            message: 'Remote execution is disabled in the extension.'
          }
        }, { commandId: cid, inReplyTo: messageId });
        return;
      }

      let result;
      try {
        if (type === 'list_projects') {
          const projects = await coordinator.listProjects({ includeNames: payload.includeNames !== false });
          result = { ok: true, projects };
        } else if (type === 'open_project') {
          const tab = await coordinator.openOrReuseProject({
            projectId: payload.projectId,
            tabId: payload.tabId ?? null,
            openIfMissing: payload.openIfMissing !== false,
            activate: payload.activate === true
          });
          result = { ok: true, tab };
        } else if (type === 'prepare_prompt') {
          result = await coordinator.runPrepare({
            ...payload,
            source: 'remote',
            commandId: cid
          });
        } else if (type === 'clear_prompt') {
          result = await coordinator.runClear({
            ...payload,
            source: 'remote'
          });
        } else if (type === 'cancel_job') {
          result = await coordinator.cancelJob(payload.jobId);
        } else if (type === 'observe_job') {
          result = await coordinator.observeJob(payload.jobId);
        } else if (type === 'resolve_uncertain') {
          result = await coordinator.resolveUncertainLock(payload.projectId, payload.reason);
        } else if (type === 'get_state') {
          result = { ok: true, state: await coordinator.getState() };
        } else {
          result = {
            ok: false,
            error: { code: 'VERSION_MISMATCH', category: 'compatibility', message: `Unsupported command type: ${type}` }
          };
        }
      } catch (e) {
        result = {
          ok: false,
          error: { code: e.code || 'VERIFICATION_FAILED', category: 'browser', message: e.message || String(e) }
        };
      }

      sendFrame('command_result', result, { commandId: cid, inReplyTo: messageId });
    }

    function scheduleReconnect() {
      clearTimers();
      if (!config.remoteEnabled || !config.token) {
        setStatus('disabled');
        return;
      }
      const base = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)];
      attempt++;
      const jitter = Math.floor(Math.random() * Math.min(500, base * 0.2));
      reconnectTimer = setTimeout(() => connect(), base + jitter);
    }

    function disconnect(nextStatus = 'disconnected') {
      clearTimers();
      if (ws) {
        try {
          ws.onclose = null;
          ws.onerror = null;
          ws.onmessage = null;
          ws.close();
        } catch {
          // Ignore close errors.
        }
        ws = null;
      }
      setStatus(nextStatus);
    }

    function connect() {
      clearTimers();
      if (!config.remoteEnabled) {
        disconnect('disabled');
        return;
      }
      if (!config.token || !config.browserSessionId) {
        setStatus('disconnected', 'Pairing required before connecting.');
        return;
      }
      if (!isAllowedGatewayUrl(config.gatewayUrl)) {
        setStatus('error', 'Gateway URL must use ws:// on loopback or wss://.');
        return;
      }
      if (!WebSocketImpl) {
        setStatus('error', 'WebSocket API unavailable.');
        return;
      }

      setStatus('connecting');
      const socket = new WebSocketImpl(config.gatewayUrl);
      ws = socket;

      socket.onopen = () => {
        attempt = 0;
        // Authenticate via first-frame hello message; never place bearer tokens in the URL.
        sendFrame('hello', {
          token: config.token,
          extensionVersion,
          capabilities: ['prepare', 'submit', 'clear', 'open_project', 'observe_snapshot', 'popup_independent']
        });
        heartbeatTimer = setInterval(() => {
          sendFrame('ping', { ts: Date.now() });
        }, HEARTBEAT_MS);
      };

      socket.onmessage = event => {
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }
        if (msg.type === 'hello_ack') {
          if (msg.payload?.ok) {
            setStatus('connected');
          } else {
            const errMsg = msg.payload?.error?.message || 'Gateway rejected authentication.';
            setStatus('error', errMsg);
            disconnect('error');
          }
          return;
        }
        if (msg.type === 'pong') return;
        if (msg.type === 'revoked') {
          config.token = null;
          config.remoteEnabled = false;
          saveConfig().catch(() => {});
          disconnect('disabled');
          setStatus('disabled', 'Credential revoked by gateway.');
          return;
        }
        handleCommand(msg);
      };

      socket.onerror = () => {
        lastError = 'Gateway WebSocket error.';
      };

      socket.onclose = () => {
        ws = null;
        if (config.remoteEnabled) {
          setStatus('disconnected', lastError || 'Gateway connection closed.');
          scheduleReconnect();
        } else {
          setStatus('disabled');
        }
      };
    }

    function forwardJobEvent(event) {
      if (status === 'connected') {
        sendFrame('job_event', event, { jobId: event.jobId, sequence: event.seq });
      }
    }

    async function configure({ gatewayUrl, token, browserSessionId, remoteEnabled } = {}) {
      await loadConfig();
      if (gatewayUrl !== undefined) {
        if (!isAllowedGatewayUrl(gatewayUrl)) {
          throw new Error('Gateway URL must be loopback ws:// or wss://.');
        }
        config.gatewayUrl = gatewayUrl;
      }
      if (token !== undefined) config.token = token;
      if (browserSessionId !== undefined) config.browserSessionId = browserSessionId;
      if (token && browserSessionId) config.pairedAt = Date.now();
      if (remoteEnabled !== undefined) config.remoteEnabled = !!remoteEnabled;
      await saveConfig();
      if (config.remoteEnabled && config.token) {
        connect();
      } else {
        disconnect(config.remoteEnabled ? 'disconnected' : 'disabled');
      }
      return getStatus();
    }

    async function pairWithCode({ gatewayHttpUrl = 'http://127.0.0.1:47831', pairingCode, enableRemote = true }) {
      const httpUrl = new URL('/api/v1/pairing/exchange', gatewayHttpUrl);
      const loopback = httpUrl.hostname === '127.0.0.1' || httpUrl.hostname === 'localhost' || httpUrl.hostname === '[::1]';
      if (httpUrl.protocol !== 'https:' && !(httpUrl.protocol === 'http:' && loopback)) {
        throw new Error('Pairing URL must be loopback http:// or https://.');
      }
      const res = await fetch(httpUrl.href, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pairingCode: String(pairingCode || '').trim(), extensionVersion })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.token || !data.browserSessionId) {
        throw new Error(data?.error?.message || `Pairing failed (HTTP ${res.status}).`);
      }
      const wsProto = httpUrl.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${wsProto}//${httpUrl.host}/ws`;
      return configure({
        gatewayUrl: wsUrl,
        token: data.token,
        browserSessionId: data.browserSessionId,
        remoteEnabled: enableRemote
      });
    }

    async function unpair() {
      await loadConfig();
      config.token = null;
      config.browserSessionId = null;
      config.pairedAt = null;
      config.remoteEnabled = false;
      await saveConfig();
      disconnect('disabled');
      return getStatus();
    }

    async function start() {
      await loadConfig();
      if (config.remoteEnabled && config.token) {
        connect();
      } else {
        setStatus('disabled');
      }
    }

    return {
      start,
      connect,
      disconnect,
      configure,
      pairWithCode,
      unpair,
      getStatus,
      forwardJobEvent
    };
  }

  const api = { createGatewayClient, isAllowedGatewayUrl, CONFIG_KEY, PROTOCOL_VERSION };
  globalThis.StitchGatewayClient = api;
  if (typeof module !== 'undefined') module.exports = api;
})();

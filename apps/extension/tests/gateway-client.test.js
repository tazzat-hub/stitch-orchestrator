const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createGatewayClient, isAllowedGatewayUrl } = require('../gateway-client.js');

function fakeWsFactory() {
  const sockets = [];
  class FakeWS {
    constructor(url) {
      this.url = url;
      this.readyState = 1;
      this.sent = [];
      sockets.push(this);
      setImmediate(() => this.onopen?.());
    }
    send(data) { this.sent.push(JSON.parse(data)); }
    close() { this.readyState = 3; this.onclose?.(); }
    receive(obj) { this.onmessage?.({ data: JSON.stringify(obj) }); }
  }
  return { FakeWS, sockets };
}

test('URL policy permits loopback ws:// and any wss://, rejects remote ws://', () => {
  assert.equal(isAllowedGatewayUrl('ws://127.0.0.1:47831/ws'), true);
  assert.equal(isAllowedGatewayUrl('ws://localhost:47831/ws'), true);
  assert.equal(isAllowedGatewayUrl('wss://bridge.example.test/ws'), true);
  assert.equal(isAllowedGatewayUrl('ws://192.168.1.50:47831/ws'), false);
  assert.equal(isAllowedGatewayUrl('http://127.0.0.1:47831/ws'), false);
});

test('remote execution is disabled by default with zero WebSocket connections', async () => {
  const { FakeWS, sockets } = fakeWsFactory();
  const client = createGatewayClient({
    coordinator: {},
    chrome: { storage: { local: { async get() { return {}; }, async set() {} } } },
    WebSocketImpl: FakeWS
  });
  await client.start();
  assert.equal(client.getStatus().status, 'disabled');
  assert.equal(sockets.length, 0);
});

test('authenticates via first-frame hello (never in URL), handles commands, and respects kill switch', async () => {
  const { FakeWS, sockets } = fakeWsFactory();
  const store = {};
  const dispatched = [];
  const coordinator = {
    async listProjects() { return [{ projectId: 'demo1', tabId: 11 }]; },
    async runPrepare(req) { dispatched.push(req); return { ok: true, job: { jobId: 'j1', state: 'prepared' } }; }
  };
  const client = createGatewayClient({
    coordinator,
    chrome: {
      storage: {
        local: {
          async get(k) { return { [k]: store[k] }; },
          async set(o) { Object.assign(store, o); }
        }
      }
    },
    WebSocketImpl: FakeWS
  });

  await client.configure({
    gatewayUrl: 'ws://127.0.0.1:47831/ws',
    browserSessionId: 'bs_1',
    token: 'tok_secret_test',
    remoteEnabled: true
  });
  await new Promise(r => setImmediate(r));

  assert.equal(sockets.length, 1);
  assert.equal(sockets[0].url, 'ws://127.0.0.1:47831/ws'); // Token never in URL!
  assert.equal(sockets[0].sent[0].type, 'hello');
  assert.equal(sockets[0].sent[0].payload.token, 'tok_secret_test');

  sockets[0].receive({ type: 'hello_ack', payload: { ok: true } });
  assert.equal(client.getStatus().status, 'connected');

  sockets[0].receive({
    messageId: 'gw-1',
    commandId: 'cmd-1',
    type: 'prepare_prompt',
    payload: { projectId: 'demo1', prompt: 'Hello' }
  });
  await new Promise(r => setImmediate(r));
  assert.equal(dispatched.length, 1);
  assert.equal(dispatched[0].source, 'remote');
  assert.equal(sockets[0].sent.at(-1).type, 'command_result');
  assert.equal(sockets[0].sent.at(-1).payload.ok, true);

  // Kill switch immediately disconnects and stops remote work
  await client.configure({ remoteEnabled: false });
  assert.equal(client.getStatus().status, 'disabled');
});

test('revocation frame clears token and disables remote execution', async () => {
  const { FakeWS, sockets } = fakeWsFactory();
  const store = {};
  const client = createGatewayClient({
    coordinator: {},
    chrome: {
      storage: {
        local: {
          async get(k) { return { [k]: store[k] }; },
          async set(o) { Object.assign(store, o); }
        }
      }
    },
    WebSocketImpl: FakeWS
  });
  await client.configure({
    gatewayUrl: 'ws://127.0.0.1:47831/ws',
    browserSessionId: 'bs_2',
    token: 'tok_revokable',
    remoteEnabled: true
  });
  await new Promise(r => setImmediate(r));
  sockets[0].receive({ type: 'hello_ack', payload: { ok: true } });
  sockets[0].receive({ type: 'revoked' });
  assert.equal(client.getStatus().paired, false);
  assert.equal(client.getStatus().remoteEnabled, false);
  assert.equal(client.getStatus().status, 'disabled');
});

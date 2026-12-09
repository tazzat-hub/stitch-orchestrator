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

test('1-click localhost pairing opens approval tab, polls until approved, and connects', async () => {
  const { FakeWS, sockets } = fakeWsFactory();
  const store = {};
  const openedTabs = [];
  let pollCount = 0;

  const fakeFetch = async (url, opts) => {
    if (url.endsWith('/api/v1/pairing/request') && opts.method === 'POST') {
      return {
        ok: true,
        status: 201,
        async json() {
          return {
            ok: true,
            requestId: 'pair_abc123',
            pollToken: 'poll_secret_1',
            expiresAt: Date.now() + 30000,
            approveUrl: 'http://127.0.0.1:47831/?approve=pair_abc123'
          };
        }
      };
    }
    if (url.includes('/api/v1/pairing/request/pair_abc123') && opts.method === 'GET') {
      assert.equal(opts.headers['X-Pairing-Poll-Token'], 'poll_secret_1');
      pollCount++;
      if (pollCount === 1) {
        return { ok: true, status: 200, async json() { return { ok: true, status: 'pending' }; } };
      }
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true, status: 'approved', browserSessionId: 'bs_oneclick', token: 'tok_oneclick' };
        }
      };
    }
    throw new Error('Unexpected fetch: ' + url);
  };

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

  const req = await client.requestOneClickPair({
    gatewayHttpUrl: 'http://127.0.0.1:47831',
    openApprovalTab: async url => { openedTabs.push(url); },
    fetchImpl: fakeFetch,
    pollIntervalMs: 10
  });
  assert.equal(req.requestId, 'pair_abc123');
  assert.deepEqual(openedTabs, ['http://127.0.0.1:47831/?approve=pair_abc123']);

  const done = await req.completion;
  assert.equal(done.ok, true);
  assert.equal(done.status, 'approved');
  assert.equal(client.getStatus().paired, true);
  assert.equal(client.getStatus().browserSessionId, 'bs_oneclick');
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0].url, 'ws://127.0.0.1:47831/ws');

  // Reject non-loopback 1-click pairing
  await assert.rejects(
    () => client.requestOneClickPair({ gatewayHttpUrl: 'https://lan-host.example.test:47831', fetchImpl: fakeFetch }),
    /loopback/i
  );

  client.disconnect('disabled');
});

test('duplicate start() or connect() never leaves two competing sockets or a reconnect loop', async () => {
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
    browserSessionId: 'bs_dup',
    token: 'tok_dup',
    remoteEnabled: true
  });
  await new Promise(r => setImmediate(r));
  sockets[0].receive({ type: 'hello_ack', payload: { ok: true } });
  assert.equal(client.getStatus().status, 'connected');

  // Calling start() while already connected must be a no-op
  await client.start();
  assert.equal(sockets.length, 1);

  // Explicit reconnect closes/detaches socket 0 quietly so stale onclose cannot clobber socket 1
  client.connect();
  await new Promise(r => setImmediate(r));
  assert.equal(sockets.length, 2);
  assert.equal(sockets[0].readyState, 3);
  sockets[1].receive({ type: 'hello_ack', payload: { ok: true } });
  assert.equal(client.getStatus().status, 'connected');

  client.disconnect('disabled');
});

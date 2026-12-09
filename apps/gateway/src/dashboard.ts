// Self-contained optional local operational dashboard (served at / by the gateway).
// Zero external CDNs, zero telemetry, dark Stitch charcoal/lavender aesthetic.
// On loopback (!allowLan), uses an HttpOnly SameSite=Strict session cookie + Sec-Fetch-Site + X-Stitch-CSRF header.
// On LAN (allowLan), falls back to explicit Bearer token unlock (stored in sessionStorage only, never URLs).

export interface DashboardRenderOptions {
  loopbackAutoAuth?: boolean;
  csrfToken?: string | null;
}

function escapeHtmlAttr(value: string): string {
  return value.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] || ch);
}

export function renderDashboardHtml(version: string, opts: DashboardRenderOptions = {}): string {
  const loopbackAutoAuth = Boolean(opts.loopbackAutoAuth && opts.csrfToken);
  const safeVersion = escapeHtmlAttr(version);
  const safeCsrf = loopbackAutoAuth && opts.csrfToken ? escapeHtmlAttr(opts.csrfToken) : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="stitch-csrf" content="${safeCsrf}">
<meta name="stitch-loopback-auth" content="${loopbackAutoAuth ? '1' : '0'}">
<title>Stitch Orchestrator Gateway — Local Dashboard</title>
<style>
:root{color-scheme:dark;--bg:#1b1c1e;--surface:#242528;--border:#36373a;--text:#f1f1f1;--muted:#a4a6ac;--lavender:#a69af5;--cyan:#5aa5bd;--error:#f2a3a3;--warn:#e8c68a;--ok:#7fd9a8;font:13px/1.5 "Segoe UI",system-ui,sans-serif;background:var(--bg);color:var(--text)}
*{box-sizing:border-box}body{margin:0;padding:20px;max-width:1100px;margin-inline:auto}
header{display:flex;align-items:center;justify-content:space-between;gap:12px;border-bottom:1px solid var(--border);padding-bottom:14px;margin-bottom:18px;flex-wrap:wrap}
h1{font-size:17px;margin:0;display:flex;align-items:center;gap:10px;flex-wrap:wrap}h2{font-size:14px;margin:0 0 10px}
.pill{font-size:11px;padding:2px 9px;border-radius:999px;border:1px solid var(--border);color:var(--muted)}
.pill.ok{border-color:var(--ok);color:var(--ok)}.pill.warn{border-color:var(--warn);color:var(--warn)}.pill.err{border-color:var(--error);color:var(--error)}.pill.info{border-color:var(--cyan);color:var(--cyan)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(310px,1fr));gap:14px;margin-bottom:16px}
.card{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:14px}
.card.highlight{border-color:var(--lavender);box-shadow:0 0 0 1px rgba(166,154,245,.25)}
.row{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
button{background:#2f3034;color:var(--text);border:1px solid var(--border);border-radius:999px;padding:6px 13px;cursor:pointer;font:inherit;font-size:12px}
button:hover{border-color:var(--lavender)}button.primary{background:var(--lavender);color:#141418;border-color:var(--lavender);font-weight:600}
button.danger{border-color:var(--error);color:var(--error)}
input{background:#191a1c;color:var(--text);border:1px solid var(--border);border-radius:8px;padding:6px 10px;font:inherit;font-size:12px;width:100%}
table{width:100%;border-collapse:collapse;font-size:12px}th,td{text-align:left;padding:7px 6px;border-bottom:1px solid var(--border);vertical-align:top}
th{color:var(--muted);font-weight:500}code{font-family:ui-monospace,Consolas,monospace;font-size:11px;color:#d6d0ff}
.muted{color:var(--muted);font-size:12px}pre{background:#161719;border:1px solid var(--border);border-radius:8px;padding:10px;overflow:auto;max-height:220px;font:11px/1.45 ui-monospace,monospace}
.req-item{padding:10px;border:1px solid var(--border);border-radius:10px;background:#1d1e21;margin-top:8px}
.req-item.targeted{border-color:var(--lavender);background:#22212c}
</style>
</head>
<body>
<header>
  <h1>
    Stitch Orchestrator Gateway
    <span class="pill">v${safeVersion}</span>
    <span id="healthPill" class="pill">Checking…</span>
    ${loopbackAutoAuth ? '<span class="pill info">Loopback session</span>' : ''}
  </h1>
  <div class="row">
    <button id="refreshBtn" type="button">Refresh</button>
    <button id="logoutBtn" type="button" hidden>Lock UI</button>
  </div>
</header>

<section id="authCard" class="card" style="margin-bottom:16px" ${loopbackAutoAuth ? 'hidden' : ''}>
  <h2>Authenticate dashboard session</h2>
  <p class="muted" style="margin:0 0 8px">Paste your gateway bearer token (stored in sessionStorage only, never sent in URLs). Check your local gateway <code>runtime-state.json</code> file to locate it.</p>
  <div class="row" style="flex-wrap:nowrap">
    <input id="tokenInput" type="password" placeholder="soa_..." autocomplete="off">
    <button id="saveTokenBtn" class="primary" type="button">Unlock</button>
  </div>
  <div id="authErr" class="muted" style="color:var(--error);margin-top:6px"></div>
</section>

<div id="app" ${loopbackAutoAuth ? '' : 'hidden'}>
  <section id="pendingPairCard" class="card highlight" style="margin-bottom:16px" hidden>
    <div class="row">
      <h2>Pending Chrome extension pairing request</h2>
      <span class="pill info">Explicit local approval</span>
    </div>
    <p class="muted" style="margin:0 0 6px">Approve only if you just clicked <strong>1-click connect</strong> in the Stitch Orchestrator extension popup.</p>
    <div id="pendingPairList"></div>
    <div id="pendingPairMsg" class="muted" style="margin-top:8px"></div>
  </section>

  <div class="grid">
    <section class="card">
      <div class="row"><h2>Browser sessions</h2><button id="pairBtn" class="primary" type="button">Generate pairing code</button></div>
      <div id="pairBox" class="muted" style="margin:8px 0"></div>
      <div id="sessionsList" class="muted">No browser sessions connected.</div>
    </section>

    <section class="card">
      <h2>Project locks &amp; safety</h2>
      <p class="muted" style="margin:0 0 8px">Official Stitch MCP locking is cooperative. Uncertain locks stay blocked until explicitly reconciled.</p>
      <div id="locksList" class="muted">No active locks.</div>
    </section>

    <section class="card">
      <h2>Credentials</h2>
      <div id="credsList" class="muted">Loading…</div>
    </section>
  </div>

  <section class="card" style="margin-bottom:16px">
    <h2>Recent jobs</h2>
    <table>
      <thead><tr><th>Job ID</th><th>Project</th><th>Mode</th><th>State</th><th>Submitted</th><th>Error / Info</th></tr></thead>
      <tbody id="jobsBody"><tr><td colspan="6" class="muted">No jobs yet.</td></tr></tbody>
    </table>
  </section>

  <section class="card">
    <h2>Diagnostics snapshot</h2>
    <pre id="diagPre">{}</pre>
  </section>
</div>

<script>
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const loopbackAutoAuth = document.querySelector('meta[name="stitch-loopback-auth"]')?.content === '1';
const csrfToken = document.querySelector('meta[name="stitch-csrf"]')?.content || '';
let token = sessionStorage.getItem('stitch_gw_token') || '';
let targetApproveId = new URLSearchParams(window.location.search).get('approve') || '';

async function api(path, opts = {}) {
  const method = (opts.method || 'GET').toUpperCase();
  const headers = Object.assign({}, opts.headers || {});
  if (opts.body !== undefined && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers['Authorization'] = 'Bearer ' + token;
  } else if (loopbackAutoAuth && csrfToken && method !== 'GET' && method !== 'HEAD') {
    headers['X-Stitch-CSRF'] = csrfToken;
  }
  const res = await fetch(path, Object.assign({ credentials: 'same-origin' }, opts, { method, headers }));
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || ('HTTP ' + res.status));
  return data;
}

async function checkHealth() {
  try {
    const h = await fetch('/health', { credentials: 'same-origin' }).then(r => r.json());
    $('healthPill').textContent = h.ok ? ('Healthy · ' + h.connectedBrowsers + ' browser(s)') : 'Degraded';
    $('healthPill').className = 'pill ' + (h.connectedBrowsers > 0 ? 'ok' : 'warn');
  } catch {
    $('healthPill').textContent = 'Offline';
    $('healthPill').className = 'pill err';
  }
}

function renderPendingRequests(requests) {
  const card = $('pendingPairCard');
  const list = $('pendingPairList');
  if (!requests || requests.length === 0) {
    if (targetApproveId) {
      card.hidden = false;
      list.innerHTML = '<div class="muted">Pairing request <code>' + esc(targetApproveId) + '</code> has expired or was already handled. Click 1-click connect in the extension again if needed.</div>';
    } else {
      card.hidden = true;
      list.innerHTML = '';
    }
    return;
  }
  card.hidden = false;
  list.innerHTML = requests.map(r => {
    const secLeft = Math.max(0, Math.round((r.expiresAt - Date.now()) / 1000));
    const isTarget = targetApproveId && r.requestId === targetApproveId;
    return '<div class="req-item' + (isTarget ? ' targeted' : '') + '">' +
      '<div class="row">' +
        '<div><strong>Extension</strong> <code>' + esc(r.extensionId) + '</code> · v' + esc(r.extensionVersion) +
        ' <span class="muted">(request <code>' + esc(r.requestId) + '</code> · expires in ' + esc(String(secLeft)) + 's)</span></div>' +
        '<div class="row">' +
          '<button class="primary" type="button" data-approve="' + esc(r.requestId) + '">Approve pairing</button>' +
          '<button class="danger" type="button" data-reject="' + esc(r.requestId) + '">Reject</button>' +
        '</div>' +
      '</div>' +
    '</div>';
  }).join('');

  list.querySelectorAll('button[data-approve]').forEach(btn => {
    btn.addEventListener('click', () => handlePairingDecision(btn.dataset.approve, 'approve'));
  });
  list.querySelectorAll('button[data-reject]').forEach(btn => {
    btn.addEventListener('click', () => handlePairingDecision(btn.dataset.reject, 'reject'));
  });
}

async function handlePairingDecision(requestId, action) {
  const msg = $('pendingPairMsg');
  try {
    msg.textContent = action === 'approve' ? 'Approving pairing request…' : 'Rejecting pairing request…';
    await api('/api/v1/pairing/requests/' + encodeURIComponent(requestId) + '/' + action, {
      method: 'POST',
      body: '{}'
    });
    if (targetApproveId === requestId) {
      targetApproveId = '';
      try {
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete('approve');
        window.history.replaceState({}, '', cleanUrl.pathname + cleanUrl.search);
      } catch {}
    }
    msg.textContent = action === 'approve'
      ? 'Approved! Waiting for Chrome extension to finish connecting…'
      : 'Rejected pairing request.';
    await refreshAll();
    if (action === 'approve') {
      setTimeout(() => { refreshAll(); }, 1500);
    }
  } catch (e) {
    msg.textContent = 'Error: ' + e.message;
  }
}

async function refreshAll() {
  await checkHealth();
  if (!token && !loopbackAutoAuth) {
    $('authCard').hidden = false;
    $('app').hidden = true;
    $('logoutBtn').hidden = true;
    return;
  }
  try {
    const [sessions, jobs, locks, creds, doctor, pending] = await Promise.all([
      api('/api/v1/sessions'),
      api('/api/v1/jobs'),
      api('/api/v1/locks'),
      api('/api/v1/credentials'),
      api('/api/v1/doctor'),
      api('/api/v1/pairing/requests')
    ]);
    $('authCard').hidden = true;
    $('app').hidden = false;
    $('logoutBtn').hidden = !token;
    $('authErr').textContent = '';

    renderPendingRequests(pending.requests || []);

    $('sessionsList').innerHTML = sessions.sessions.length
      ? sessions.sessions.map(s => '<div><code>' + esc(s.sessionId) + '</code> · v' + esc(s.extensionVersion) + '</div>').join('')
      : 'No paired Chrome extension connected.';

    $('locksList').innerHTML = locks.locks.length
      ? locks.locks.map(l => '<div><code>' + esc(l.projectId) + '</code> · ' + (l.uncertain ? '<span class="pill err">UNCERTAIN</span>' : '<span class="pill warn">locked</span>') + ' (' + esc(l.owner) + ')</div>').join('')
      : 'No active locks.';

    $('credsList').innerHTML = creds.credentials.map(c =>
      '<div class="row" style="padding:4px 0;border-bottom:1px solid var(--border)">' +
      '<span><code>' + esc(c.kind) + '</code> ' + esc(c.label) + (c.revokedAt ? ' (revoked)' : '') + '</span>' +
      (!c.revokedAt ? '<button class="danger" type="button" data-revoke="' + esc(c.id) + '">Revoke</button>' : '') +
      '</div>'
    ).join('') || 'None.';
    $('credsList').querySelectorAll('button[data-revoke]').forEach(btn => {
      btn.addEventListener('click', () => window.revokeCred(btn.dataset.revoke));
    });

    $('jobsBody').innerHTML = jobs.jobs.length
      ? jobs.jobs.map(j => '<tr><td><code>' + esc(j.jobId) + '</code></td><td><code>' + esc(j.projectId) + '</code></td><td>' + esc(j.mode) + '</td><td><code>' + esc(j.state) + '</code></td><td>' + esc(String(Boolean(j.promptSubmitted))) + '</td><td class="muted">' + (j.error ? esc(j.error.code + ': ' + j.error.message) : esc(j.chips.length + ' chip(s)')) + '</td></tr>').join('')
      : '<tr><td colspan="6" class="muted">No jobs recorded yet.</td></tr>';

    $('diagPre').textContent = JSON.stringify(doctor, null, 2);
  } catch (e) {
    $('authErr').textContent = 'Auth failed: ' + e.message;
    $('authCard').hidden = false;
    $('app').hidden = true;
  }
}

window.revokeCred = async function(id) {
  if (!confirm('Revoke credential ' + id + '? Active connections using it will be closed immediately.')) return;
  await api('/api/v1/credentials/' + encodeURIComponent(id) + '/revoke', { method: 'POST', body: '{}' });
  refreshAll();
};

$('saveTokenBtn').addEventListener('click', () => {
  token = $('tokenInput').value.trim();
  sessionStorage.setItem('stitch_gw_token', token);
  $('tokenInput').value = '';
  refreshAll();
});
$('logoutBtn').addEventListener('click', () => {
  token = '';
  sessionStorage.removeItem('stitch_gw_token');
  refreshAll();
});
$('refreshBtn').addEventListener('click', refreshAll);
$('pairBtn').addEventListener('click', async () => {
  try {
    const res = await api('/api/v1/pairing/code', { method: 'POST', body: '{}' });
    const mins = Math.max(1, Math.round((res.expiresAt - Date.now()) / 60000));
    $('pairBox').innerHTML = 'One-time code (expires in ' + esc(String(mins)) + ' min): <code>' + esc(res.pairingCode) + '</code>';
  } catch (e) {
    $('pairBox').textContent = 'Error: ' + e.message;
  }
});

refreshAll();
setInterval(() => {
  if (!document.hidden && (token || loopbackAutoAuth)) {
    api('/api/v1/pairing/requests').then(p => renderPendingRequests(p.requests || [])).catch(() => {});
  }
}, 3000);
</script>
</body>
</html>`;
}

// Self-contained optional local operational dashboard (served at / by the gateway).
// Zero external CDNs, zero external fonts, zero telemetry; dark Stitch charcoal/lavender aesthetic.
// On loopback (!allowLan), uses an HttpOnly SameSite=Strict session cookie + Sec-Fetch-Site + X-Stitch-CSRF header.
// On LAN (allowLan), falls back to explicit Bearer token unlock (stored in sessionStorage only, never URLs).

export interface DashboardRenderOptions {
  loopbackAutoAuth?: boolean;
  csrfToken?: string | null;
}

const REPO_URL = 'https://github.com/Tazzat-Lab/stitch-orchestrator';
const DOCS_URL = 'https://github.com/Tazzat-Lab/stitch-orchestrator/blob/main/docs/GETTING-STARTED.md';
const GUIDE_URL = 'https://github.com/Tazzat-Lab/stitch-orchestrator#readme';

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
:root{
  color-scheme:dark;
  --bg:#202123;
  --surface-lowest:#1b1c1e;
  --surface-low:#252628;
  --surface:#292a2c;
  --surface-high:#303134;
  --border:#36373a;
  --border-strong:#45464a;
  --text:#f1f1f1;
  --secondary:#b4b5b9;
  --muted:#85868b;
  --primary:#eeeef0;
  --on-primary:#202123;
  --lavender:#a69af5;
  --violet:#8065b6;
  --cyan-bg:#1a2b33;
  --cyan-border:#416777;
  --cyan-text:#9ed6eb;
  --ok-bg:#182c25;
  --ok-border:#2b5243;
  --ok-text:#8be0b5;
  --warn-bg:#2c261b;
  --warn-border:#5b4b2a;
  --warn-text:#e8c68a;
  --err-bg:#3a2324;
  --err-border:#6b3436;
  --err-text:#f2a3a3;
  --ease:cubic-bezier(0.2,0,0,1);
  --font-sans:"Segoe UI",Roboto,system-ui,-apple-system,sans-serif;
  --font-mono:"Cascadia Code",Consolas,ui-monospace,SFMono-Regular,monospace;
  background:var(--bg);
  color:var(--text);
  font:13px/1.48 var(--font-sans);
}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;padding:20px 24px 36px;max-width:1240px;margin-inline:auto;-webkit-font-smoothing:antialiased}
.shell{display:flex;flex-direction:column;gap:16px}
.num{font-variant-numeric:tabular-nums}
.mono{font-family:var(--font-mono);font-size:12px}
code{font-family:var(--font-mono);font-size:11.5px;color:#dad4ff}
h1{font-size:18px;line-height:24px;letter-spacing:-0.1px;font-weight:500;margin:0;white-space:nowrap}
h2{font-size:14px;line-height:20px;font-weight:500;margin:0}
h3{font-size:12.5px;line-height:18px;font-weight:600;margin:0;color:var(--text)}
p{margin:0}
a{color:var(--lavender);text-decoration:none}
a:hover{text-decoration:underline}
.muted{color:var(--secondary);font-size:12px;line-height:17px}
.sub{color:var(--muted);font-size:11px;line-height:15px}
.row{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.cluster{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}

/* Header */
header{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding-bottom:14px;border-bottom:1px solid var(--border)}
.brand-box{width:36px;height:36px;border-radius:10px;background:var(--surface);border:1px solid var(--border);display:inline-flex;align-items:center;justify-content:center;flex:none}
.brand-box svg{width:24px;height:24px;display:block}
.link-btn{display:inline-flex;align-items:center;gap:6px;padding:5px 11px;border-radius:999px;background:var(--surface-low);border:1px solid var(--border);color:var(--secondary);font:500 11.5px/16px var(--font-sans);text-decoration:none;white-space:nowrap;transition:border-color 150ms var(--ease),color 150ms var(--ease),background 150ms var(--ease)}
.link-btn:hover{color:var(--text);border-color:var(--border-strong);background:var(--surface);text-decoration:none}
.link-btn svg{width:13px;height:13px;flex:none;stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}

/* Pills & status dots */
.pill{display:inline-flex;align-items:center;gap:6px;font-size:11px;line-height:15px;font-weight:500;letter-spacing:0.1px;padding:3px 10px;border-radius:999px;background:var(--surface);border:1px solid var(--border);color:var(--secondary);white-space:nowrap}
.pill.ok{background:var(--ok-bg);border-color:var(--ok-border);color:var(--ok-text)}
.pill.info{background:var(--cyan-bg);border-color:var(--cyan-border);color:var(--cyan-text)}
.pill.warn{background:var(--warn-bg);border-color:var(--warn-border);color:var(--warn-text)}
.pill.err{background:var(--err-bg);border-color:var(--err-border);color:var(--err-text)}
.pill.lav{background:var(--surface);border-color:var(--border);color:var(--lavender)}
.pill.light{background:var(--surface);border-color:var(--border);color:var(--text)}
.dot{width:6px;height:6px;border-radius:50%;flex:none;background:var(--muted)}
.dot.ok{background:var(--ok-text)}
.dot.warn{background:var(--warn-text)}
.dot.err{background:var(--err-text)}
.dot.lav{background:var(--lavender)}
.sse-pill{display:inline-flex;align-items:center;gap:7px;padding:4px 11px;border-radius:999px;background:var(--surface-low);border:1px solid var(--border);font-size:11px;color:var(--secondary);white-space:nowrap}
@keyframes sse-pulse{0%,100%{opacity:1}50%{opacity:.4}}
.sse-dot{width:7px;height:7px;border-radius:50%;background:var(--lavender);flex:none;animation:sse-pulse 2.8s ease-in-out infinite}
.sse-dot.off{background:var(--warn-text);animation:none}
@media(prefers-reduced-motion:reduce){.sse-dot{animation:none}*{transition:none!important}}

/* Buttons & inputs */
button{display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:6px 13px;border-radius:999px;background:var(--surface);border:1px solid var(--border);color:var(--text);font:500 12px/16px var(--font-sans);cursor:pointer;white-space:nowrap;transition:background 150ms var(--ease),border-color 150ms var(--ease),color 150ms var(--ease),opacity 150ms var(--ease)}
button:hover:not(:disabled){background:var(--surface-high);border-color:var(--border-strong)}
button:focus-visible,input:focus-visible,summary:focus-visible,a:focus-visible{outline:2px solid var(--lavender);outline-offset:2px}
button:disabled{opacity:.45;cursor:not-allowed}
button svg{width:14px;height:14px;flex:none;stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
button.primary{background:var(--primary);color:var(--on-primary);border-color:var(--primary);font-weight:600}
button.primary:hover:not(:disabled){background:#ffffff;border-color:#ffffff}
button.lavender{background:var(--lavender);color:var(--on-primary);border-color:var(--lavender);font-weight:600}
button.lavender:hover:not(:disabled){background:#b6acfa;border-color:#b6acfa}
button.danger{background:var(--surface);border-color:var(--err-text);color:var(--err-text);padding:4px 10px;font-size:11px}
button.danger:hover:not(:disabled){background:var(--err-bg);border-color:var(--err-text)}
button.subtle{padding:4px 10px;font-size:11px;color:var(--secondary)}
button.subtle:hover:not(:disabled){color:var(--text)}
input{background:var(--surface-lowest);color:var(--text);border:1px solid var(--border);border-radius:10px;padding:8px 12px;font:12px/18px var(--font-sans);width:100%}
input:hover{border-color:var(--border-strong)}

/* Cards & layout grids */
.card{background:var(--surface-low);border:1px solid var(--border);border-radius:16px;padding:16px;display:flex;flex-direction:column;gap:12px;min-width:0}
.kpi-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
.kpi{background:var(--surface-low);border:1px solid var(--border);border-radius:12px;padding:12px 16px;display:flex;flex-direction:column;gap:4px;min-width:0}
.kpi-label{font-size:11px;font-weight:500;color:var(--secondary);letter-spacing:0.1px}
.kpi-row{display:flex;align-items:baseline;justify-content:space-between;gap:8px;flex-wrap:wrap}
.kpi-val{font-size:18px;line-height:24px;font-weight:500;color:var(--text)}
.kpi-sub{font-size:12px;color:var(--secondary);white-space:nowrap}
.kpi-sub.lav{color:var(--lavender)}
.kpi-sub.ok{color:var(--ok-text)}
.kpi-sub.err{color:var(--err-text)}
.kpi-sub.warn{color:var(--warn-text)}

/* Pairing spotlight */
.spotlight{background:radial-gradient(90% 120% at 15% 0%,rgba(166,154,245,0.09) 0%,transparent 65%),var(--surface-low);border:1px solid var(--lavender);border-radius:16px;padding:14px 16px;display:flex;flex-direction:column;gap:10px}
.req-item{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:10px 12px;border-radius:12px;background:rgba(27,28,30,0.68);border:1px solid var(--border)}
.req-item.targeted{border-color:var(--lavender);background:rgba(166,154,245,0.08)}
.ext-icon{width:36px;height:36px;border-radius:10px;background:var(--surface);border:1px solid var(--lavender);display:inline-flex;align-items:center;justify-content:center;color:var(--lavender);flex:none}
.ext-icon svg{width:18px;height:18px;stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}

/* Middle 2-column grid */
.mid-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px;align-items:stretch}
.stack{display:flex;flex-direction:column;gap:12px;min-width:0}
.stack .card:last-child{flex:1}
.well{background:var(--surface-lowest);border:1px solid var(--border);border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:8px}
.code-well{background:var(--surface-lowest);border:1px solid var(--lavender);border-radius:12px;padding:10px 12px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.code-value{font-family:var(--font-mono);font-size:14px;font-weight:600;color:#e6e1ff;letter-spacing:0.6px}
.cap-list{display:flex;flex-wrap:wrap;gap:6px}
.cap{font-size:11px;padding:2px 8px;border-radius:999px;background:var(--surface);border:1px solid var(--border);color:var(--secondary)}
.list-div{display:flex;flex-direction:column;border-top:1px solid var(--border);border-bottom:1px solid var(--border)}
.list-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 0;border-bottom:1px solid var(--border)}
.list-row:last-child{border-bottom:0}
.list-meta{display:flex;align-items:center;gap:8px;min-width:0;flex:1;overflow:hidden}
.truncate{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

/* Filter pills & jobs table */
.filters{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.filter-btn{padding:4px 11px;font-size:11px;border-radius:999px;background:var(--surface);border:1px solid var(--border);color:var(--secondary);font-weight:500}
.filter-btn:hover{color:var(--text);border-color:var(--border-strong)}
.filter-btn[data-filter="all"].active{background:var(--primary);border-color:var(--primary);color:var(--on-primary);font-weight:600}
.filter-btn[data-filter="active"]{color:var(--lavender);border-color:rgba(166,154,245,0.35)}
.filter-btn[data-filter="active"].active{background:#2c2842;border-color:var(--lavender);color:#e4dfff;font-weight:600}
.filter-btn[data-filter="uncertain"]{color:var(--warn-text);border-color:var(--warn-border)}
.filter-btn[data-filter="uncertain"].active{background:var(--warn-bg);border-color:var(--warn-text);color:#fae3b4;font-weight:600}
.filter-btn[data-filter="failed"]{color:var(--err-text);border-color:var(--err-border)}
.filter-btn[data-filter="failed"].active{background:var(--err-bg);border-color:var(--err-text);color:#ffd2d2;font-weight:600}
.filter-btn[data-filter="completed"]{color:var(--ok-text);border-color:var(--ok-border)}
.filter-btn[data-filter="completed"].active{background:var(--ok-bg);border-color:var(--ok-text);color:#c4f6dd;font-weight:600}
.table-wrap{overflow-x:auto;margin-inline:-2px}
table{width:100%;border-collapse:collapse;font-size:12px}
th,td{text-align:left;padding:9px 10px 9px 2px;border-bottom:1px solid var(--border);vertical-align:middle}
th{color:var(--secondary);font-size:11px;font-weight:500;letter-spacing:0.1px;white-space:nowrap}
tr.job-row{cursor:pointer;transition:background 120ms var(--ease)}
tr.job-row:hover{background:rgba(255,255,255,0.025)}
tr.job-row.expanded{background:rgba(166,154,245,0.06)}
tr.job-detail td{background:var(--surface-lowest);padding:14px 16px;border-bottom:1px solid var(--border)}

/* Expanded Job Detail Drawer */
.detail-box{display:flex;flex-direction:column;gap:12px}
.detail-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));border:1px solid var(--border);border-radius:10px;background:var(--surface-low);overflow:hidden}
.detail-stat{padding:10px 14px;display:flex;flex-direction:column;gap:5px;border-right:1px solid var(--border);min-width:0}
.detail-stat:last-child{border-right:0}
.detail-k{font-size:10.5px;font-weight:600;letter-spacing:0.55px;text-transform:uppercase;color:var(--muted)}
.detail-v{font-size:12.5px;font-weight:500;color:var(--text);display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}
.detail-v.ok{color:var(--ok-text)}
.detail-v.warn{color:var(--warn-text)}
.detail-v.err{color:var(--err-text)}
.detail-v.muted{color:var(--secondary);font-weight:400}
.detail-err-box{border:1px solid var(--err-border);background:var(--err-bg);border-radius:10px;padding:10px 14px;display:flex;flex-direction:column;gap:4px}
.detail-err-title{font-size:12px;font-weight:600;color:var(--err-text);display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.detail-err-msg{font-size:12px;color:var(--text);line-height:17px}
.detail-split{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;padding-top:10px;border-top:1px solid var(--border)}
.detail-block{display:flex;flex-direction:column;gap:6px;min-width:0}
.detail-chips{display:flex;flex-wrap:wrap;gap:6px}
.detail-events-wrap{padding-top:10px;border-top:1px solid var(--border);display:flex;flex-direction:column;gap:6px}
.detail-events{margin:0;padding-left:18px;color:var(--secondary);display:flex;flex-direction:column;gap:3px;font-size:11.5px;line-height:16px}

/* Collapsible cards (Guide & Diagnostics) */
details.collapsible summary{display:flex;align-items:center;justify-content:space-between;gap:10px;cursor:pointer;list-style:none}
details.collapsible summary::-webkit-details-marker{display:none}
.chev{transition:transform 150ms var(--ease);color:var(--secondary);flex:none}
details.collapsible[open] .chev{transform:rotate(90deg)}
.guide-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin-top:12px}
.guide-box{background:var(--surface-lowest);border:1px solid var(--border);border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;gap:8px}
.guide-steps{margin:0;padding-left:18px;color:var(--secondary);font-size:12px;line-height:18px;display:flex;flex-direction:column;gap:6px}
.cmd-inline{display:block;margin-top:4px;padding:6px 10px;border-radius:8px;background:var(--surface-low);border:1px solid var(--border);font-family:var(--font-mono);font-size:11.5px;color:#dad4ff;white-space:pre-wrap;word-break:break-word;line-height:1.5}
.plugin-list{list-style:none;margin:6px 0 0;padding:0;display:flex;flex-direction:column;gap:6px}
.plugin-list li{font-size:12px;color:var(--secondary);line-height:1.45}
.plugin-list strong{color:var(--text)}
.guide-links{display:flex;align-items:center;gap:16px;flex-wrap:wrap;margin-top:12px;padding-top:10px;border-top:1px solid var(--border)}
.ext-link{display:inline-flex;align-items:center;gap:5px;color:var(--lavender);font-size:12.5px;font-weight:500;text-decoration:none}
.ext-link:hover{color:#c9c1ff;text-decoration:underline}
.ext-link svg{width:13px;height:13px;flex:none;stroke:currentColor;fill:none;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}
pre{margin:12px 0 0;background:var(--surface-lowest);border:1px solid var(--border);border-radius:10px;padding:12px;overflow:auto;max-height:280px;font:11.5px/1.5 var(--font-mono);color:var(--secondary)}

/* Footer */
footer{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding-top:8px;border-top:1px solid var(--border);color:var(--muted);font-size:11.5px}
.footer-links{display:flex;align-items:center;gap:14px;flex-wrap:wrap}

@media(max-width:960px){
  .kpi-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
  .mid-grid,.guide-grid{grid-template-columns:1fr}
  .detail-stats,.detail-split{grid-template-columns:1fr}
  .detail-stat{border-right:0;border-bottom:1px solid var(--border)}
  .detail-stat:last-child{border-bottom:0}
}
@media(max-width:560px){
  body{padding:14px}
  .kpi-grid{grid-template-columns:1fr}
}
</style>
</head>
<body>
<div class="shell">
  <header>
    <div class="cluster">
      <div class="brand-box" aria-hidden="true">
        <svg viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
          <rect x="5" y="6" width="13" height="15" rx="3" stroke="#B4B5B9" stroke-width="2"/>
          <rect x="14" y="11" width="13" height="15" rx="3" fill="#202123" stroke="#F1F1F1" stroke-width="2"/>
          <path d="M11.5 13.5L20.5 18.5" stroke="#A69AF5" stroke-width="2" stroke-linecap="round"/>
          <circle cx="20.5" cy="18.5" r="2" fill="#A69AF5"/>
        </svg>
      </div>
      <h1>Stitch Orchestrator Gateway</h1>
      <span class="pill mono">v${safeVersion}</span>
      <span id="healthPill" class="pill"><span id="healthDot" class="dot"></span><span id="healthText">Checking…</span></span>
      ${loopbackAutoAuth ? '<span class="pill info">Loopback session</span>' : ''}
    </div>
    <div class="cluster">
      <div id="liveBadge" class="sse-pill" hidden>
        <span id="sseDot" class="sse-dot"></span>
        <span id="liveText" class="num">Connecting…</span>
      </div>
      <a class="link-btn" href="${DOCS_URL}" target="_blank" rel="noopener noreferrer">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>
        <span>Docs</span>
      </a>
      <a class="link-btn" href="${REPO_URL}" target="_blank" rel="noopener noreferrer">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4"/><path d="M9 18c-4.51 2-5-2-7-2"/></svg>
        <span>GitHub</span>
      </a>
      <button id="refreshBtn" type="button">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2 6M20 4v7h-7"/></svg>
        <span>Refresh</span>
      </button>
      <button id="logoutBtn" type="button" hidden>Lock UI</button>
    </div>
  </header>

  <section id="authCard" class="card" ${loopbackAutoAuth ? 'hidden' : ''}>
    <div>
      <h2>Authenticate dashboard session</h2>
      <p class="muted" style="margin-top:4px">Paste your gateway bearer token (stored in <code>sessionStorage</code> only, never sent in URLs). Check your local gateway <code>runtime-state.json</code> file to locate it.</p>
    </div>
    <div class="row" style="flex-wrap:nowrap">
      <input id="tokenInput" type="password" placeholder="soa_…" autocomplete="off">
      <button id="saveTokenBtn" class="lavender" type="button">Unlock</button>
    </div>
    <div id="authErr" class="muted" style="color:var(--err-text)"></div>
  </section>

  <div id="app" class="shell" ${loopbackAutoAuth ? '' : 'hidden'}>
    <section class="kpi-grid" aria-label="Gateway summary">
      <article class="kpi">
        <span class="kpi-label">Connected Browsers</span>
        <div class="kpi-row">
          <span id="kpiBrowsers" class="kpi-val num">—</span>
          <span id="kpiBrowsersSub" class="kpi-sub num">Checking</span>
        </div>
      </article>
      <article class="kpi">
        <span class="kpi-label">Project Locks</span>
        <div class="kpi-row">
          <span id="kpiLocks" class="kpi-val num">—</span>
          <span id="kpiLocksSub" class="kpi-sub num">0 uncertain</span>
        </div>
      </article>
      <article class="kpi">
        <span class="kpi-label">Recent Jobs</span>
        <div class="kpi-row">
          <span id="kpiJobs" class="kpi-val num">—</span>
          <span id="kpiJobsSub" class="kpi-sub num">—</span>
        </div>
      </article>
      <article class="kpi" id="kpiRuntimeTile">
        <span class="kpi-label">Gateway Runtime</span>
        <div class="kpi-row">
          <span id="kpiRss" class="kpi-val num">—</span>
          <span id="kpiRuntimeSub" class="kpi-sub">—</span>
        </div>
      </article>
    </section>

    <section id="pendingPairCard" class="spotlight" hidden>
      <div class="row">
        <div class="cluster">
          <div class="ext-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24"><path d="M14 4a2 2 0 1 1 4 0v2h2a1 1 0 0 1 1 1v4h-2a2 2 0 1 0 0 4h2v4a1 1 0 0 1-1 1h-4v-2a2 2 0 1 0-4 0v2H5a1 1 0 0 1-1-1v-4h2a2 2 0 1 0 0-4H4V7a1 1 0 0 1 1-1h5V4a2 2 0 1 1 4 0z"/></svg>
          </div>
          <div>
            <h2>Pending Chrome extension pairing request</h2>
            <p class="muted">Approve only if you just clicked <strong>1-click connect</strong> in the Stitch Orchestrator extension popup.</p>
          </div>
        </div>
        <span class="pill info">Explicit local approval</span>
      </div>
      <div id="pendingPairList" class="stack"></div>
      <div id="pendingPairMsg" class="muted"></div>
    </section>

    <section class="mid-grid">
      <article class="card" style="justify-content:space-between">
        <div class="stack">
          <div class="row">
            <h2>Browser sessions &amp; pairing</h2>
            <button id="pairBtn" class="primary" type="button">
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="15" r="4"/><path d="M10.85 12.15 19 4m-2 2 2 2m-4 0 2 2"/></svg>
              <span>Generate pairing code</span>
            </button>
          </div>
          <div id="pairBox" hidden></div>
          <div id="sessionsList" class="stack">
            <div class="well muted">No paired Chrome extension connected.</div>
          </div>
        </div>
        <p id="sessionsFooter" class="muted">Pairing codes are single-use and expire after 5 minutes.</p>
      </article>

      <div class="stack">
        <article class="card">
          <div class="row">
            <h2>Project locks &amp; safety</h2>
            <span id="locksPill" class="pill num">0 active · 0 uncertain</span>
          </div>
          <p class="muted">Official Stitch MCP locking is cooperative. Uncertain locks stay blocked until explicitly reconciled.</p>
          <div id="locksList" class="stack"></div>
        </article>

        <article class="card">
          <div class="row">
            <h2>Credentials</h2>
            <div class="cluster">
              <span id="credsSummary" class="muted num">—</span>
              <button id="toggleRevokedBtn" class="subtle" type="button" hidden>Show revoked</button>
            </div>
          </div>
          <div id="credsList" class="muted">Loading…</div>
        </article>

        <article class="card">
          <div class="row">
            <h2>Saved projects</h2>
            <span id="projectsSummary" class="muted num">—</span>
          </div>
          <p class="muted">Projects remembered from your browser and job history. <strong>Remove from list</strong> hides a project (history is kept) and it returns when you open it in Chrome again. <strong>Delete all data</strong> also erases its job history.</p>
          <div id="projectsList" class="stack muted">Loading…</div>
        </article>
      </div>
    </section>

    <section class="card">
      <div class="row">
        <div class="cluster">
          <h2>Recent jobs</h2>
          <span id="jobsCount" class="muted num">0 total</span>
        </div>
        <div class="filters" role="group" aria-label="Filter jobs by status">
          <button type="button" class="filter-btn active" data-filter="all">All</button>
          <button type="button" class="filter-btn" data-filter="active">Active</button>
          <button type="button" class="filter-btn" data-filter="uncertain">Uncertain</button>
          <button type="button" class="filter-btn" data-filter="failed">Failed</button>
          <button type="button" class="filter-btn" data-filter="completed">Completed</button>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Job ID</th>
              <th>Project</th>
              <th>Project Name</th>
              <th>Mode</th>
              <th>State</th>
              <th>Updated</th>
              <th>Chips / Error detail</th>
            </tr>
          </thead>
          <tbody id="jobsBody"><tr><td colspan="7" class="muted">No jobs recorded yet.</td></tr></tbody>
        </table>
      </div>
    </section>

    <section class="card">
      <details id="guideDetails" class="collapsible">
        <summary>
          <div class="cluster">
            <svg class="chev" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="color:var(--lavender)" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/></svg>
            <h2>Quick guide &amp; usage</h2>
            <span class="muted">Standalone extension or AI agent MCP automation</span>
          </div>
          <span class="pill">Docs &amp; setup</span>
        </summary>
        <div class="guide-grid">
          <div class="guide-box">
            <h3>Standalone Chrome extension (no gateway required)</h3>
            <ol class="guide-steps">
              <li>Open any Google Stitch project tab in Chrome and click the <strong>Stitch Orchestrator</strong> toolbar icon.</li>
              <li>Paste or write your prompt using exact 4-digit screen references like <code>@0001</code> and <code>@0002</code>.</li>
              <li>Click <strong>Prepare prompt</strong> to insert and verify native mention chips before sending.</li>
            </ol>
          </div>
          <div class="guide-box">
            <h3>AI agent automation &amp; plugins (Claude Code, Codex, Antigravity)</h3>
            <ol class="guide-steps">
              <li>Configure your coding agents automatically (preserves existing official Stitch MCP):<code class="cmd-inline">npx @stitch-orchestrator/cli init --apply</code></li>
              <li>Start this local gateway:<code class="cmd-inline">npx @stitch-orchestrator/cli start</code></li>
              <li>Open the Chrome extension → <strong>Local gateway &amp; pairing</strong> → click <strong>1-click connect</strong> and approve here.</li>
              <li>Optional agent skill plugins:
                <ul class="plugin-list">
                  <li><strong>Claude Code:</strong><code class="cmd-inline">/plugin marketplace add Tazzat-Lab/stitch-orchestrator
/plugin install stitch-orchestrator@stitch-orchestrator</code></li>
                  <li><strong>Codex:</strong> add the repo catalog <code>.agents/plugins/marketplace.json</code> or install the Codex plugin archive from Releases.</li>
                  <li><strong>Antigravity:</strong> install the <code>plugins/antigravity</code> bundle from GitHub Releases or a local clone.</li>
                </ul>
              </li>
            </ol>
          </div>
        </div>
        <div class="guide-links">
          <a class="ext-link" href="${DOCS_URL}" target="_blank" rel="noopener noreferrer">
            <span>Getting Started Guide</span>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><path d="M15 3h6v6"/><path d="M10 14 21 3"/></svg>
          </a>
          <a class="ext-link" href="${GUIDE_URL}" target="_blank" rel="noopener noreferrer">
            <span>Project Overview</span>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><path d="M15 3h6v6"/><path d="M10 14 21 3"/></svg>
          </a>
          <a class="ext-link" href="${REPO_URL}" target="_blank" rel="noopener noreferrer">
            <span>GitHub Repository</span>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><path d="M15 3h6v6"/><path d="M10 14 21 3"/></svg>
          </a>
        </div>
      </details>
    </section>

    <section class="card">
      <details id="diagDetails" class="collapsible">
        <summary>
          <div class="cluster">
            <svg class="chev" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="color:var(--secondary)" aria-hidden="true"><path d="m4 17 6-6-6-6m8 14h8"/></svg>
            <h2>Diagnostics snapshot</h2>
            <span class="muted">Loopback state JSON</span>
          </div>
          <button id="copyDiagBtn" class="subtle" type="button">
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
            <span id="copyDiagLabel">Copy JSON</span>
          </button>
        </summary>
        <pre id="diagPre">{}</pre>
      </details>
    </section>

    <footer>
      <span>Stitch Orchestrator Gateway · Local loopback operational UI · Zero external telemetry</span>
      <div class="footer-links">
        <a href="${DOCS_URL}" target="_blank" rel="noopener noreferrer">Getting Started</a>
        <a href="${REPO_URL}" target="_blank" rel="noopener noreferrer">GitHub</a>
        <a href="${REPO_URL}/issues" target="_blank" rel="noopener noreferrer">Issues</a>
      </div>
    </footer>
  </div>
</div>

<script>
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const loopbackAutoAuth = document.querySelector('meta[name="stitch-loopback-auth"]')?.content === '1';
const csrfToken = document.querySelector('meta[name="stitch-csrf"]')?.content || '';
let token = sessionStorage.getItem('stitch_gw_token') || '';
let targetApproveId = new URLSearchParams(window.location.search).get('approve') || '';
let currentFilter = 'all';
let expandedJobId = '';
let showRevokedCreds = false;
let lastJobs = [];
let lastProjectNames = {};
let lastCreds = [];
let lastSessions = [];
let lastPending = [];
let lastDoctor = null;
let lastHealth = null;
let eventSource = null;
let refreshTimer = null;

function fmtDuration(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 60) return sec + 's';
  const min = Math.floor(sec / 60);
  if (min < 60) return min + 'm ' + (sec % 60) + 's';
  const hr = Math.floor(min / 60);
  if (hr < 24) return hr + 'h ' + (min % 60) + 'm';
  const d = Math.floor(hr / 24);
  return d + 'd ' + (hr % 24) + 'h';
}

function fmtRelTime(ts) {
  if (!ts) return '—';
  const diff = Math.max(0, Date.now() - ts);
  if (diff < 15000) return 'Just now';
  if (diff < 60000) return Math.floor(diff / 1000) + 's ago';
  if (diff < 3600000) return Math.floor(diff / 60000) + 'm ago';
  if (diff < 86400000) return Math.floor(diff / 3600000) + 'h ago';
  return Math.floor(diff / 86400000) + 'd ago';
}

function fmtCountdown(expiresAt) {
  const sec = Math.max(0, Math.round((expiresAt - Date.now()) / 1000));
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return m + ':' + s;
}

function titleWords(raw) {
  return String(raw || '').split(/[_\\s-]+/).filter(Boolean).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

function formatMode(mode) {
  const m = String(mode || '').toLowerCase();
  if (m === 'submit') return 'Submit';
  if (m === 'prepare') return 'Prepare';
  if (m === 'clear') return 'Clear';
  return titleWords(mode) || '—';
}

function stateBadge(state) {
  const s = String(state || '');
  if (s === 'completed') return '<span class="pill ok">Completed</span>';
  if (s === 'prepared') return '<span class="pill light">Prepared</span>';
  if (s === 'submission_uncertain') return '<span class="pill err">Uncertain</span>';
  if (s === 'failed') return '<span class="pill err">Failed</span>';
  if (s === 'cancelled') return '<span class="pill">Cancelled</span>';
  if (s === 'waiting_for_prerequisite') return '<span class="pill warn">Waiting</span>';
  if (s === 'send_dispatched') return '<span class="pill lav">Send Dispatched</span>';
  if (s === 'send_intent_recorded') return '<span class="pill lav">Send Intent</span>';
  return '<span class="pill lav">' + esc(titleWords(s) || 'Unknown') + '</span>';
}

function matchesFilter(job, filter) {
  if (filter === 'all') return true;
  if (filter === 'uncertain') return job.state === 'submission_uncertain';
  if (filter === 'failed') return job.state === 'failed';
  if (filter === 'completed') return job.state === 'completed' || job.state === 'prepared';
  if (filter === 'active') {
    return !['completed', 'prepared', 'failed', 'cancelled', 'submission_uncertain'].includes(job.state);
  }
  return true;
}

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
    lastHealth = h;
    const count = Number(h.connectedBrowsers || 0);
    $('healthText').textContent = h.ok
      ? ('Healthy · ' + count + ' ' + (count === 1 ? 'browser' : 'browsers'))
      : 'Degraded';
    $('healthPill').className = 'pill ' + (count > 0 ? 'ok' : 'warn');
    $('healthDot').className = 'dot ' + (count > 0 ? 'ok' : 'warn');
  } catch {
    lastHealth = null;
    $('healthText').textContent = 'Offline';
    $('healthPill').className = 'pill err';
    $('healthDot').className = 'dot err';
  }
}

function renderPendingRequests(requests) {
  lastPending = requests || [];
  const card = $('pendingPairCard');
  const list = $('pendingPairList');
  if (lastPending.length === 0) {
    if (targetApproveId) {
      card.hidden = false;
      list.innerHTML = '<div class="muted">Pairing request <code>' + esc(targetApproveId) + '</code> has expired or was already handled. Click <strong>1-click connect</strong> in the extension again if needed.</div>';
    } else {
      card.hidden = true;
      list.innerHTML = '';
    }
    return;
  }
  card.hidden = false;
  list.innerHTML = lastPending.map(r => {
    const isTarget = targetApproveId && r.requestId === targetApproveId;
    return '<div class="req-item' + (isTarget ? ' targeted' : '') + '">' +
      '<div class="stack" style="gap:4px">' +
        '<div class="cluster">' +
          '<strong>Extension v' + esc(r.extensionVersion) + '</strong>' +
          '<span class="pill lav num" data-countdown="' + esc(String(r.expiresAt)) + '">Expires in ' + esc(fmtCountdown(r.expiresAt)) + '</span>' +
        '</div>' +
        '<div class="cluster muted">' +
          '<span class="mono">' + esc(r.extensionId) + '</span>' +
          '<span>·</span>' +
          '<span class="mono">' + esc(r.requestId) + '</span>' +
        '</div>' +
      '</div>' +
      '<div class="cluster">' +
        '<button class="lavender" type="button" data-approve="' + esc(r.requestId) + '">Approve pairing</button>' +
        '<button type="button" data-reject="' + esc(r.requestId) + '">Reject</button>' +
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
      ? 'Approved. Waiting for Chrome extension to finish connecting…'
      : 'Rejected pairing request.';
    await refreshAll();
    if (action === 'approve') {
      setTimeout(() => { refreshAll(); }, 1500);
    }
  } catch (e) {
    msg.textContent = 'Error: ' + e.message;
  }
}

function renderSessions(sessions) {
  lastSessions = sessions || [];
  if (lastSessions.length === 0) {
    $('sessionsList').innerHTML = '<div class="well muted">No paired Chrome extension connected. Open the Stitch Orchestrator extension popup and click <strong>1-click connect</strong>, or generate a pairing code above.</div>';
    $('sessionsFooter').textContent = '0 browser bridges active. Pairing codes are single-use and expire after 5 minutes.';
    return;
  }
  $('sessionsList').innerHTML = lastSessions.map(s => {
    const uptime = s.connectedAt ? fmtDuration(Date.now() - s.connectedAt) : '—';
    const caps = Array.isArray(s.capabilities) ? s.capabilities : [];
    return '<div class="well">' +
      '<div class="row">' +
        '<div class="cluster">' +
          '<span class="dot ok"></span>' +
          '<span class="mono" style="color:var(--text)">' + esc(s.sessionId) + '</span>' +
          '<span class="pill mono">v' + esc(s.extensionVersion) + '</span>' +
        '</div>' +
        '<span class="muted num" data-uptime="' + esc(String(s.connectedAt || '')) + '">Uptime ' + esc(uptime) + ' · Loopback</span>' +
      '</div>' +
      (caps.length ? '<div class="cap-list">' + caps.map(c => '<span class="cap">' + esc(c) + '</span>').join('') + '</div>' : '') +
    '</div>';
  }).join('');
  $('sessionsFooter').textContent = lastSessions.length + ' Chrome extension bridge' + (lastSessions.length === 1 ? '' : 's') + ' active on authenticated WebSocket. Pairing codes expire after 5 minutes.';
}

function renderLocks(locks) {
  const list = locks || [];
  const uncertain = list.filter(l => l.uncertain).length;
  $('locksPill').textContent = list.length + ' active · ' + uncertain + ' uncertain';
  $('locksPill').className = 'pill num' + (uncertain > 0 ? ' err' : (list.length > 0 ? ' warn' : ''));
  if (list.length === 0) {
    $('locksList').innerHTML = '';
    return;
  }
  $('locksList').innerHTML = list.map(l =>
    '<div class="well">' +
      '<div class="row">' +
        '<div class="cluster">' +
          '<span class="mono" style="color:var(--text)">' + esc(l.projectId) + '</span>' +
          (l.uncertain ? '<span class="pill err">Uncertain</span>' : '<span class="pill warn">Locked</span>') +
        '</div>' +
        '<span class="muted">' + esc(l.owner) + '</span>' +
      '</div>' +
      (l.reason ? '<div class="muted">' + esc(l.reason) + '</div>' : '') +
    '</div>'
  ).join('');
}

function renderCredentials(creds) {
  lastCreds = creds || [];
  const active = lastCreds.filter(c => !c.revokedAt);
  const revoked = lastCreds.filter(c => c.revokedAt);
  $('credsSummary').textContent = active.length + ' active token' + (active.length === 1 ? '' : 's');
  const toggleBtn = $('toggleRevokedBtn');
  if (revoked.length > 0) {
    toggleBtn.hidden = false;
    toggleBtn.textContent = showRevokedCreds ? ('Hide revoked (' + revoked.length + ')') : ('Show revoked (' + revoked.length + ')');
  } else {
    toggleBtn.hidden = true;
  }
  const visible = showRevokedCreds ? lastCreds : active;
  if (visible.length === 0) {
    $('credsList').innerHTML = '<div class="muted">No active credentials.</div>';
    return;
  }
  $('credsList').innerHTML = '<div class="list-div">' + visible.map(c => {
    const kindCls = c.kind === 'browser' ? 'pill info' : 'pill lav';
    const shortId = c.id.length > 16 ? c.id.slice(0, 16) + '…' : c.id;
    return '<div class="list-row">' +
      '<div class="list-meta">' +
        '<span class="' + kindCls + '">' + esc(titleWords(c.kind)) + '</span>' +
        '<span class="mono truncate" title="' + esc(c.id) + '" style="color:var(--text)">' + esc(shortId) + '</span>' +
        '<span class="muted truncate" title="' + esc(c.label) + '">' + esc(c.label) + (c.revokedAt ? ' (Revoked)' : '') + '</span>' +
      '</div>' +
      (!c.revokedAt
        ? '<button class="danger" type="button" data-revoke="' + esc(c.id) + '">Revoke</button>'
        : '<span class="pill">Revoked</span>') +
    '</div>';
  }).join('') + '</div>';

  $('credsList').querySelectorAll('button[data-revoke]').forEach(btn => {
    btn.addEventListener('click', () => window.revokeCred(btn.dataset.revoke));
  });
}

function renderJobDetail(j) {
  const submitted = Boolean(j.promptSubmitted);
  const submittedTone = submitted ? 'ok' : (j.mode === 'submit' ? 'warn' : 'muted');
  const submittedBadge = submitted
    ? '<span class="pill ok">Yes · Sent</span>'
    : (j.mode === 'submit' ? '<span class="pill warn">No · Not Sent</span>' : '<span class="pill">No · Prepare Only</span>');

  let retryBadge;
  if (j.safeToRetry) {
    retryBadge = '<span class="pill ok">Yes · Safe to Retry</span>';
  } else if (j.state === 'submission_uncertain') {
    retryBadge = '<span class="pill err">No · Reconcile Required</span>';
  } else if (submitted) {
    retryBadge = '<span class="pill warn">No · Already Dispatched</span>';
  } else {
    retryBadge = '<span class="pill warn">No</span>';
  }

  const chips = Array.isArray(j.chips) ? j.chips : [];
  const nodes = Array.isArray(j.observedNodeIds) ? j.observedNodeIds : [];
  const evs = Array.isArray(j.events) ? j.events.slice(-8) : [];

  const errHtml = j.error
    ? '<div class="detail-err-box">' +
        '<div class="detail-err-title">' +
          '<span class="pill err">' + esc(j.error.code || 'ERROR') + '</span>' +
          (j.error.category ? '<span class="sub" style="color:var(--err-text)">' + esc(titleWords(j.error.category)) + '</span>' : '') +
        '</div>' +
        '<div class="detail-err-msg">' + esc(j.error.message || 'Operation failed.') + '</div>' +
        (j.error.userAction ? '<div class="muted" style="color:var(--warn-text)"><strong>Next step:</strong> ' + esc(j.error.userAction) + '</div>' : '') +
      '</div>'
    : '';

  return '<tr class="job-detail"><td colspan="7"><div class="detail-box">' +
    '<div class="detail-stats">' +
      '<div class="detail-stat">' +
        '<span class="detail-k">Trace ID</span>' +
        '<div class="detail-v"><code>' + esc(j.traceId || '—') + '</code></div>' +
      '</div>' +
      '<div class="detail-stat">' +
        '<span class="detail-k">Submitted</span>' +
        '<div class="detail-v ' + submittedTone + '">' + submittedBadge + '</div>' +
      '</div>' +
      '<div class="detail-stat">' +
        '<span class="detail-k">Safe to Retry</span>' +
        '<div class="detail-v">' + retryBadge + '</div>' +
      '</div>' +
    '</div>' +
    errHtml +
    '<div class="detail-split">' +
      '<div class="detail-block">' +
        '<span class="detail-k">Verified Chips (' + esc(String(chips.length)) + ')</span>' +
        (chips.length
          ? '<div class="detail-chips">' + chips.map(c => '<span class="pill lav">' + esc(c.label || c.id) + '</span>').join('') + '</div>'
          : '<span class="muted">None</span>') +
      '</div>' +
      '<div class="detail-block">' +
        '<span class="detail-k">Observed Screen Nodes (' + esc(String(nodes.length)) + ')</span>' +
        (nodes.length
          ? '<div class="detail-chips">' + nodes.map(n => '<span class="pill ok mono">' + esc(n) + '</span>').join('') + '</div>'
          : '<span class="muted">None</span>') +
      '</div>' +
    '</div>' +
    (evs.length
      ? '<div class="detail-events-wrap"><span class="detail-k">Recent Events</span><ul class="detail-events">' + evs.map(e => '<li>' + esc(e) + '</li>').join('') + '</ul></div>'
      : '') +
  '</div></td></tr>';
}

function updateFilterLabels() {
  const counts = {
    all: lastJobs.length,
    active: lastJobs.filter(j => matchesFilter(j, 'active')).length,
    uncertain: lastJobs.filter(j => matchesFilter(j, 'uncertain')).length,
    failed: lastJobs.filter(j => matchesFilter(j, 'failed')).length,
    completed: lastJobs.filter(j => matchesFilter(j, 'completed')).length
  };
  const titles = { all: 'All', active: 'Active', uncertain: 'Uncertain', failed: 'Failed', completed: 'Completed' };
  document.querySelectorAll('.filter-btn').forEach(btn => {
    const f = btn.dataset.filter || 'all';
    const n = counts[f] || 0;
    btn.textContent = (f === 'all' || n === 0) ? titles[f] : (titles[f] + ' (' + n + ')');
  });
}

function renderJobs() {
  updateFilterLabels();
  const filtered = lastJobs.filter(j => matchesFilter(j, currentFilter));
  $('jobsCount').textContent = currentFilter === 'all'
    ? (lastJobs.length + ' total')
    : (filtered.length + ' of ' + lastJobs.length);

  if (filtered.length === 0) {
    $('jobsBody').innerHTML = '<tr><td colspan="7" class="muted">' +
      (lastJobs.length === 0 ? 'No jobs recorded yet.' : 'No jobs match this filter.') +
    '</td></tr>';
    return;
  }

  $('jobsBody').innerHTML = filtered.map(j => {
    const chipsCount = Array.isArray(j.chips) ? j.chips.length : 0;
    const obsCount = Array.isArray(j.observedNodeIds) ? j.observedNodeIds.length : 0;
    const info = j.error
      ? ('<span style="color:var(--err-text)">' + esc(j.error.code + ': ' + j.error.message) + '</span>')
      : esc(chipsCount + ' ' + (chipsCount === 1 ? 'Chip' : 'Chips') + (obsCount > 0 ? (' · ' + obsCount + ' ' + (obsCount === 1 ? 'Screen' : 'Screens')) : '') + (j.promptSubmitted ? ' · Sent' : ''));
    const updated = j.updatedAt || j.createdAt;
    const iso = updated ? new Date(updated).toISOString() : '';
    const isOpen = expandedJobId === j.jobId;
    const projName = lastProjectNames[j.projectId] || '';
    let row = '<tr class="job-row' + (isOpen ? ' expanded' : '') + '" data-job="' + esc(j.jobId) + '">' +
      '<td class="mono" style="white-space:nowrap;color:var(--text)">' + esc(j.jobId) + '</td>' +
      '<td class="mono" style="white-space:nowrap">' + esc(j.projectId) + '</td>' +
      '<td class="' + (projName ? '' : 'muted') + '" style="max-width:220px"><span class="truncate" style="display:block" title="' + esc(projName || 'Open this project in Chrome to sync its name') + '">' + esc(projName || '—') + '</span></td>' +
      '<td class="muted" style="white-space:nowrap">' + esc(formatMode(j.mode)) + '</td>' +
      '<td style="white-space:nowrap">' + stateBadge(j.state) + '</td>' +
      '<td class="muted num" style="white-space:nowrap" title="' + esc(iso) + '">' + esc(fmtRelTime(updated)) + '</td>' +
      '<td class="muted">' + info + '</td>' +
    '</tr>';

    if (isOpen) {
      row += renderJobDetail(j);
    }
    return row;
  }).join('');

  $('jobsBody').querySelectorAll('tr.job-row').forEach(tr => {
    tr.addEventListener('click', () => {
      expandedJobId = expandedJobId === tr.dataset.job ? '' : tr.dataset.job;
      renderJobs();
    });
  });
}

function renderKpis(sessions, locks, jobs, doctor) {
  const sList = sessions || [];
  const lList = locks || [];
  const jList = jobs || [];
  const versions = [...new Set(sList.map(s => 'v' + s.extensionVersion))];

  $('kpiBrowsers').textContent = String(sList.length);
  $('kpiBrowsersSub').textContent = sList.length > 0 ? versions.join(', ') : 'Disconnected';
  $('kpiBrowsersSub').className = 'kpi-sub num ' + (sList.length > 0 ? 'ok' : 'warn');

  const uncertainLocks = lList.filter(l => l.uncertain).length;
  $('kpiLocks').textContent = lList.length + ' active';
  $('kpiLocksSub').textContent = uncertainLocks + ' uncertain';
  $('kpiLocksSub').className = 'kpi-sub num ' + (uncertainLocks > 0 ? 'err' : '');

  const uncertainJobs = jList.filter(j => j.state === 'submission_uncertain').length;
  const activeJobs = jList.filter(j => matchesFilter(j, 'active')).length;
  const failedJobs = jList.filter(j => j.state === 'failed').length;
  $('kpiJobs').textContent = jList.length + ' total';
  if (uncertainJobs > 0) {
    $('kpiJobsSub').textContent = uncertainJobs + ' Uncertain';
    $('kpiJobsSub').className = 'kpi-sub num err';
  } else if (activeJobs > 0) {
    $('kpiJobsSub').textContent = activeJobs + ' In Progress';
    $('kpiJobsSub').className = 'kpi-sub num lav';
  } else if (failedJobs > 0) {
    $('kpiJobsSub').textContent = failedJobs + ' Failed';
    $('kpiJobsSub').className = 'kpi-sub num warn';
  } else {
    $('kpiJobsSub').textContent = jList.length > 0 ? '100% Safe' : 'Idle';
    $('kpiJobsSub').className = 'kpi-sub num lav';
  }

  const rss = doctor && typeof doctor.memoryMb === 'number' ? doctor.memoryMb : null;
  const nodeVer = doctor?.gateway?.node ? String(doctor.gateway.node).replace(/^v(\\d+).*/, 'Node $1') : 'Node';
  $('kpiRss').textContent = rss !== null ? (Math.round(rss) + ' MB RSS') : '—';
  $('kpiRuntimeSub').textContent = nodeVer + ' · SQLite WAL';
  if (lastHealth && typeof lastHealth.uptimeSec === 'number') {
    $('kpiRuntimeTile').title = 'Gateway uptime: ' + fmtDuration(lastHealth.uptimeSec * 1000);
  }
}

function updateLiveBadge(connected, label) {
  const badge = $('liveBadge');
  badge.hidden = false;
  $('sseDot').className = connected ? 'sse-dot' : 'sse-dot off';
  $('liveText').textContent = label;
}

function scheduleRefresh() {
  if (refreshTimer) return;
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    refreshAll();
  }, 300);
}

function connectSse() {
  const hostPort = lastDoctor?.gateway ? (lastDoctor.gateway.host + ':' + lastDoctor.gateway.port) : window.location.host;
  if (!loopbackAutoAuth) {
    updateLiveBadge(false, 'Polling · ' + hostPort);
    return;
  }
  if (eventSource) return;
  try {
    const es = new EventSource('/api/v1/events?liveOnly=1');
    eventSource = es;
    es.onopen = () => updateLiveBadge(true, 'Live SSE · ' + hostPort);
    es.onerror = () => updateLiveBadge(false, 'Reconnecting SSE…');
    const types = [
      'send_intent_recorded', 'preparing_started', 'submission_uncertain', 'job_failed',
      'send_dispatched', 'job_prepared', 'monitoring_cancelled', 'job_cancelled',
      'uncertain_resolved', 'job_completed', 'job_reconciled', 'generation_started',
      'generation_observed', 'generation_failed', 'generation_quota',
      'generation_clarifying', 'generation_uncertain', 'extension_event'
    ];
    for (const t of types) {
      es.addEventListener(t, () => scheduleRefresh());
    }
    es.onmessage = () => scheduleRefresh();
  } catch {
    updateLiveBadge(false, 'Polling · ' + hostPort);
  }
}

async function refreshAll() {
  await checkHealth();
  if (!token && !loopbackAutoAuth) {
    $('authCard').hidden = false;
    $('app').hidden = true;
    $('logoutBtn').hidden = true;
    $('liveBadge').hidden = true;
    return;
  }
  try {
    const [sessions, jobs, locks, creds, doctor, pending, savedProjects] = await Promise.all([
      api('/api/v1/sessions'),
      api('/api/v1/jobs'),
      api('/api/v1/locks'),
      api('/api/v1/credentials'),
      api('/api/v1/doctor'),
      api('/api/v1/pairing/requests'),
      api('/api/v1/projects')
    ]);
    lastDoctor = doctor;
    lastJobs = jobs.jobs || [];
    lastProjectNames = jobs.projectNames || {};

    $('authCard').hidden = true;
    $('app').hidden = false;
    $('logoutBtn').hidden = !token;
    $('authErr').textContent = '';

    renderKpis(sessions.sessions, locks.locks, lastJobs, doctor);
    renderPendingRequests(pending.requests);
    renderSessions(sessions.sessions);
    renderLocks(locks.locks);
    renderCredentials(creds.credentials);
    renderSavedProjects(savedProjects.projects || []);
    renderJobs();
    $('diagPre').textContent = JSON.stringify(doctor, null, 2);
    connectSse();
  } catch (e) {
    $('authErr').textContent = 'Auth failed: ' + e.message;
    $('authCard').hidden = false;
    $('app').hidden = true;
  }
}

function renderSavedProjects(list) {
  $('projectsSummary').textContent = list.length + (list.length === 1 ? ' project' : ' projects');
  if (!list.length) {
    $('projectsList').innerHTML = '<div class="muted">No saved projects.</div>';
    return;
  }
  $('projectsList').innerHTML = list.map(p => {
    const title = p.name || 'Untitled project';
    const busy = p.locked || p.activeJobs > 0;
    return '<div class="row" style="gap:8px;align-items:center">' +
      '<div style="min-width:0;flex:1">' +
        '<div class="truncate" title="' + esc(title) + '"><strong>' + esc(title) + '</strong></div>' +
        '<div class="muted num truncate">' + esc(p.projectId) + ' · ' + p.jobCount + ' jobs · ' + p.eventCount + ' events' + (busy ? ' · in use' : '') + '</div>' +
      '</div>' +
      '<button class="subtle" type="button" data-prj-list="' + esc(p.projectId) + '">Remove from list</button>' +
      '<button class="danger" type="button" data-prj-data="' + esc(p.projectId) + '"' + (busy ? ' disabled title="Active lock or running job"' : '') + '>Delete all data</button>' +
    '</div>';
  }).join('');
  $('projectsList').querySelectorAll('button[data-prj-list]').forEach(b => b.addEventListener('click', () => window.removeProject(b.dataset.prjList, 'list')));
  $('projectsList').querySelectorAll('button[data-prj-data]').forEach(b => b.addEventListener('click', () => window.removeProject(b.dataset.prjData, 'data')));
}

window.removeProject = async function(id, mode) {
  const p = (await api('/api/v1/projects')).projects.find(x => x.projectId === id);
  if (!p) { refreshAll(); return; }
  const nl = String.fromCharCode(10);
  const name = p.name || id;
  let msg;
  if (mode === 'data') {
    msg = 'DELETE ALL DATA for "' + name + '"?' + nl + nl +
      'This permanently deletes from this computer:' + nl +
      ' - ' + p.jobCount + ' job record(s) and ' + p.eventCount + ' job event(s) (prompts, states, results)' + nl +
      ' - the saved project name and any lock record' + nl +
      ' - the project entry saved in the browser extension' + nl + nl +
      'It does NOT delete the project in Google Stitch. The project reappears (without history) if you open it in Chrome again.' + nl +
      'This cannot be undone.';
  } else {
    msg = 'Remove "' + name + '" from the list?' + nl + nl +
      'Its ' + p.jobCount + ' job(s) are kept. The project returns to the list when you open it in Chrome again.';
  }
  if (!confirm(msg)) return;
  try {
    await api('/api/v1/projects/' + encodeURIComponent(id) + '?mode=' + mode, { method: 'DELETE' });
  } catch (e) {
    alert('Could not remove project: ' + e.message);
  }
  refreshAll();
};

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
$('tokenInput').addEventListener('keydown', e => {
  if (e.key === 'Enter') $('saveTokenBtn').click();
});
$('logoutBtn').addEventListener('click', () => {
  token = '';
  sessionStorage.removeItem('stitch_gw_token');
  if (eventSource) { eventSource.close(); eventSource = null; }
  refreshAll();
});
$('refreshBtn').addEventListener('click', refreshAll);

$('toggleRevokedBtn').addEventListener('click', () => {
  showRevokedCreds = !showRevokedCreds;
  renderCredentials(lastCreds);
});

document.querySelectorAll('.filter-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    currentFilter = btn.dataset.filter || 'all';
    document.querySelectorAll('.filter-btn').forEach(b => b.classList.toggle('active', b === btn));
    renderJobs();
  });
});

$('copyDiagBtn').addEventListener('click', async e => {
  e.preventDefault();
  e.stopPropagation();
  try {
    await navigator.clipboard.writeText($('diagPre').textContent || '{}');
    $('copyDiagLabel').textContent = 'Copied';
    setTimeout(() => { $('copyDiagLabel').textContent = 'Copy JSON'; }, 1600);
  } catch {
    $('copyDiagLabel').textContent = 'Copy failed';
    setTimeout(() => { $('copyDiagLabel').textContent = 'Copy JSON'; }, 1600);
  }
});

$('pairBtn').addEventListener('click', async () => {
  try {
    const res = await api('/api/v1/pairing/code', { method: 'POST', body: '{}' });
    const mins = Math.max(1, Math.round((res.expiresAt - Date.now()) / 60000));
    const box = $('pairBox');
    box.hidden = false;
    box.innerHTML = '<div class="code-well">' +
      '<div>' +
        '<div class="sub">One-time pairing code · expires in ' + esc(String(mins)) + ' min</div>' +
        '<div class="code-value">' + esc(res.pairingCode) + '</div>' +
      '</div>' +
      '<button type="button" id="copyCodeBtn" class="subtle">Copy code</button>' +
    '</div>';
    const copyBtn = $('copyCodeBtn');
    if (copyBtn) {
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(res.pairingCode);
          copyBtn.textContent = 'Copied';
          setTimeout(() => { copyBtn.textContent = 'Copy code'; }, 1500);
        } catch {}
      });
    }
  } catch (e) {
    const box = $('pairBox');
    box.hidden = false;
    box.innerHTML = '<div class="muted" style="color:var(--err-text)">Error: ' + esc(e.message) + '</div>';
  }
});

refreshAll();

// Live 1s countdown & session uptime ticker
setInterval(() => {
  if (document.hidden) return;
  document.querySelectorAll('[data-countdown]').forEach(el => {
    const exp = Number(el.dataset.countdown || 0);
    if (exp) el.textContent = 'Expires in ' + fmtCountdown(exp);
  });
  document.querySelectorAll('[data-uptime]').forEach(el => {
    const started = Number(el.dataset.uptime || 0);
    if (started) el.textContent = 'Uptime ' + fmtDuration(Date.now() - started) + ' · Loopback';
  });
}, 1000);

// Lightweight 3s pairing poll (and full refresh in LAN polling mode)
setInterval(() => {
  if (document.hidden || (!token && !loopbackAutoAuth)) return;
  if (!loopbackAutoAuth) {
    refreshAll();
  } else {
    api('/api/v1/pairing/requests').then(p => renderPendingRequests(p.requests || [])).catch(() => {});
  }
}, 3000);
</script>
</body>
</html>`;
}

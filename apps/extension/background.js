// MV3 service worker: manages Side Panel / single-instance Popup UI launch,
// hosts the shared execution coordinator, and manages the opt-in local gateway WebSocket client.
if (typeof importScripts === 'function') {
  try {
    importScripts('core.js', 'panel-model.js', 'observer.js', 'coordinator.js', 'gateway-client.js');
  } catch (e) {
    console.error('Stitch Orchestrator: failed to load background modules:', e);
  }
}

const UI_PREFS_SLOT = 'stitch_ui_prefs_v1';
const UI_ORIGIN_KEY = 'stitch_ui_origin_v1';
let uiMode = 'sidepanel'; // 'sidepanel' (default on first start) | 'popup'

async function hydrateUiMode() {
  if (!chrome.storage?.local?.get) return uiMode;
  try {
    const saved = (await chrome.storage.local.get(UI_PREFS_SLOT))?.[UI_PREFS_SLOT];
    if (saved?.uiMode === 'popup' || saved?.uiMode === 'sidepanel') {
      uiMode = saved.uiMode;
    }
  } catch {
    // Keep default sidepanel mode.
  }
  return uiMode;
}

async function persistUiMode(nextMode) {
  if (nextMode !== 'popup' && nextMode !== 'sidepanel') return uiMode;
  uiMode = nextMode;
  try {
    await chrome.storage?.local?.set?.({ [UI_PREFS_SLOT]: { uiMode } });
  } catch {
    // Ignore storage write errors.
  }
  return uiMode;
}

hydrateUiMode();

chrome.storage?.onChanged?.addListener?.((changes, area) => {
  if (area === 'local' && changes[UI_PREFS_SLOT]?.newValue?.uiMode) {
    const next = changes[UI_PREFS_SLOT].newValue.uiMode;
    if (next === 'popup' || next === 'sidepanel') uiMode = next;
  }
});

let gateway = null;
const coordinator = globalThis.StitchCoordinator
  ? globalThis.StitchCoordinator.createCoordinator({
      onEvent: event => {
        gateway?.forwardJobEvent(event);
        try {
          chrome.runtime?.sendMessage?.({ stitchCoordinatorEvent: event })?.catch?.(() => {});
        } catch {
          // No popup or side panel open; UI is never required for execution.
        }
      }
    })
  : null;

if (coordinator && globalThis.StitchGatewayClient) {
  const version = chrome.runtime?.getManifest?.()?.version || '0.6.0';
  const RECONNECT_ALARM = 'stitch-gateway-watchdog';
  const syncAlarm = gwStatus => {
    if (!chrome.alarms) return;
    if (gwStatus?.remoteEnabled && gwStatus?.paired) {
      chrome.alarms.create(RECONNECT_ALARM, { periodInMinutes: 0.5 });
    } else {
      chrome.alarms.clear(RECONNECT_ALARM);
    }
  };
  gateway = globalThis.StitchGatewayClient.createGatewayClient({
    coordinator,
    extensionVersion: version,
    onStatusChange: status => {
      syncAlarm(status);
      try {
        chrome.runtime?.sendMessage?.({ stitchGatewayStatus: status })?.catch?.(() => {});
      } catch {
        // No UI open.
      }
    }
  });
  const ensureStarted = () =>
    hydrateUiMode()
      .then(() => coordinator.hydrate())
      .then(() => gateway.start())
      .then(() => syncAlarm(gateway.getStatus()))
      .catch(e => console.error('Stitch Orchestrator:', e));

  ensureStarted();
  chrome.runtime?.onInstalled?.addListener?.(() => { ensureStarted(); });
  chrome.runtime?.onStartup?.addListener?.(() => { ensureStarted(); });
  chrome.alarms?.onAlarm?.addListener?.(alarm => {
    if (alarm?.name !== RECONNECT_ALARM) return;
    const st = gateway.getStatus();
    if (st.status !== 'connected' && st.status !== 'connecting') {
      ensureStarted();
    }
  });
}

function stitchOriginFromTab(tab) {
  try {
    const url = new URL(tab?.url || 'about:blank');
    if (url.origin === 'https://stitch.google.com' && url.pathname.startsWith('/projects/') && Number.isInteger(tab?.id)) {
      return { tabId: tab.id, project: url.pathname.replace(/\/$/, '') };
    }
  } catch {
    // Non-project URL.
  }
  return null;
}

async function findExistingPopupWindow() {
  if (!chrome.windows?.getAll) return null;
  const baseUrl = chrome.runtime.getURL('panel.html');
  const all = await chrome.windows.getAll({ populate: true, windowTypes: ['popup'] });
  return (all || []).find(w => (w.tabs || []).some(t => typeof t.url === 'string' && t.url.startsWith(baseUrl))) || null;
}

async function openOrFocusPopupWindow(origin = null) {
  const existing = await findExistingPopupWindow();
  if (existing && Number.isInteger(existing.id)) {
    await chrome.windows.update(existing.id, { focused: true });
    if (origin) {
      try {
        chrome.runtime?.sendMessage?.({ stitchOriginTarget: origin })?.catch?.(() => {});
      } catch {}
    }
    return { focusedExisting: true, windowId: existing.id };
  }
  const params = new URLSearchParams({ mode: 'popup' });
  if (origin) {
    params.set('tabId', String(origin.tabId));
    params.set('project', origin.project);
  }
  const created = await chrome.windows.create({
    url: chrome.runtime.getURL('panel.html') + '?' + params.toString(),
    type: 'popup',
    width: 460,
    height: 760,
    focused: true
  });
  return { focusedExisting: false, windowId: created?.id ?? null };
}

// Toolbar click: opens Side Panel (default) or focuses/creates the single floating Popup window.
// Note: chrome.sidePanel.open MUST be invoked synchronously in the click handler before any await.
chrome.action.onClicked.addListener(tab => {
  try {
    const origin = stitchOriginFromTab(tab);
    if (origin) {
      chrome.storage?.local?.set?.({ [UI_ORIGIN_KEY]: { ...origin, ts: Date.now() } })?.catch?.(() => {});
      try {
        chrome.runtime?.sendMessage?.({ stitchOriginTarget: origin })?.catch?.(() => {});
      } catch {}
    }
    if (uiMode === 'sidepanel' && chrome.sidePanel?.open && Number.isInteger(tab?.windowId)) {
      Promise.resolve(chrome.sidePanel.open({ windowId: tab.windowId })).catch(err => {
        console.error('Stitch Orchestrator sidePanel.open failed, falling back to popup:', err);
        openOrFocusPopupWindow(origin).catch(e => console.error('Stitch Orchestrator:', e));
      });
      return;
    }
    openOrFocusPopupWindow(origin).catch(e => console.error('Stitch Orchestrator:', e));
  } catch (e) {
    console.error('Stitch Orchestrator:', e);
  }
});

// Panel (Side Panel or Popup) <-> Background Coordinator RPC channel.
if (chrome.runtime?.onMessage?.addListener && coordinator) {
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (sender.id !== chrome.runtime.id || !msg?.coordinator) return;
    const handle = async () => {
      switch (msg.coordinator) {
        case 'listProjects':
          return { ok: true, projects: await coordinator.listProjects() };
        case 'getKnownProjects':
          return { ok: true, knownProjects: await coordinator.listKnownProjects() };
        case 'rememberProjects': {
          const entries = Array.isArray(msg.entries) ? msg.entries : [];
          const knownProjects = await coordinator.rememberProjects(entries);
          gateway?.syncKnownProjects?.(entries);
          return { ok: true, knownProjects };
        }
        case 'openProject': {
          const tab = await coordinator.openOrReuseProject({
            projectId: msg.projectId,
            openIfMissing: true,
            activate: true
          });
          return { ok: true, tab };
        }
        case 'getUiPrefs':
          return { ok: true, uiMode: await hydrateUiMode() };
        case 'setUiMode':
          return { ok: true, uiMode: await persistUiMode(msg.uiMode) };
        case 'openPopupWindow': {
          await persistUiMode('popup');
          return { ok: true, ...(await openOrFocusPopupWindow(msg.origin || null)) };
        }
        case 'getState':
          return { ok: true, state: await coordinator.getState(), gateway: gateway?.getStatus() || null, uiMode: await hydrateUiMode() };
        case 'prepare':
          return coordinator.runPrepare({ ...msg.payload, source: 'manual' });
        case 'clear':
          return coordinator.runClear({ ...msg.payload, source: 'manual' });
        case 'cancel':
          return coordinator.cancelJob(msg.jobId);
        case 'activate':
          await coordinator.activateTab(msg.target);
          return { ok: true };
        case 'resolveUncertain':
          return coordinator.resolveUncertainLock(msg.projectId, msg.reason);
        case 'gatewayStatus':
          return { ok: true, gateway: gateway?.getStatus() || null };
        case 'gatewayConfigure':
          return { ok: true, gateway: await gateway.configure(msg.payload) };
        case 'gatewayPair':
          return { ok: true, gateway: await gateway.pairWithCode(msg.payload) };
        case 'gatewayOneClickPair': {
          const req = await gateway.requestOneClickPair(msg.payload || {});
          req.completion.catch(() => {});
          return {
            ok: true,
            requestId: req.requestId,
            approveUrl: req.approveUrl,
            expiresAt: req.expiresAt,
            gateway: gateway.getStatus()
          };
        }
        case 'gatewayUnpair':
          return { ok: true, gateway: await gateway.unpair() };
        default:
          return { ok: false, error: { code: 'VERSION_MISMATCH', message: 'Unknown coordinator action.' } };
      }
    };
    handle().then(reply, err => reply({ ok: false, error: { code: err.code || 'VERIFICATION_FAILED', message: err.message || String(err) } }));
    return true;
  });
}

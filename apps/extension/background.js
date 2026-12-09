// MV3 service worker: launches bound manual popup windows, hosts the shared
// execution coordinator, and manages the opt-in local gateway WebSocket client.
if (typeof importScripts === 'function') {
  try {
    importScripts('core.js', 'panel-model.js', 'observer.js', 'coordinator.js', 'gateway-client.js');
  } catch (e) {
    console.error('Stitch Orchestrator: failed to load background modules:', e);
  }
}

let gateway = null;
const coordinator = globalThis.StitchCoordinator
  ? globalThis.StitchCoordinator.createCoordinator({
      onEvent: event => {
        gateway?.forwardJobEvent(event);
        try {
          chrome.runtime?.sendMessage?.({ stitchCoordinatorEvent: event })?.catch?.(() => {});
        } catch {
          // No popup open; popup is never required for execution.
        }
      }
    })
  : null;

if (coordinator && globalThis.StitchGatewayClient) {
  const version = chrome.runtime?.getManifest?.()?.version || '0.5.0';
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
        // No popup open.
      }
    }
  });
  const ensureStarted = () =>
    coordinator
      .hydrate()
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

// Bind each independent popup window to the Stitch tab that launched it.
chrome.action.onClicked.addListener(async tab => {
  try {
    const url = new URL(tab.url || 'about:blank');
    if (url.origin !== 'https://stitch.google.com' || !url.pathname.startsWith('/projects/') || !Number.isInteger(tab.id)) {
      await chrome.windows.create({ url: chrome.runtime.getURL('panel.html'), type: 'popup', width: 460, height: 760 });
      return;
    }
    const params = new URLSearchParams({ tabId: String(tab.id), project: url.pathname });
    await chrome.windows.create({ url: chrome.runtime.getURL('panel.html') + '?' + params, type: 'popup', width: 460, height: 760, focused: true });
  } catch (e) {
    console.error('Stitch Orchestrator:', e);
  }
});

// Popup <-> Background Coordinator RPC channel (manual execution works with gateway offline).
if (chrome.runtime?.onMessage?.addListener && coordinator) {
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (sender.id !== chrome.runtime.id || !msg?.coordinator) return;
    const handle = async () => {
      switch (msg.coordinator) {
        case 'listProjects':
          return { ok: true, projects: await coordinator.listProjects() };
        case 'getState':
          return { ok: true, state: await coordinator.getState(), gateway: gateway?.getStatus() || null };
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

// Bind each independent window to the Stitch tab that launched it.
chrome.action.onClicked.addListener(async tab => {
  try {
    const url = new URL(tab.url || 'about:blank');
    if (url.origin !== 'https://stitch.google.com' || !url.pathname.startsWith('/projects/') || !Number.isInteger(tab.id)) {
      await chrome.windows.create({url: chrome.runtime.getURL('panel.html'), type:'popup', width:460,height:760});
      return;
    }
    const params = new URLSearchParams({tabId:String(tab.id),project:url.pathname});
    await chrome.windows.create({url:chrome.runtime.getURL('panel.html')+'?'+params, type:'popup',width:460,height:760,focused:true});
  } catch(e) { console.error('Stitch Orchestrator:', e); }
});

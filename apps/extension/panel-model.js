(() => {
  function projectPath(url) {
    try { const u=new URL(url); return u.origin==='https://stitch.google.com' && /^\/projects\/[^/]+\/?$/.test(u.pathname) ? u.pathname.replace(/\/$/,'') : null; } catch {return null;}
  }
  function projects(tabs) {
    return tabs.flatMap(t=>{const path=projectPath(t.url);return path&&Number.isInteger(t.id)?[{tabId:t.id,windowId:t.windowId,path,title:t.title||'',active:!!t.active,lastAccessed:Number.isFinite(t.lastAccessed)?t.lastAccessed:0}]:[];});
  }
  function sameProject(a,b) {return !!a&&!!b&&a.tabId===b.tabId&&a.path===b.path;}
  function frameMatches(url,path) {try {const u=new URL(url);return ['https://stitch.google.com','https://app-companion-430619.appspot.com'].includes(u.origin)&&u.pathname.replace(/\/$/,'')===path;}catch{return false;}}
  function activity(events) {
    const rows=[];let pending=null,verified=0,skipped=0;
    for(const message of events||[]) {
      const match=/^Matched (.*?) → (.*)$/.exec(message);
      if(match){pending={kind:'reference',label:'Matched',ref:match[1],detail:match[2]};rows.push(pending);continue;}
      if(message.startsWith('Verified native chip ')&&pending){pending.label='Verified';pending.node=message.slice('Verified native chip '.length);verified++;pending=null;continue;}
      const skip=/^Skipped (.*?) — (.*)$/.exec(message);
      if(skip){skipped++;rows.push({kind:'warning',label:'Skipped',ref:skip[1],detail:skip[2]});continue;}
      let label='Info',kind='info';
      if(/^STOP:|^Blocked potential/.test(message)){label='Stopped';kind='error';}
      else if(/^Prepared \d+ native/.test(message)){label='Validated';kind='success';}
      else if(/^Send clicked/.test(message)){label='Send clicked';kind='success';}
      else if(/^Draft text and native/.test(message)){label='Cleared';kind='success';}
      else if(/^Auto-submit held/.test(message)){label='Review required';kind='warning';}
      else if(/^Auto-submit off/.test(message)){label='Draft ready';kind='success';}
      else if(/^Editor transaction/.test(message)){label='Preflight';kind='success';}
      else if(/^Newline strategy:/.test(message)){label='Editor schema';kind='diagnostic';}
      rows.push({kind,label,detail:message});
    }
    return {rows,verified,skipped};
  }
  const api={projectPath,projects,sameProject,frameMatches,activity};globalThis.StitchPanelModel=api;if(typeof module!=='undefined')module.exports=api;
})();

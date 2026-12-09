const $=id=>document.getElementById(id);
const {parse}=StitchCore;
const {projectPath,projects,sameProject,frameMatches,activity}=StitchPanelModel;
const params=new URLSearchParams(location.search);
const origin={tabId:Number(params.get('tabId')),path:params.get('project')?.replace(/\/$/,'')};
const hasCoordinator=typeof chrome!=='undefined'&&typeof chrome.runtime?.sendMessage==='function';
let selected=null, available=[], target=null, activeJobId=null, busy=false, timer=null, refreshTimer=null, refreshEpoch=0, initial=true, rawEvents=[], total=0, runLabel='', pollSequence=0, failedTarget=null, activating=false;
const key=p=>`${p.tabId}:${p.path}`;
const label=p=>p.name||((p.title&&!/^Stitch(?:\s*[-–—]\s*Projects)?$/i.test(p.title))?p.title:`Project ${p.path.split('/').at(-1)}`);
const destination=(tabId,f)=>({tabId,options:f.documentId?{documentId:f.documentId}:{frameId:f.frameId}});
function send(t,action,data={}){return chrome.tabs.sendMessage(t.tabId,{stitch:action,...data},t.options);}
function callCoordinator(action,data={}){return chrome.runtime.sendMessage({coordinator:action,...data});}
function status(message,tone='info'){$('state').textContent=message;$('state').dataset.tone=tone;}
function preview(){try{const refs=parse($('prompt').value).filter(t=>t.kind==='mention');const unique=[...new Set(refs.map(t=>t.raw))];$('refs').textContent=`${refs.length} mentions · ${unique.length} unique references`;$('referenceDetails').hidden=!unique.length;const chips=$('referenceChips');chips.replaceChildren();for(const raw of unique){const chip=document.createElement('span');chip.textContent=raw;chips.append(chip);}$('prepare').disabled=!selected||busy||activating||!$('prompt').value.trim();}catch(e){$('refs').textContent=e.message;$('prepare').disabled=true;}}
function controls(){const locked=busy||activating; $('project').disabled=locked;$('refresh').disabled=locked;$('activateTab').disabled=!selected||activating;$('clearStitch').disabled=!selected||locked;$('clearPrompt').disabled=locked||!$('prompt').value;$('autoSubmit').disabled=locked;$('missingPolicy').disabled=locked;$('prompt').disabled=locked;$('recovery').hidden=!failedTarget||!sameProject(failedTarget,selected)||locked;$('retry').disabled=locked||!$('prompt').value.trim();preview(); }
function updateTarget(){ $('target').textContent=selected?`Window ${selected.windowId} · Tab ${selected.tabId} · Project ${selected.path.split('/').at(-1)}${selected.active?' · Active in window':''}${busy?' · Locked':''}`:available.length?'Select the project to receive your prompt.':'No open Stitch project tabs. Open one and refresh.'; controls(); }
function renderProjects(){const select=$('project');select.replaceChildren();const placeholder=document.createElement('option');placeholder.value='';placeholder.textContent=available.length?'Select a Stitch project…':'No open Stitch projects';select.append(placeholder);const groups=new Map();for(const p of available){if(!groups.has(p.windowId)){const group=document.createElement('optgroup');group.label=`Chrome window ${p.windowId}`;groups.set(p.windowId,group);select.append(group);}const o=document.createElement('option');o.value=key(p);o.textContent=`${label(p)} · Tab ${p.tabId}${p.active?' · Active':''}`;o.title=`${p.path} · Window ${p.windowId}`;groups.get(p.windowId).append(o);}select.value=selected?key(selected):'';updateTarget();}
async function framesFor(p){const frames=await chrome.webNavigation.getAllFrames({tabId:p.tabId});return (frames||[]).filter(f=>frameMatches(f.url,p.path)&&(!f.documentLifecycle||f.documentLifecycle==='active'));}
async function getName(p){try{const frames=await framesFor(p);const names=await Promise.all(frames.map(async f=>{try{return (await send(destination(p.tabId,f),'projectInfo'))?.name;}catch{return null;}}));const unique=[...new Set(names.filter(Boolean))];return unique.length===1?unique[0]:null;}catch{return null;}}
async function refreshProjects(){if(busy||activating)return;const epoch=++refreshEpoch;try{const tabs=await chrome.tabs.query({url:'https://stitch.google.com/projects/*'});if(epoch!==refreshEpoch||busy||activating)return;const previous=selected;available=projects(tabs).map(p=>({...p,name:available.find(old=>sameProject(old,p))?.name}));selected=available.find(p=>sameProject(p,previous||(initial?origin:null)))||null;initial=false;renderProjects();const entries=await Promise.all(available.map(async p=>({...p,name:await getName(p)||p.name})));if(epoch!==refreshEpoch||busy||activating)return;available=entries;selected=available.find(p=>sameProject(p,selected))||null;renderProjects();}catch(e){if(epoch!==refreshEpoch||busy||activating)return;available=[];selected=null;renderProjects();$('target').textContent='Could not enumerate project tabs: '+e.message;}}
function scheduleRefresh(){clearTimeout(refreshTimer);if(!busy&&!activating)refreshTimer=setTimeout(refreshProjects,250);}
$('project').addEventListener('change',()=>{if(busy||activating)return;selected=available.find(p=>key(p)===$('project').value)||null;updateTarget();});
$('refresh').addEventListener('click',refreshProjects);
chrome.tabs.onCreated.addListener(scheduleRefresh);chrome.tabs.onRemoved.addListener(scheduleRefresh);chrome.tabs.onUpdated.addListener((id,c)=>{if(c.url||c.title||c.status==='complete')scheduleRefresh();});chrome.tabs.onAttached.addListener(scheduleRefresh);chrome.tabs.onActivated?.addListener(scheduleRefresh);
function showEvents(events){rawEvents=events||[];$('log').textContent=rawEvents.join('\n');$('diagnostics').hidden=!rawEvents.length;$('copyLog').disabled=!rawEvents.length;const result=activity(rawEvents);$('activity').replaceChildren();for(const row of result.rows.filter(r=>r.kind!=='diagnostic')){const li=document.createElement('li'),tag=document.createElement('span'),detail=document.createElement('div');tag.className='event-label';tag.dataset.kind=row.kind;tag.dataset.label=row.label;tag.textContent=row.label;detail.className='event-detail';if(row.ref){const ref=document.createElement('span');ref.className='event-ref';ref.textContent=row.ref;detail.append(ref);}const text=document.createElement('span');text.textContent=row.detail;detail.append(text);if(row.node){const node=document.createElement('span');node.className='event-node';node.textContent=row.node;detail.append(node);}li.append(tag,detail);$('activity').append(li);}$('progress').hidden=total===0;$('progressBar').max=Math.max(total,1);$('progressBar').value=result.verified+result.skipped;$('progressText').textContent=`${result.verified+result.skipped}/${total} processed · ${result.verified} verified${result.skipped?' · '+result.skipped+' skipped':''}`;$('progressPercent').textContent=total?`${Math.floor((result.verified+result.skipped)/total*100)}% processed`:'';}
$('copyLog').addEventListener('click',async()=>{try{await navigator.clipboard.writeText(`${runLabel}\n${$('state').textContent}\n${rawEvents.join('\n')}`);$('copyLog').textContent='Copied';setTimeout(()=>$('copyLog').textContent='Copy log',1200);}catch{$('diagnostics').open=true;}});
$('prompt').addEventListener('input',controls);$('clearPrompt').addEventListener('click',()=>{if(busy||activating)return;$('prompt').value='';controls();});$('autoSubmit').checked=false;$('autoSubmit').addEventListener('change',()=>{$('prepare').textContent=$('autoSubmit').checked?'Prepare & send':'Prepare prompt';});
async function assertTab(p){const tab=await chrome.tabs.get(p.tabId);if(projectPath(tab.url)!==p.path)throw Error('Selected tab changed projects. Refresh and select the intended project.');return tab;}
$('activateTab').addEventListener('click',async()=>{if(!selected||activating)return;const p={...selected};activating=true;refreshEpoch++;controls();try{const tab=await assertTab(p);await chrome.tabs.update(p.tabId,{active:true});const current=await assertTab(p);await chrome.windows.update(current.windowId,{focused:true});await assertTab(p);}catch(e){status('Could not activate tab: '+e.message,'error');}finally{activating=false;controls();if(!busy)refreshProjects();}});
async function findTarget(p){const tab=await assertTab(p);const frames=await framesFor(p);const found=[];for(const f of frames){try{const d=destination(tab.id,f);const probe=await send(d,'probe');if(probe.count)found.push({...d,count:probe.count,active:probe.active});}catch{}}if(found.length!==1||found[0].count!==1)throw Error('Could not identify exactly one editor in the selected project. Reload Stitch after updating, then open its prompt composer.');if(found[0].active)throw Error('An operation is already running in this project.');return {...found[0],windowId:tab.windowId};}
function start(p,count){failedTarget=null;busy=true;refreshEpoch++;total=count;runLabel=`${label(p)} · Project ${p.path.split('/').at(-1)} · Tab ${p.tabId}`;$('runTarget').textContent=runLabel;updateTarget();showEvents([]);status('Locating Stitch editor…','busy');}
function finish(){clearInterval(timer);pollSequence++;busy=false;target=null;activeJobId=null;$('cancel').disabled=true;updateTarget();refreshProjects();}

async function prepareRun(p,{retry=false}={}){
 const autoSubmit=!retry&&$('autoSubmit').checked,missingPolicy=$('missingPolicy').value||'keep-literal',prompt=$('prompt').value;let count;try{count=parse(prompt).filter(t=>t.kind==='mention').length;}catch(e){status(e.message,'error');return;}start(p,count);
 if(hasCoordinator){
  try{
   status(retry?'Clearing selected draft…':'Preparing prompt in background coordinator…','busy');
   $('cancel').disabled=false;
   const projectId=p.path.split('/').at(-1);
   const res=await callCoordinator('prepare',{payload:{projectId,projectPath:p.path,tabId:p.tabId,prompt,autoSubmit,missingPolicy,clearFirst:retry,openIfMissing:false}});
   const job=res?.job;
   showEvents(job?.events||[]);
   const skipped=job?.skipped?.length||0;
   if(!res?.ok){failedTarget=p;status(`Stopped: ${res?.error?.message||'Preparation failed.'}`,'error');return;}
   status(job?.promptSubmitted?`Send dispatched — ${job.chips.length} verified, ${skipped} skipped. Check Stitch for confirmation.`:skipped?`Prepared — ${job.chips.length} verified · ${skipped} skipped; review before sending`:`Prepared — ${job.chips.length} verified · awaiting manual submission`,skipped?'warning':'success');
  }catch(e){status('Stopped: '+e.message,'error');}finally{finish();}
  return;
 }
 try{target=await findTarget(p);status(retry?'Clearing selected draft…':'Preparing prompt…','busy');await chrome.tabs.update(target.tabId,{active:true});await chrome.windows.update(target.windowId,{focused:true});await assertTab(p);
 if(retry){const cleared=await send(target,'clear',{projectPath:p.path});showEvents(cleared.events);if(!cleared.ok)throw Error(cleared.error||'Clear failed');await assertTab(p);status('Preparing prompt…','busy');}
 const dest=target, seq=++pollSequence;let inFlight=false,latestLength=0;
 timer=setInterval(async()=>{if(inFlight)return;inFlight=true;try{const s=await send(dest,'status');if(busy&&seq===pollSequence&&s.active&&s.events.length>=latestLength){latestLength=s.events.length;showEvents(s.events);}}catch{}finally{inFlight=false;}},300);
 const pending=send(dest,'prepare',{prompt,autoSubmit,missingPolicy,projectPath:p.path});$('cancel').disabled=false;const result=await pending;pollSequence++;showEvents(result.events);const skipped=result.skipped?.length||0;
 if(!result.ok)failedTarget=p;
 status(result.ok?(result.submissionRequested?`Send dispatched — ${result.chips.length} verified, ${skipped} skipped. Check Stitch for confirmation.`:skipped?`Prepared — ${result.chips.length} verified · ${skipped} skipped; review before sending`:`Prepared — ${result.chips.length} verified · awaiting manual submission`):`Stopped: ${result.error}`,result.ok?(skipped?'warning':'success'):'error');
 }catch(e){status('Stopped: '+e.message,'error');/* unknown submission outcome: never offer an automatic retry */}finally{finish();}
}
$('prepare').addEventListener('click',async()=>{if(busy||activating||!selected)return;await prepareRun({...selected});});
$('retry').addEventListener('click',async()=>{if(busy||activating||!selected||!sameProject(selected,failedTarget)||!$('prompt').value.trim())return;const p={...selected};if(!confirm(`Clear the draft in ${label(p)} (tab ${p.tabId}) and prepare again? This retry will not send.`))return;$('autoSubmit').checked=false;$('prepare').textContent='Prepare prompt';await prepareRun(p,{retry:true});});
$('cancel').addEventListener('click',async()=>{
 if(hasCoordinator&&activeJobId){$('cancel').disabled=true;try{await callCoordinator('cancel',{jobId:activeJobId});status('Cancelling…','busy');}catch(e){status(e.message,'error');}return;}
 if(target){const dest=target;$('cancel').disabled=true;try{await send(dest,'cancel');if(busy&&target===dest)status('Cancelling…','busy');}catch(e){if(busy&&target===dest)status(e.message,'error');}}
});
$('clearStitch').addEventListener('click',async()=>{
 if(busy||activating||!selected)return;const p={...selected};if(!confirm(`Clear draft text and references in ${label(p)} (tab ${p.tabId})? The local prompt and attachments will remain.`))return;start(p,0);
 if(hasCoordinator){
  try{const res=await callCoordinator('clear',{payload:{projectId:p.path.split('/').at(-1),projectPath:p.path,tabId:p.tabId}});showEvents(res?.events||[]);status(res?.ok?'Stitch input cleared.':'Stopped: '+(res?.error?.message||'Clear failed.'),res?.ok?'success':'error');}catch(e){status('Stopped: '+e.message,'error');}finally{finish();}
  return;
 }
 try{target=await findTarget(p);await assertTab(p);const result=await send(target,'clear',{projectPath:p.path});showEvents(result.events);status(result.ok?'Stitch input cleared.':'Stopped: '+result.error,result.ok?'success':'error');}catch(e){status('Stopped: '+e.message,'error');}finally{finish();}
});

// Gateway status, pairing and kill-switch wiring (only active when running with MV3 background coordinator).
function renderGateway(gw){
 if(!gw)return;
 const badge=$('gatewayBadge'),meta=$('gatewayMeta'),toggle=$('remoteEnabled');
 if(badge){badge.dataset.state=gw.status||'disabled';badge.textContent=gw.status==='connected'?'Gateway connected':gw.status==='connecting'?'Connecting…':gw.status==='error'?'Gateway error':gw.paired?'Gateway offline':'Local only';}
 if(toggle)toggle.checked=!!gw.remoteEnabled;
 if(meta){meta.textContent=gw.lastError?`Gateway: ${gw.lastError}`:gw.status==='connected'?`Connected (${gw.browserSessionId})`:gw.paired?'Paired; enable remote MCP or start the local gateway.':'Remote execution is off by default. Manual mode works offline.';}
}

if(hasCoordinator){
 chrome.runtime.onMessage?.addListener?.(msg=>{
  if(msg?.stitchGatewayStatus)renderGateway(msg.stitchGatewayStatus);
  if(msg?.stitchCoordinatorEvent){
   const ev=msg.stitchCoordinatorEvent;
   if(ev.type==='job_accepted')activeJobId=ev.jobId;
   if(Array.isArray(ev.events))showEvents(ev.events);
   if(ev.source==='remote'||(!busy&&ev.jobId)){
    status(`Background job ${ev.jobId}: ${ev.state}`,ev.state==='failed'||ev.state==='submission_uncertain'?'error':ev.state==='prepared'||ev.state==='send_dispatched'?'success':'busy');
   }
  }
 });
 $('remoteEnabled')?.addEventListener?.('change',async()=>{
  try{const res=await callCoordinator('gatewayConfigure',{payload:{remoteEnabled:$('remoteEnabled').checked}});renderGateway(res?.gateway);}catch(e){status(e.message,'error');}
 });
 $('oneClickPair')?.addEventListener?.('click',async()=>{
  const gatewayHttpUrl=$('gatewayUrl')?.value?.trim()||'http://127.0.0.1:47831';
  try{const res=await callCoordinator('gatewayOneClickPair',{payload:{gatewayHttpUrl,enableRemote:true}});if(!res?.ok)throw Error(res?.error?.message||'1-click pairing failed.');if(res.gateway)renderGateway(res.gateway);status('Opened local dashboard — click Approve pairing once to connect.','busy');}catch(e){status('1-click pairing failed: '+e.message,'error');}
 });
 $('pairGateway')?.addEventListener?.('click',async()=>{
  const code=$('pairingCode')?.value?.trim();
  const gatewayHttpUrl=$('gatewayUrl')?.value?.trim()||'http://127.0.0.1:47831';
  if(!code){status('Enter the one-time pairing code from the CLI or dashboard.','warning');return;}
  try{const res=await callCoordinator('gatewayPair',{payload:{gatewayHttpUrl,pairingCode:code,enableRemote:true}});if(!res?.ok)throw Error(res?.error?.message||'Pairing failed.');$('pairingCode').value='';renderGateway(res.gateway);status('Paired with local gateway.','success');}catch(e){status('Pairing failed: '+e.message,'error');}
 });
 $('unpairGateway')?.addEventListener?.('click',async()=>{
  try{const res=await callCoordinator('gatewayUnpair');renderGateway(res?.gateway);status('Remote execution disabled and gateway unpaired.','info');}catch(e){status(e.message,'error');}
 });
 callCoordinator('getState').then(res=>{
  if(res?.gateway)renderGateway(res.gateway);
  const activeJob=(res?.state?.jobs||[]).findLast?.(j=>['accepted','preflight','preparing','verifying','send_intent_recorded'].includes(j.state));
  if(activeJob){activeJobId=activeJob.jobId;showEvents(activeJob.events||[]);status(`Active ${activeJob.source} job ${activeJob.jobId}: ${activeJob.state}`,'busy');}
 }).catch(()=>{});
}

controls();refreshProjects();

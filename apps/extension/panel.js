const $=id=>document.getElementById(id);
const {parse}=StitchCore;
const {projectPath,projects,sameProject,frameMatches,activity}=StitchPanelModel;
const params=new URLSearchParams(location.search);
const viewMode=params.get('mode')==='popup'?'popup':'sidepanel';
let origin={tabId:Number(params.get('tabId')),path:params.get('project')?.replace(/\/$/,'')};
const hasCoordinator=typeof chrome!=='undefined'&&typeof chrome.runtime?.sendMessage==='function';
const DRAFT_KEY='stitch_ui_draft_v1';
const KNOWN_PROJECTS_KEY='stitch_known_projects_v1';
const UI_ORIGIN_KEY='stitch_ui_origin_v1';
const POLICY_OPTIONS=[
  {value:'keep-literal',title:'Keep as text · review before sending',sub:'Restores missing @NNNN tokens and pauses for manual check'},
  {value:'send-literal',title:'Keep as text · allow auto-submit',sub:'Restores missing @NNNN tokens and still allows Send'},
  {value:'strict',title:'Stop preparation · strict matching',sub:'Aborts immediately if any @NNNN reference is missing'}
];

let selected=null, available=[], knownProjects=new Map(), target=null, activeJobId=null, busy=false, timer=null, refreshTimer=null, refreshEpoch=0, initial=true, rawEvents=[], total=0, runLabel='', pollSequence=0, failedTarget=null, activating=false, hasRun=false, lastStateTone='idle', lastStateText='', saveDraftTimer=null, lastNormalWindowId=null;

const projectIdOf=p=>p?.projectId||(p?.path?p.path.split('/').at(-1):'');
const key=p=>p?.closed?`closed:${p.path}`:`${p.tabId}:${p.path}`;
const isGenericTitle=t=>!t||/^(?:Stitch(?:\s*[-–—|]\s*Projects)?|Projects|Untitled(?:\s+project)?)$/i.test(String(t).trim());
function cleanTabTitle(title){
  const stripped=String(title||'').replace(/\s*[-–—|]\s*(?:Google\s+)?Stitch$/i,'').trim();
  return isGenericTitle(stripped)?null:stripped;
}
function label(p){
  if(!p)return '';
  const pid=projectIdOf(p);
  const cached=knownProjects.get(pid)?.name;
  return p.name||cached||cleanTabTitle(p.title)||(p.closed?'Saved Stitch project':'Stitch project');
}
const destination=(tabId,f)=>({tabId,options:f.documentId?{documentId:f.documentId}:{frameId:f.frameId}});
function send(t,action,data={}){return chrome.tabs.sendMessage(t.tabId,{stitch:action,...data},t.options);}
function callCoordinator(action,data={}){return chrome.runtime.sendMessage({coordinator:action,...data});}

function badgeLabelForTone(tone,text=''){
  if(tone==='busy')return 'Running';
  if(tone==='error')return 'Stopped';
  if(tone==='warning')return 'Needs Review';
  if(tone==='success'){
    if(/^Send dispatched/i.test(text))return 'Sent';
    if(/cleared/i.test(text))return 'Cleared';
    return 'Prepared';
  }
  return 'Idle';
}

function setActivityTone(tone,message,hint=''){
  lastStateTone=tone;
  lastStateText=message;
  const st=$('state'), card=$('stateCard'), badge=$('activityBadge'), hintEl=$('stateHint');
  if(st){st.textContent=message;st.dataset.tone=tone;}
  if(card)card.dataset.tone=tone;
  if(badge){badge.dataset.tone=tone;badge.textContent=badgeLabelForTone(tone,message);}
  if(hintEl)hintEl.textContent=hint;
}

function status(message,tone='info'){
  hasRun=true;
  setActivityTone(tone,message,'');
  scheduleSaveDraft();
}

function updateIdleActivity(){
  if(hasRun||busy)return;
  const promptText=$('prompt').value.trim();
  const hasAny=available.length>0||closedProjectsList().length>0;
  if(!hasAny){
    setActivityTone('idle','No Stitch project tabs detected','Open a Google Stitch project in Chrome, then click Refresh above.');
    return;
  }
  if(!selected){
    setActivityTone('idle','Choose a target project above','Select an open Chrome tab or open a saved project to begin.');
    return;
  }
  if(selected.closed){
    setActivityTone('idle',`${label(selected)} is closed in Chrome`,'Click Open above to launch this project in a Chrome tab.');
    return;
  }
  if(!promptText){
    setActivityTone('idle',`Ready for ${label(selected)}`,'Paste or type a prompt above (use @0001 for native screen chips), then click Prepare prompt.');
    return;
  }
  let mentionCount=0;
  try{mentionCount=parse(promptText).filter(t=>t.kind==='mention').length;}catch{mentionCount=0;}
  const nextAction=$('autoSubmit').checked?'Prepare & send':'Prepare prompt';
  setActivityTone(
    'idle',
    `Ready to run on ${label(selected)}`,
    mentionCount>0
      ?`Click ${nextAction} to insert and verify ${mentionCount} native screen ${mentionCount===1?'chip':'chips'}.`
      :`Click ${nextAction} to load this prompt into the Stitch composer.`
  );
}

function closedProjectsList(){
  const openIds=new Set(available.map(projectIdOf));
  return [...knownProjects.values()]
    .filter(k=>k?.projectId&&!openIds.has(k.projectId))
    .sort((a,b)=>(b.lastWorkedAt||b.updatedAt||0)-(a.lastWorkedAt||a.updatedAt||0))
    .map(k=>({
      closed:true,
      tabId:null,
      windowId:null,
      projectId:k.projectId,
      path:k.path||`/projects/${k.projectId}`,
      name:k.name||null,
      title:'',
      active:false
    }));
}

function allSelectableProjects(){
  return [...available,...closedProjectsList()];
}

function preview(){
  try{
    const refs=parse($('prompt').value).filter(t=>t.kind==='mention');
    const unique=[...new Set(refs.map(t=>t.raw))];
    $('refs').textContent=`${refs.length} mentions · ${unique.length} unique references`;
    $('referenceDetails').hidden=!unique.length;
    const chips=$('referenceChips');
    chips.replaceChildren();
    for(const raw of unique){const chip=document.createElement('span');chip.textContent=raw;chips.append(chip);}
    $('prepare').disabled=!selected||!!selected.closed||busy||activating||!$('prompt').value.trim();
  }catch(e){
    $('refs').textContent=e.message;
    $('prepare').disabled=true;
  }
  updateIdleActivity();
}

function updateActionButton(){
  const btn=$('activateTab'), lbl=$('activateTabLabel');
  if(!btn)return;
  const isClosed=Boolean(selected?.closed);
  btn.classList?.toggle?.('is-open-action',isClosed);
  if(lbl)lbl.textContent=isClosed?'Open':'Activate tab';
  btn.title=isClosed?'Open this saved project in a new Chrome tab':'Bring selected Stitch tab to front';
  btn.setAttribute?.('aria-label',btn.title);
}

function controls(){
  const locked=busy||activating;
  const isClosed=Boolean(selected?.closed);
  $('project').disabled=locked;
  if($('projectTrigger'))$('projectTrigger').disabled=locked;
  $('refresh').disabled=locked;
  $('activateTab').disabled=!selected||activating;
  updateActionButton();
  $('clearStitch').disabled=!selected||isClosed||locked;
  $('clearPrompt').disabled=locked||!$('prompt').value;
  $('autoSubmit').disabled=locked;
  $('missingPolicy').disabled=locked;
  if($('policyTrigger'))$('policyTrigger').disabled=locked;
  $('prompt').disabled=locked;
  $('recovery').hidden=!failedTarget||!selected||selected.closed||!sameProject(failedTarget,selected)||locked;
  $('retry').disabled=locked||!$('prompt').value.trim();
  preview();
}

function updateTarget(){
  if(selected){
    const pid=projectIdOf(selected);
    if(selected.closed){
      $('target').textContent=`${pid} · Closed in Chrome — click Open to launch`;
    }else{
      $('target').textContent=`${pid}${selected.active?' · Active tab':' · Open tab'}${busy?' · Locked':''}`;
    }
  }else if(allSelectableProjects().length){
    $('target').textContent='Select an open or saved Stitch project to target.';
  }else{
    $('target').textContent='No Stitch projects found. Open one in Chrome and click Refresh.';
  }
  controls();
}

function closeAllMenus(){
  for(const [trigId,menuId] of [['projectTrigger','projectMenu'],['policyTrigger','policyMenu']]){
    const trig=$(trigId), menu=$(menuId);
    if(trig)trig.setAttribute?.('aria-expanded','false');
    if(menu)menu.hidden=true;
  }
}

function renderProjectMenu(){
  const trigLabel=$('projectTriggerLabel');
  const menu=$('projectMenu');
  const closed=closedProjectsList();
  const hasAny=available.length>0||closed.length>0;

  if(trigLabel){
    if(selected){
      const pid=projectIdOf(selected);
      trigLabel.textContent=`${label(selected)} · ${pid}`;
      trigLabel.classList?.remove?.('placeholder');
    }else{
      trigLabel.textContent=hasAny?'Select a Stitch project…':'No Stitch projects found';
      trigLabel.classList?.add?.('placeholder');
    }
  }
  if(!menu)return;
  menu.replaceChildren();

  if(!hasAny){
    const empty=document.createElement('div');
    empty.className='select-empty';
    empty.textContent='No open or saved Stitch projects yet. Open a Stitch project in Chrome and refresh.';
    menu.append(empty);
    return;
  }

  const appendGroup=(title,items)=>{
    if(!items.length)return;
    const hdr=document.createElement('div');
    hdr.className='select-group-label';
    hdr.textContent=title;
    menu.append(hdr);
    for(const p of items){
      const val=key(p);
      const pid=projectIdOf(p);
      const opt=document.createElement('button');
      opt.type='button';
      opt.className='select-option';
      opt.setAttribute?.('role','option');
      opt.setAttribute?.('aria-selected',selected&&key(selected)===val?'true':'false');
      opt.dataset.value=val;

      const top=document.createElement('div');
      top.className='select-option-top';
      const titleSpan=document.createElement('span');
      titleSpan.className='select-option-title';
      titleSpan.textContent=label(p);
      top.append(titleSpan);

      if(p.closed){
        const b=document.createElement('span');
        b.className='opt-badge closed';
        b.textContent='Closed';
        top.append(b);
      }else if(p.active){
        const b=document.createElement('span');
        b.className='opt-badge active';
        b.textContent='Active';
        top.append(b);
      }

      const sub=document.createElement('span');
      sub.className='select-option-sub';
      sub.textContent=pid;
      opt.append(top,sub);

      opt.addEventListener('click',()=>{
        if(busy||activating)return;
        selected=allSelectableProjects().find(x=>key(x)===val)||null;
        $('project').value=selected?key(selected):'';
        closeAllMenus();
        renderProjectMenu();
        updateTarget();
        scheduleSaveDraft();
      });
      menu.append(opt);
    }
  };

  appendGroup('Open in Chrome',available);
  if(available.length&&closed.length){
    const div=document.createElement('div');
    div.className='select-divider';
    menu.append(div);
  }
  appendGroup('Closed (saved)',closed);
}

function renderProjects(){
  const select=$('project');
  const closed=closedProjectsList();
  select.replaceChildren();
  const placeholder=document.createElement('option');
  placeholder.value='';
  placeholder.textContent=(available.length||closed.length)?'Select a Stitch project…':'No Stitch projects found';
  select.append(placeholder);

  if(available.length){
    const openGroup=document.createElement('optgroup');
    openGroup.label='Open in Chrome';
    for(const p of available){
      const o=document.createElement('option');
      o.value=key(p);
      o.textContent=`${label(p)} · ${projectIdOf(p)}${p.active?' · Active':''}`;
      openGroup.append(o);
    }
    select.append(openGroup);
  }
  if(closed.length){
    const closedGroup=document.createElement('optgroup');
    closedGroup.label='Closed (saved)';
    for(const p of closed){
      const o=document.createElement('option');
      o.value=key(p);
      o.textContent=`${label(p)} · ${projectIdOf(p)} · Closed`;
      closedGroup.append(o);
    }
    select.append(closedGroup);
  }
  select.value=selected?key(selected):'';
  renderProjectMenu();
  updateTarget();
}

function renderPolicyMenu(){
  const current=$('missingPolicy').value||'keep-literal';
  const found=POLICY_OPTIONS.find(o=>o.value===current)||POLICY_OPTIONS[0];
  if($('policyTriggerLabel'))$('policyTriggerLabel').textContent=found.title;
  const menu=$('policyMenu');
  if(!menu)return;
  menu.replaceChildren();
  for(const item of POLICY_OPTIONS){
    const opt=document.createElement('button');
    opt.type='button';
    opt.className='select-option';
    opt.setAttribute?.('role','option');
    opt.setAttribute?.('aria-selected',item.value===current?'true':'false');
    opt.dataset.value=item.value;
    const t=document.createElement('span');
    t.className='select-option-title';
    t.textContent=item.title;
    const s=document.createElement('span');
    s.className='meta';
    s.textContent=item.sub;
    opt.append(t,s);
    opt.addEventListener('click',()=>{
      if(busy||activating)return;
      $('missingPolicy').value=item.value;
      closeAllMenus();
      renderPolicyMenu();
      scheduleSaveDraft();
    });
    menu.append(opt);
  }
}

function wireCustomDropdown(trigId,menuId){
  const trig=$(trigId), menu=$(menuId);
  if(!trig||!menu)return;
  trig.addEventListener('click',e=>{
    e?.stopPropagation?.();
    if(trig.disabled)return;
    const willOpen=menu.hidden;
    closeAllMenus();
    menu.hidden=!willOpen;
    trig.setAttribute?.('aria-expanded',willOpen?'true':'false');
  });
  trig.addEventListener('keydown',e=>{
    if(e?.key==='Escape'){closeAllMenus();return;}
    if(e?.key==='ArrowDown'||e?.key==='Enter'||e?.key===' '){
      if(menu.hidden){
        e.preventDefault?.();
        closeAllMenus();
        menu.hidden=false;
        trig.setAttribute?.('aria-expanded','true');
        menu.querySelector?.('.select-option')?.focus?.();
      }
    }
  });
  menu.addEventListener('keydown',e=>{
    const opts=[...(menu.querySelectorAll?.('.select-option')||[])];
    const idx=opts.indexOf(document.activeElement);
    if(e?.key==='Escape'){closeAllMenus();trig.focus?.();return;}
    if(e?.key==='ArrowDown'){e.preventDefault?.();opts[(idx+1)%Math.max(opts.length,1)]?.focus?.();}
    if(e?.key==='ArrowUp'){e.preventDefault?.();opts[(idx-1+opts.length)%Math.max(opts.length,1)]?.focus?.();}
  });
}

async function loadKnownProjects(){
  if(hasCoordinator){
    try{
      const res=await callCoordinator('getKnownProjects');
      const liveIds=new Set((res?.knownProjects||[]).map(k=>k?.projectId));
      for(const id of [...knownProjects.keys()])if(!liveIds.has(id))knownProjects.delete(id);
      for(const k of res?.knownProjects||[]){
        if(!k?.projectId)continue;
        const prev=knownProjects.get(k.projectId);
        knownProjects.set(k.projectId,{
          projectId:k.projectId,
          path:k.path||`/projects/${k.projectId}`,
          name:k.name||prev?.name||null,
          updatedAt:Math.max(k.updatedAt||0,prev?.updatedAt||0),
          lastWorkedAt:Math.max(k.lastWorkedAt||0,prev?.lastWorkedAt||0)
        });
      }
      return;
    }catch{}
  }
  try{
    const saved=(await chrome.storage?.local?.get?.(KNOWN_PROJECTS_KEY))?.[KNOWN_PROJECTS_KEY];
    if(saved&&typeof saved==='object'){
      for(const k of Object.values(saved)){
        if(k?.projectId)knownProjects.set(k.projectId,k);
      }
    }
  }catch{}
}

async function persistKnownProjects(entries){
  const toSave=[];
  const ts=Date.now();
  for(const p of entries||[]){
    const pid=projectIdOf(p);
    if(!pid)continue;
    const incomingName=(p.name&&!isGenericTitle(p.name))?p.name.trim():cleanTabTitle(p.title);
    const prev=knownProjects.get(pid);
    const nextName=incomingName||prev?.name||null;
    const worked=Math.max(prev?.lastWorkedAt||0,p.lastAccessed||0,p.active?ts:0);
    const record={projectId:pid,path:`/projects/${pid}`,name:nextName,updatedAt:prev?.name===nextName&&prev?.updatedAt?prev.updatedAt:ts,lastWorkedAt:worked};
    if(!prev||prev.name!==nextName||(prev.lastWorkedAt||0)!==worked){
      knownProjects.set(pid,record);
      toSave.push(record);
    }else if(!prev.updatedAt){
      knownProjects.set(pid,record);
    }
  }
  if(!toSave.length)return;
  if(hasCoordinator){
    callCoordinator('rememberProjects',{entries:toSave}).catch(()=>{});
  }else if(chrome.storage?.local?.set){
    const obj=Object.fromEntries(knownProjects.entries());
    chrome.storage.local.set({[KNOWN_PROJECTS_KEY]:obj}).catch(()=>{});
  }
}

async function ensureInjectedTab(tabId){
  if(!chrome.scripting?.executeScript||!Number.isInteger(tabId))return false;
  try{
    await chrome.scripting.executeScript({target:{tabId,allFrames:true},world:'MAIN',files:['editor-bridge.js']});
    await chrome.scripting.executeScript({target:{tabId,allFrames:true},files:['core.js','observer.js','content.js']});
    return true;
  }catch{return false;}
}
async function framesFor(p){const frames=await chrome.webNavigation.getAllFrames({tabId:p.tabId});return (frames||[]).filter(f=>frameMatches(f.url,p.path)&&(!f.documentLifecycle||f.documentLifecycle==='active'));}
async function getName(p){
  const readOnce=async()=>{
    const frames=await framesFor(p);
    let responded=false;
    const names=await Promise.all(frames.map(async f=>{
      try{const r=await send(destination(p.tabId,f),'projectInfo');responded=true;return r?.name||null;}catch(e){return null;}
    }));
    const unique=[...new Set(names.filter(n=>n&&!isGenericTitle(n)))];
    return {responded,name:unique.length===1?unique[0]:null};
  };
  try{
    const first=await readOnce();
    if(first.name)return first.name;
    if(await ensureInjectedTab(p.tabId)){
      const second=await readOnce();
      return second.name;
    }
    return null;
  }catch{return null;}
}

async function refreshProjects({animate=false}={}){
  if(busy||activating)return;
  const epoch=++refreshEpoch;
  const spinStart=Date.now();
  const refreshBtn=$('refresh');
  if(animate&&refreshBtn?.classList)refreshBtn.classList.add('spinning');
  try{
    await loadKnownProjects();
    const tabs=await chrome.tabs.query({url:'https://stitch.google.com/projects/*'});
    if(epoch!==refreshEpoch||busy||activating)return;
    const previous=selected;
    const prevPid=previous?projectIdOf(previous):null;
    available=projects(tabs).map(p=>{
      const pid=projectIdOf(p);
      const prevOpen=available.find(old=>sameProject(old,p));
      const cachedName=knownProjects.get(pid)?.name||null;
      return {...p,projectId:pid,closed:false,name:prevOpen?.name||cleanTabTitle(p.title)||cachedName||null};
    }).sort((a,b)=>(b.active-a.active)||((b.lastAccessed||0)-(a.lastAccessed||0)));

    const pickTarget=()=>{
      const all=allSelectableProjects();
      if(previous){
        if(!previous.closed){
          const exact=available.find(p=>sameProject(p,previous));
          if(exact)return exact;
          const byId=all.find(p=>projectIdOf(p)===prevPid);
          if(byId)return byId;
        }else{
          // If a closed project was just opened, switch smoothly to its open tab!
          const openedNow=available.find(p=>projectIdOf(p)===prevPid);
          if(openedNow)return openedNow;
          const stillClosed=all.find(p=>p.closed&&projectIdOf(p)===prevPid);
          if(stillClosed)return stillClosed;
        }
      }
      if(initial&&origin?.path){
        const orig=available.find(p=>sameProject(p,origin))||available.find(p=>p.path===origin.path);
        if(orig)return orig;
      }
      return available.find(p=>p.active)||available[0]||null;
    };

    selected=pickTarget();
    initial=false;
    renderProjects();

    const entries=await Promise.all(available.map(async p=>{
      const liveName=await getName(p);
      return {...p,name:liveName||p.name||knownProjects.get(projectIdOf(p))?.name||null};
    }));
    if(epoch!==refreshEpoch||busy||activating)return;
    available=entries;
    await persistKnownProjects(entries);
    selected=allSelectableProjects().find(p=>selected&&key(p)===key(selected))||pickTarget();
    renderProjects();
  }catch(e){
    if(epoch!==refreshEpoch||busy||activating)return;
    available=[];selected=null;renderProjects();
    $('target').textContent='Could not enumerate project tabs: '+e.message;
  }finally{
    if(animate&&refreshBtn?.classList){
      const elapsed=Date.now()-spinStart;
      const wait=Math.max(0,450-elapsed);
      setTimeout(()=>refreshBtn.classList.remove('spinning'),wait);
    }
  }
}

function scheduleRefresh(){clearTimeout(refreshTimer);if(!busy&&!activating)refreshTimer=setTimeout(()=>refreshProjects({animate:false}),250);}

function snapshotDraft(){
  return {
    prompt:$('prompt').value||'',
    selectedKey:selected?key(selected):'',
    selectedProjectId:selected?projectIdOf(selected):'',
    autoSubmit:!!$('autoSubmit').checked,
    missingPolicy:$('missingPolicy').value||'keep-literal',
    hasRun,
    runLabel,
    stateText:lastStateText,
    stateTone:lastStateTone,
    rawEvents,
    total,
    updatedAt:Date.now()
  };
}

async function saveDraftNow(){
  if(!chrome.storage?.local?.set)return;
  try{await chrome.storage.local.set({[DRAFT_KEY]:snapshotDraft()});}catch{}
}
function scheduleSaveDraft(){
  clearTimeout(saveDraftTimer);
  saveDraftTimer=setTimeout(()=>{saveDraftNow();},180);
}

async function hydrateDraft(){
  if(!chrome.storage?.local?.get)return;
  try{
    const data=await chrome.storage.local.get([DRAFT_KEY,UI_ORIGIN_KEY]);
    const savedOrigin=data?.[UI_ORIGIN_KEY];
    if(!origin?.path&&savedOrigin?.path&&(Date.now()-(savedOrigin.ts||0)<15000)){
      origin={tabId:Number(savedOrigin.tabId),path:String(savedOrigin.path).replace(/\/$/,'')};
    }
    const d=data?.[DRAFT_KEY];
    if(!d||typeof d!=='object')return;
    if(typeof d.prompt==='string'&&!$('prompt').value)$('prompt').value=d.prompt;
    if(typeof d.autoSubmit==='boolean'){
      $('autoSubmit').checked=d.autoSubmit;
      $('prepare').textContent=d.autoSubmit?'Prepare & send':'Prepare prompt';
    }
    if(typeof d.missingPolicy==='string'&&POLICY_OPTIONS.some(o=>o.value===d.missingPolicy)){
      $('missingPolicy').value=d.missingPolicy;
    }
    if(d.selectedProjectId&&!origin?.path){
      origin={tabId:NaN,path:`/projects/${d.selectedProjectId}`};
    }
    if(d.hasRun&&d.stateText){
      hasRun=true;
      total=Number(d.total||0);
      runLabel=d.runLabel||'';
      if($('runTarget')){$('runTarget').textContent=runLabel;$('runTarget').hidden=!runLabel;}
      showEvents(Array.isArray(d.rawEvents)?d.rawEvents:[]);
      setActivityTone(d.stateTone||'info',d.stateText,'');
    }
  }catch{}
}

function updateViewModeButton(){
  const btn=$('toggleViewMode'), icon=$('toggleViewIcon');
  if(!btn)return;
  const isSide=viewMode==='sidepanel';
  btn.title=isSide?'Pop out to floating window':'Dock to Chrome side panel';
  btn.setAttribute?.('aria-label',btn.title);
  if(icon){
    icon.innerHTML=isSide
      ?'<rect x="3" y="6" width="14" height="14" rx="2"/><path d="M11 3h10v10M21 3 11 13"/>'
      :'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16M11 9l-3 3 3 3"/>';
  }
}

async function trackLastNormalWindow(){
  if(!chrome.windows?.getAll)return;
  try{
    const wins=await chrome.windows.getAll({windowTypes:['normal']});
    const focused=wins.find(w=>w.focused)||wins[0];
    if(focused&&Number.isInteger(focused.id))lastNormalWindowId=focused.id;
  }catch{}
}

$('toggleViewMode')?.addEventListener?.('click',async()=>{
  await saveDraftNow();
  if(viewMode==='sidepanel'){
    const originPayload=selected&&!selected.closed?{tabId:selected.tabId,project:selected.path}:null;
    if(hasCoordinator){
      await callCoordinator('openPopupWindow',{origin:originPayload});
    }else if(chrome.windows?.create){
      await chrome.windows.create({url:chrome.runtime.getURL('panel.html?mode=popup'),type:'popup',width:460,height:760,focused:true});
    }
    try{window.close();}catch{}
    return;
  }
  // Popup -> Side Panel: invoke chrome.sidePanel.open synchronously inside user click!
  const targetWinId=selected?.windowId||lastNormalWindowId;
  if(chrome.sidePanel?.open&&Number.isInteger(targetWinId)){
    try{
      chrome.storage?.local?.set?.({stitch_ui_prefs_v1:{uiMode:'sidepanel'}});
      await chrome.sidePanel.open({windowId:targetWinId});
      try{window.close();}catch{}
      return;
    }catch(e){
      status('Could not dock to side panel: '+(e?.message||e),'error');
      return;
    }
  }
  status('Open a normal Chrome browser window first to dock to the side panel.','warning');
});

$('project').addEventListener('change',()=>{
  if(busy||activating)return;
  selected=allSelectableProjects().find(p=>key(p)===$('project').value)||null;
  renderProjectMenu();
  updateTarget();
  scheduleSaveDraft();
});
$('missingPolicy').addEventListener('change',()=>{renderPolicyMenu();scheduleSaveDraft();});
$('refresh').addEventListener('click',()=>refreshProjects({animate:true}));
wireCustomDropdown('projectTrigger','projectMenu');
wireCustomDropdown('policyTrigger','policyMenu');
document.addEventListener?.('click',e=>{
  const t=e?.target;
  if(!t?.closest?.('.custom-select'))closeAllMenus();
});

chrome.tabs.onCreated.addListener(scheduleRefresh);
chrome.tabs.onRemoved.addListener(scheduleRefresh);
chrome.tabs.onUpdated.addListener((id,c)=>{if(c.url||c.title||c.status==='complete')scheduleRefresh();});
chrome.tabs.onAttached.addListener(scheduleRefresh);
chrome.tabs.onActivated?.addListener(scheduleRefresh);

function showEvents(events){
  rawEvents=events||[];
  $('log').textContent=rawEvents.join('\n');
  $('diagnostics').hidden=!rawEvents.length;
  $('copyLog').disabled=!rawEvents.length;
  $('copyLog').hidden=!rawEvents.length;
  const result=activity(rawEvents);
  $('activity').replaceChildren();
  for(const row of result.rows.filter(r=>r.kind!=='diagnostic')){
    const li=document.createElement('li'), tag=document.createElement('span'), detail=document.createElement('div');
    tag.className='event-label';tag.dataset.kind=row.kind;tag.dataset.label=row.label;tag.textContent=row.label;
    detail.className='event-detail';
    if(row.ref){const ref=document.createElement('span');ref.className='event-ref';ref.textContent=row.ref;detail.append(ref);}
    const text=document.createElement('span');text.textContent=row.detail;detail.append(text);
    if(row.node){const node=document.createElement('span');node.className='event-node';node.textContent=row.node;detail.append(node);}
    li.append(tag,detail);
    $('activity').append(li);
  }
  $('progress').hidden=total===0;
  $('progressBar').max=Math.max(total,1);
  $('progressBar').value=result.verified+result.skipped;
  $('progressText').textContent=`${result.verified+result.skipped}/${total} processed · ${result.verified} verified${result.skipped?' · '+result.skipped+' skipped':''}`;
  $('progressPercent').textContent=total?`${Math.floor((result.verified+result.skipped)/total*100)}% processed`:'';
}

$('copyLog').addEventListener('click',async()=>{
  try{
    await navigator.clipboard.writeText(`${runLabel}\n${$('state').textContent}\n${rawEvents.join('\n')}`);
    $('copyLog').textContent='Copied';
    setTimeout(()=>$('copyLog').textContent='Copy log',1200);
  }catch{$('diagnostics').open=true;}
});
$('prompt').addEventListener('input',()=>{controls();scheduleSaveDraft();});
$('clearPrompt').addEventListener('click',()=>{if(busy||activating)return;$('prompt').value='';controls();scheduleSaveDraft();});
$('autoSubmit').checked=false;
$('autoSubmit').addEventListener('change',()=>{
  $('prepare').textContent=$('autoSubmit').checked?'Prepare & send':'Prepare prompt';
  updateIdleActivity();
  scheduleSaveDraft();
});

async function assertTab(p){
  const tab=await chrome.tabs.get(p.tabId);
  if(projectPath(tab.url)!==p.path)throw Error('Selected tab changed projects. Refresh and select the intended project.');
  return tab;
}

$('activateTab').addEventListener('click',async()=>{
  if(!selected||activating)return;
  const p={...selected};
  activating=true;refreshEpoch++;controls();
  try{
    if(p.closed){
      const pid=projectIdOf(p);
      status(`Opening ${label(p)} in Chrome…`,'busy');
      if(hasCoordinator){
        const res=await callCoordinator('openProject',{projectId:pid});
        if(!res?.ok)throw Error(res?.error?.message||'Could not open project.');
      }else{
        await chrome.tabs.create({url:`https://stitch.google.com/projects/${pid}`,active:true});
      }
      status(`Opened ${label(p)} in Chrome.`,'success');
    }else{
      const tab=await assertTab(p);
      await chrome.tabs.update(p.tabId,{active:true});
      const current=await assertTab(p);
      await chrome.windows.update(current.windowId,{focused:true});
      await assertTab(p);
    }
  }catch(e){
    status((p.closed?'Could not open project: ':'Could not activate tab: ')+e.message,'error');
  }finally{
    activating=false;controls();
    if(!busy)refreshProjects({animate:false});
  }
});

async function findTarget(p){
  const tab=await assertTab(p);
  const frames=await framesFor(p);
  const found=[];
  for(const f of frames){
    try{
      const d=destination(tab.id,f);
      const probe=await send(d,'probe');
      if(probe.count)found.push({...d,count:probe.count,active:probe.active});
    }catch{}
  }
  if(found.length!==1||found[0].count!==1)throw Error('Could not identify exactly one editor in the selected project. Reload Stitch after updating, then open its prompt composer.');
  if(found[0].active)throw Error('An operation is already running in this project.');
  return {...found[0],windowId:tab.windowId};
}

function start(p,count){
  failedTarget=null;busy=true;hasRun=true;refreshEpoch++;total=count;
  runLabel=`${label(p)} · ${projectIdOf(p)}`;
  $('runTarget').textContent=runLabel;
  $('runTarget').hidden=false;
  updateTarget();showEvents([]);
  status('Locating Stitch editor…','busy');
}
function finish(){clearInterval(timer);pollSequence++;busy=false;target=null;activeJobId=null;$('cancel').disabled=true;updateTarget();refreshProjects({animate:false});scheduleSaveDraft();}

async function prepareRun(p,{retry=false}={}){
  const autoSubmit=!retry&&$('autoSubmit').checked, missingPolicy=$('missingPolicy').value||'keep-literal', prompt=$('prompt').value;
  let count;
  try{count=parse(prompt).filter(t=>t.kind==='mention').length;}catch(e){status(e.message,'error');return;}
  start(p,count);
  if(hasCoordinator){
    try{
      status(retry?'Clearing selected draft…':'Preparing prompt in background coordinator…','busy');
      $('cancel').disabled=false;
      const projectId=projectIdOf(p);
      const res=await callCoordinator('prepare',{payload:{projectId,projectPath:p.path,tabId:p.tabId,prompt,autoSubmit,missingPolicy,clearFirst:retry,openIfMissing:false}});
      const job=res?.job;
      showEvents(job?.events||[]);
      const skipped=job?.skipped?.length||0;
      if(!res?.ok){failedTarget=p;status(`Stopped: ${res?.error?.message||'Preparation failed.'}`,'error');return;}
      status(job?.promptSubmitted?`Send dispatched — ${job.chips.length} verified, ${skipped} skipped. Check Stitch for confirmation.`:skipped?`Prepared — ${job.chips.length} verified · ${skipped} skipped; review before sending`:`Prepared — ${job.chips.length} verified · awaiting manual submission`,skipped?'warning':'success');
    }catch(e){status('Stopped: '+e.message,'error');}finally{finish();}
    return;
  }
  try{
    target=await findTarget(p);status(retry?'Clearing selected draft…':'Preparing prompt…','busy');
    await chrome.tabs.update(target.tabId,{active:true});await chrome.windows.update(target.windowId,{focused:true});await assertTab(p);
    if(retry){const cleared=await send(target,'clear',{projectPath:p.path});showEvents(cleared.events);if(!cleared.ok)throw Error(cleared.error||'Clear failed');await assertTab(p);status('Preparing prompt…','busy');}
    const dest=target, seq=++pollSequence;let inFlight=false,latestLength=0;
    timer=setInterval(async()=>{if(inFlight)return;inFlight=true;try{const s=await send(dest,'status');if(busy&&seq===pollSequence&&s.active&&s.events.length>=latestLength){latestLength=s.events.length;showEvents(s.events);}}catch{}finally{inFlight=false;}},300);
    const pending=send(dest,'prepare',{prompt,autoSubmit,missingPolicy,projectPath:p.path});$('cancel').disabled=false;const result=await pending;pollSequence++;showEvents(result.events);const skipped=result.skipped?.length||0;
    if(!result.ok)failedTarget=p;
    status(result.ok?(result.submissionRequested?`Send dispatched — ${result.chips.length} verified, ${skipped} skipped. Check Stitch for confirmation.`:skipped?`Prepared — ${result.chips.length} verified · ${skipped} skipped; review before sending`:`Prepared — ${result.chips.length} verified · awaiting manual submission`):`Stopped: ${result.error}`,result.ok?(skipped?'warning':'success'):'error');
  }catch(e){status('Stopped: '+e.message,'error');}finally{finish();}
}

$('prepare').addEventListener('click',async()=>{if(busy||activating||!selected||selected.closed)return;await prepareRun({...selected});});
$('retry').addEventListener('click',async()=>{if(busy||activating||!selected||selected.closed||!sameProject(selected,failedTarget)||!$('prompt').value.trim())return;const p={...selected};if(!confirm(`Clear the draft in ${label(p)} and prepare again? This retry will not send.`))return;$('autoSubmit').checked=false;$('prepare').textContent='Prepare prompt';await prepareRun(p,{retry:true});});
$('cancel').addEventListener('click',async()=>{
  if(hasCoordinator&&activeJobId){$('cancel').disabled=true;try{await callCoordinator('cancel',{jobId:activeJobId});status('Cancelling…','busy');}catch(e){status(e.message,'error');}return;}
  if(target){const dest=target;$('cancel').disabled=true;try{await send(dest,'cancel');if(busy&&target===dest)status('Cancelling…','busy');}catch(e){if(busy&&target===dest)status(e.message,'error');}}
});
$('clearStitch').addEventListener('click',async()=>{
  if(busy||activating||!selected||selected.closed)return;const p={...selected};
  if(!confirm(`Clear draft text and references in ${label(p)}? The local prompt and attachments will remain.`))return;
  start(p,0);
  if(hasCoordinator){
    try{const res=await callCoordinator('clear',{payload:{projectId:projectIdOf(p),projectPath:p.path,tabId:p.tabId}});showEvents(res?.events||[]);status(res?.ok?'Stitch input cleared.':'Stopped: '+(res?.error?.message||'Clear failed.'),res?.ok?'success':'error');}catch(e){status('Stopped: '+e.message,'error');}finally{finish();}
    return;
  }
  try{target=await findTarget(p);await assertTab(p);const result=await send(target,'clear',{projectPath:p.path});showEvents(result.events);status(result.ok?'Stitch input cleared.':'Stopped: '+result.error,result.ok?'success':'error');}catch(e){status('Stopped: '+e.message,'error');}finally{finish();}
});

// Gateway status, pairing and kill-switch wiring.
function renderGateway(gw){
  if(!gw)return;
  const badge=$('gatewayBadge'),meta=$('gatewayMeta'),toggle=$('remoteEnabled');
  if(badge){badge.dataset.state=gw.status||'disabled';badge.textContent=gw.status==='connected'?'Gateway connected':gw.status==='connecting'?'Connecting…':gw.status==='error'?'Gateway error':gw.paired?'Gateway offline':'Local only';}
  if(toggle)toggle.checked=!!gw.remoteEnabled;
  if(meta){meta.textContent=gw.lastError?`Gateway: ${gw.lastError}`:gw.status==='connected'?`Connected (${gw.browserSessionId})`:gw.paired?'Paired; enable remote MCP or start the local gateway.':'Remote execution is off by default. Manual mode works completely standalone without a gateway.';}
}

if(hasCoordinator){
  chrome.runtime.onMessage?.addListener?.(msg=>{
    if(msg?.stitchGatewayStatus){renderGateway(msg.stitchGatewayStatus);if(msg.stitchGatewayStatus.status==='connected')scheduleRefresh();}
    if(msg?.stitchOriginTarget?.path&&!busy&&!activating){
      origin={tabId:Number(msg.stitchOriginTarget.tabId),path:String(msg.stitchOriginTarget.path).replace(/\/$/,'')};
      const match=available.find(p=>sameProject(p,origin))||available.find(p=>p.path===origin.path);
      if(match){selected=match;renderProjects();scheduleSaveDraft();}
    }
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

const extensionVersion = chrome.runtime?.getManifest?.()?.version;
if ($('extensionVersion') && extensionVersion) $('extensionVersion').textContent = 'v' + extensionVersion;
updateViewModeButton();
renderPolicyMenu();
trackLastNormalWindow();
controls();
hydrateDraft().then(()=>{renderPolicyMenu();return refreshProjects({animate:false});});

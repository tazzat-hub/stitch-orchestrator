(() => {
  if (globalThis.__stitchOrchestratorContentLoaded) return;
  globalThis.__stitchOrchestratorContentLoaded = true;
  const {parse,choose,matches,normalize,canonical}=globalThis.StitchCore;
  const EDITOR='[data-testid="agent-prompt-input"] .tiptap.ProseMirror[contenteditable="true"]';
  const CHIP='[data-mention-chip]';
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  let run=null;
  const visible=e=>e.isConnected && e.getClientRects().length>0 && getComputedStyle(e).visibility!=='hidden';
  const editors=()=>[...document.querySelectorAll(EDITOR)].filter(visible);
  const chips=e=>[...e.querySelectorAll(CHIP)].map(c=>({id:c.dataset.mentionChip,label:c.getAttribute('title')||c.textContent}));
  function serialized(e,refs=[]) {
    let i=0;
    function walk(n) {
      if(n.nodeType===3) return n.nodeValue;
      if(n.nodeType!==1) return '';
      if(n.matches(CHIP)) return refs[i++]?.raw || n.textContent;
      if(n.matches('br.ProseMirror-trailingBreak')) return '';
      if(n.matches('br')) return '\n';
      return [...n.childNodes].map(walk).join('');
    }
    return [...e.childNodes].map(walk).join('\n');
  }
  function guard(e) {
    if(run?.blocked) throw Error(run.blocked);
    if(run?.cancelled) throw Error('Cancelled by user.');
    if(!e.isConnected || editors().length!==1 || editors()[0]!==e) throw Error('Editor changed during preparation.');
    if(location.href!==run.url) throw Error('Project changed during preparation.');
  }
  function caretEnd(e) {
    guard(e); e.focus({preventScroll:true});
    const range=document.createRange(); range.selectNodeContents(e); range.collapse(false);
    // Place inside last paragraph, not after the final block or trailing break.
    const p=e.lastElementChild;
    if(p?.matches('p,div')) {range.selectNodeContents(p); range.collapse(false); if(p.lastChild?.nodeName==='BR') range.setStartBefore(p.lastChild);range.collapse(true);}
    const s=getSelection();s.removeAllRanges();s.addRange(range);
  }
  function bridge(e,action,text='') {
    const nonce=crypto.randomUUID();let response;
    const eventName='stitch-orchestrator:editor-response:v012';
    const receive=event=>{try{const r=JSON.parse(event.detail);if(r.nonce===nonce)response=r;}catch{}};
    e.addEventListener(eventName,receive);
    try{e.dispatchEvent(new CustomEvent('stitch-orchestrator:editor-request:v012',{bubbles:true,detail:JSON.stringify({nonce,action,text})}));}
    finally{e.removeEventListener(eventName,receive);}
    if(!response?.ok)throw Error(response?.error||'Editor bridge unavailable. Reload Stitch after updating the extension.');
    return response;
  }
  async function insert(e,text,query=false) {
    if(!text) return;
    guard(e);
    if(query) {
      // Keep the live-tested suggestion trigger, but never let it insert a newline.
      if(/[\r\n\u2028\u2029]/.test(text))throw Error('Unsafe mention query.');
      caretEnd(e);
      if(!document.execCommand('insertText',false,text))throw Error('Chrome rejected mention query.');
    } else bridge(e,'append',text);
    await sleep(90);guard(e);
  }
  async function trimAutoSpace(e) {
    guard(e);bridge(e,'trim-space');await sleep(90);guard(e);
  }
  function options() {
    return [...document.querySelectorAll('[role="listbox"] button[role="option"]')].filter(o=>o.isConnected&&!o.disabled&&o.getAttribute('aria-disabled')!=='true'&&o.id.includes('-opt-node_')&&visible(o.closest('[role="listbox"]'))).map(el=>({el,id:el.id.slice(el.id.lastIndexOf('-opt-')+5),label:el.querySelector('span.truncate')?.textContent?.trim()||''})).filter(o=>o.label);
  }
  function report(message) {run?.events.push(message);}
  async function resolve(e,ref,refs,expectedPrefix,skipMissing) {
    const before=chips(e);
    await insert(e,'@',true);
    await sleep(150);
    await insert(e,ref.query,true);
    if(canonical(serialized(e,refs))!==canonical(expectedPrefix+'@'+ref.query)) throw Error('Mention query did not enter the editor as expected: '+ref.raw);
    const deadline=Date.now()+6000;let choice,lastSignature='',stableSince=0,seen=[],sawExact=false,sawAmbiguous=false;
    while(Date.now()<deadline) {
      guard(e); const opts=options(); seen=opts.map(o=>o.label);
      choice=choose(ref,opts);
      sawExact ||= choice.status!=='missing'; sawAmbiguous ||= choice.status==='ambiguous';
      const signature=opts.map(o=>o.id+' '+o.label).join('\n');
      if(signature!==lastSignature){lastSignature=signature;stableSince=Date.now();}
      if(choice.status==='unique' && Date.now()-stableSince>=350) break;
      await sleep(100);
    }
    if(sawAmbiguous || choice?.status!=='unique' || Date.now()-stableSince<350) {
      if(skipMissing && !sawExact && choice?.status==='missing') {
        guard(e);
        bridge(e,'keep-literal',JSON.stringify({query:'@'+ref.query,raw:ref.raw}));
        await sleep(150);guard(e);
        if(canonical(serialized(e,refs))!==canonical(expectedPrefix+ref.raw)||JSON.stringify(chips(e))!==JSON.stringify(before)) throw Error('Literal mention verification failed for '+ref.raw);
        await waitForDropdownClosed(e);
        report(`Skipped ${ref.raw} — no exact match; kept as plain text.`);
        return null;
      }
      throw Error(`${ref.raw}: ${sawAmbiguous?'multiple exact matches':'no stable exact match'}. Results: ${seen.slice(0,10).join(' | ')||'(none)'}`);
    }
    const option=choice.option;
    report(`Matched ${ref.raw} → ${option.label}`);
    // Select through Stitch's own option handler, never forge chip HTML.
    option.el.scrollIntoView({block:'nearest'});
    guard(e);
    option.el.click();
    const end=Date.now()+2500;
    while(Date.now()<end) {
      guard(e); const after=chips(e);
      if(after.length===before.length+1 && after.slice(0,before.length).every((x,i)=>x.id===before[i].id&&x.label===before[i].label) && after.at(-1).id===option.id && matches(ref,after.at(-1).label)) {
        report(`Verified native chip ${option.id}`); return after.at(-1);
      }
      await sleep(80);
    }
    throw Error('Stitch did not create the expected native chip for '+ref.raw+'. Synthetic click may not be supported.');
  }
  function dropdownOpen() {return [...document.querySelectorAll('[role="listbox"]')].some(visible);}
  async function waitForDropdownClosed(e) {
    const deadline=Date.now()+2000;
    while(dropdownOpen() && Date.now()<deadline){await sleep(80);guard(e);}
    if(dropdownOpen())throw Error('Mention dropdown did not close. Draft retained.');
  }
  function sendVerified(e) {
    guard(e);
    const composer=e.closest(COMPOSER);
    const buttons=[...(composer?.querySelectorAll('button[aria-label="Send"]')||[])].filter(visible);
    if(buttons.length!==1)throw Error('Expected exactly one visible Send button. Draft retained.');
    const button=buttons[0];
    if(button.disabled||button.getAttribute('aria-disabled')==='true')throw Error('Send button disabled. Draft retained.');
    if(dropdownOpen())throw Error('Mention dropdown is still open. Draft retained.');
    // Allow only this one explicit click through the guard; no retries or keyboard events.
    run.allowedSend=button;
    try{button.click();}finally{run.allowedSend=null;}
    if(run.blocked)throw Error(run.blocked);
    report('Send clicked once after final verification; check Stitch for acceptance.');
  }
  async function clearInput() {
    if(run?.active)throw Error('Another operation is running.');
    const found=editors();if(found.length!==1)throw Error('Expected exactly one visible Stitch prompt editor.');
    const e=found[0];run={active:true,cancelled:false,url:location.href,events:[]};
    try{guard(e);bridge(e,'clear');await sleep(400);guard(e);
      if(serialized(e)!==''||chips(e).length)throw Error('Clear verification failed.');
      report('Draft text and native references cleared; attachments unchanged.');return {ok:true,events:[...run.events]};
    }catch(err){report('STOP: '+err.message);return {ok:false,error:err.message,events:[...run.events]};}
    finally{run.active=false;}
  }
  async function prepare(prompt,autoSubmit=false,missingPolicy='strict') {
    if(run?.active) throw Error('Already preparing a prompt.');
    prompt=canonical(prompt);
    const tokens=parse(prompt);
    if(!prompt.trim()) throw Error('Prompt is empty.');
    const found=editors(); if(found.length!==1) throw Error('Expected one visible Stitch prompt editor. Found '+found.length);
    const e=found[0];
    if(normalize(e.textContent)||chips(e).length) throw Error('Stitch already contains a draft. Clear it manually before preparing a new prompt.');
    run={active:true,cancelled:false,url:location.href,events:[]};
    const refs=[], expectedChips=[], skipped=[]; let prefix='',previousNative=false;
    try {
      const preflight=bridge(e,'probe',prompt);
      report('Editor transaction API verified; submission guard active.');
      report('Newline strategy: '+preflight.strategy+'; schema: '+preflight.schema.join(', '));
      for(let i=0;i<tokens.length;i++) {
        const t=tokens[i];guard(e);
        if(t.kind==='text') {
          let text=t.text;
          // Tiptap commonly inserts a space after a mention; reuse or remove it.
          if(previousNative&&/[ \u00a0]$/.test(serialized(e,refs))) {
            if(text.startsWith(' ')) text=text.slice(1); else await trimAutoSpace(e);
          }
          await insert(e,text);prefix+=t.text;previousNative=false;
          if(canonical(serialized(e,refs))!==canonical(prefix)) throw Error('Plain text verification failed after segment '+(i+1));
        } else {
          if(i>0&&tokens[i-1].kind==='mention') throw Error('Separate adjacent mentions with a space.');
          const chip=await resolve(e,t,refs,prefix,missingPolicy!=='strict');
          if(chip){refs.push(t);expectedChips.push(chip);previousNative=true;}else{skipped.push(t.raw);previousNative=false;}prefix+=t.raw;
        }
      }
      if(previousNative && /[ \u00a0]$/.test(serialized(e,refs))) await trimAutoSpace(e);
      const actual=chips(e);
      if(actual.length!==expectedChips.length||actual.some((c,i)=>c.id!==expectedChips[i].id||c.label!==expectedChips[i].label)) throw Error('Final chip sequence differs from expected.');
      if(canonical(serialized(e,refs))!==canonical(prompt)) throw Error('Final prompt text differs from input (including line breaks).');
      await sleep(400);guard(e);
      if(canonical(serialized(e,refs))!==canonical(prompt))throw Error('Editor changed after final verification.');
      const settled=chips(e);
      if(settled.length!==expectedChips.length||settled.some((c,i)=>c.id!==expectedChips[i].id||c.label!==expectedChips[i].label))throw Error('Native chip sequence changed after final verification.');
      if(skipped.length)await waitForDropdownClosed(e);
      guard(e);
      if(canonical(serialized(e,refs))!==canonical(prompt)||JSON.stringify(chips(e))!==JSON.stringify(expectedChips))throw Error('Draft changed before completion.');
      report(`Prepared ${actual.length} native mention(s). Final verification passed.`);
      const submissionRequested=autoSubmit===true && (!skipped.length||missingPolicy==='send-literal');
      if(submissionRequested)sendVerified(e);
      else if(autoSubmit && skipped.length)report('Auto-submit held: skipped references require manual review.');
      else report('Auto-submit off. Review and send manually.');
      return {ok:true,chips:actual,skipped,submissionRequested,events:[...run.events]};
    } catch(err) {report('STOP: '+err.message);return {ok:false,error:err.message,events:[...run.events],chips:chips(e)};}
    finally {run.active=false;}
  }
  // Defense in depth: block DOM-level submit actions during preparation.
  // Direct application calls are not intercepted; avoid all Enter/paragraph commands.
  const COMPOSER='[data-testid="agent-ia-composer"]';
  function blockSubmit(event) {
    if(!run?.active)return;
    const target=event.target instanceof Element?event.target:null;
    const inComposer=!!target?.closest(COMPOSER);
    const isSend=!!target?.closest('button[aria-label="Send"]');
    const blocked=(['click','pointerdown','mousedown'].includes(event.type)&&inComposer&&isSend)
      ||(event.type==='keydown'&&inComposer&&event.key==='Enter')
      ||(event.type==='beforeinput'&&inComposer&&event.inputType==='insertParagraph')
      ||(event.type==='submit'&&(inComposer||target?.querySelector(EDITOR)));
    if(!blocked)return;
    if(event.type==='click'&&run.allowedSend&&target?.closest('button[aria-label="Send"]')===run.allowedSend){run.allowedSend=null;return;}
    event.preventDefault();event.stopImmediatePropagation();
    run.blocked='Blocked potential submission event: '+event.type+(event.inputType?' / '+event.inputType:'');
    report(run.blocked);
  }
  for(const type of ['click','pointerdown','mousedown','keydown','beforeinput','submit'])window.addEventListener(type,blockSubmit,true);
  // Any genuine user edit/click in the page cancels the run, to avoid competing for the editor.
  for(const event of ['pointerdown','keydown','beforeinput']) document.addEventListener(event,e=>{if(run?.active&&e.isTrusted&&event!=='beforeinput')run.cancelled=true;},true);
  chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
    if(sender.id!==chrome.runtime.id||!msg?.stitch) return;
    if(msg.stitch==='projectInfo'){
      const isGeneric=t=>!t||/^(?:Stitch(?:\s*[-–—|]\s*Projects)?|Projects|Untitled(?:\s+project)?)$/i.test(t.trim());
      const readText=el=>{
        if(!el)return '';
        if(/^(?:INPUT|TEXTAREA)$/.test(el.tagName)&&typeof el.value==='string')return el.value.trim();
        return (el.textContent||'').trim();
      };
      const selectors=[
        '[data-ui-piece="topbar"] button.text-label-lg.font-bold.truncate',
        '[data-ui-piece="topbar"] button.cursor-text.truncate',
        '[data-ui-piece="topbar"] input[aria-label*="project" i]',
        '[data-ui-piece="topbar"] [contenteditable="true"]',
        '[data-ui-piece="topbar"] button.truncate',
        '[data-ui-piece="topbar"] h1',
        '[aria-label*="Rename" i]',
        '[data-testid*="project-title" i]',
        'header button.cursor-text.truncate',
        'header h1'
      ];
      let foundName=null;
      for(const sel of selectors){
        const vals=[...document.querySelectorAll(sel)].filter(el=>el.offsetWidth||el.offsetHeight||el.getClientRects().length).map(readText).filter(t=>!isGeneric(t));
        const unique=[...new Set(vals)];
        if(unique.length===1){foundName=unique[0];break;}
      }
      if(!foundName){
        const docTitle=(document.title||'').replace(/\s*[-–—|]\s*(?:Google\s+)?Stitch$/i,'').trim();
        if(!isGeneric(docTitle))foundName=docTitle;
      }
      reply({name:foundName});return;
    }
    if(msg.stitch==='probe'){reply({count:editors().length,url:location.origin+location.pathname,active:!!run?.active});return;}
    if(msg.stitch==='observeSnapshot'){reply(globalThis.StitchObserver?globalThis.StitchObserver.snapshot(document):null);return;}
    if(msg.stitch==='status'){reply({active:!!run?.active,events:run?.events||[]});return;}
    if(msg.stitch==='cancel'){if(run)run.cancelled=true;reply({ok:true});return;}
    if(['clear','prepare'].includes(msg.stitch)&&msg.projectPath&&location.pathname.replace(/\/$/,'')!==msg.projectPath){reply({ok:false,error:'Target frame changed projects. No operation performed.'});return;}
    if(msg.stitch==='clear'){clearInput().then(reply,err=>reply({ok:false,error:err.message}));return true;}
    if(msg.stitch==='prepare'){prepare(msg.prompt,msg.autoSubmit===true,['strict','keep-literal','send-literal'].includes(msg.missingPolicy)?msg.missingPolicy:'strict').then(reply,err=>reply({ok:false,error:err.message}));return true;}
  });
})();

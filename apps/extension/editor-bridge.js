// Main-world adapter. No keyboard simulation, browser editing commands or network calls.
(() => {
  if (globalThis.__stitchOrchestratorBridgeLoaded) return;
  globalThis.__stitchOrchestratorBridgeLoaded = true;
  const REQ='stitch-orchestrator:editor-request:v012';
  const RES='stitch-orchestrator:editor-response:v012';
  const SELECTOR='[data-testid="agent-prompt-input"] .tiptap.ProseMirror[contenteditable="true"]';
  const modes=new WeakMap();
  function end(doc) {
    if(!doc.lastChild?.isTextblock) throw Error('Expected a final text block.');
    return doc.content.size-1;
  }
  function append(tr,text,mode) {
    let pos=end(tr.doc);
    const pieces=text.split('\n');
    for(let i=0;i<pieces.length;i++) {
      if(i) {
        if(mode==='paragraph') {
          tr.split(pos,1);
          pos=end(tr.doc);
        } else if(mode==='hardBreak') {
          const node=tr.doc.type.schema.nodes.hardBreak.create();
          tr.insert(pos,node);pos+=node.nodeSize;
        } else if(mode==='literal') {
          tr.insertText('\n',pos,pos);pos++;
        } else throw Error('No verified multiline strategy.');
      }
      if(pieces[i]) {tr.insertText(pieces[i],pos,pos);pos+=pieces[i].length;}
    }
    tr.doc.check();
    if(pos!==end(tr.doc))throw Error('Transaction did not end in the final text block.');
    return pos;
  }
  // Inspect a *non-dispatched* transaction. This checks the actual schema,
  // including whether empty paragraphs and consecutive breaks are legal.
  function probe(state,el,text) {
    const schema=Object.keys(state.schema.nodes);
    if(!text.includes('\n'))return {strategy:'single-line',schema};
    const candidates=['paragraph'];
    if(state.schema.nodes.hardBreak)candidates.push('hardBreak');
    const whitespace=getComputedStyle(el.lastElementChild||el).whiteSpace;
    if(['pre','pre-wrap','pre-line','break-spaces'].includes(whitespace))candidates.push('literal');
    const errors=[];
    for(const strategy of candidates) {
      try {
        const tr=state.tr;
        append(tr,'StitchProbeA\n\nStitchProbeB\n',strategy);
        const doc=tr.doc;
        const blocks=[];
        doc.forEach(block=>{
          if(!block.isTextblock)throw Error('Unexpected block type.');
          let value='';
          block.forEach(node=>{if(node.isText)value+=node.text;else if(node.type.name==='hardBreak')value+='\n';else throw Error('Unexpected inline node.');});
          blocks.push(value);
        });
        if(blocks.join('\n')!=='StitchProbeA\n\nStitchProbeB\n')throw Error('Line-break round-trip mismatch.');
        return {strategy,schema};
      } catch(e) {errors.push(strategy+': '+e.message);}
    }
    throw Error('No safe multiline strategy. Schema: '+schema.join(', ')+'; '+errors.join(' | ')+'; white-space='+whitespace);
  }
  function apply(el,action,text='') {
    if(!el?.matches(SELECTOR)||!el.isConnected)throw Error('Invalid editor target.');
    const editor=el.editor;
    if(!editor||editor.isDestroyed||editor.view?.dom!==el)throw Error('Tiptap editor API unavailable.');
    const view=editor.view,state=view.state;
    if(action==='clear') {
      const empty=state.schema.topNodeType.createAndFill();
      if(!empty||empty.textContent||!empty.lastChild?.isTextblock)throw Error('Cannot create an empty editor document.');
      const tr=state.tr.replaceWith(0,state.doc.content.size,empty.content);
      tr.doc.check();
      if(!tr.doc.eq(empty))throw Error('Clear transaction does not match empty document.');
      tr.setSelection(state.selection.constructor.near(tr.doc.resolve(1),1));
      view.dispatch(tr);
      if(!view.state.doc.eq(empty))throw Error('Editor rejected clear transaction.');
      modes.delete(el);return {};
    }
    const posEnd=end(state.doc);
    if(action==='probe') {
      const result=probe(state,el,text);modes.set(el,{editor,strategy:result.strategy});return result;
    }
    const mode=modes.get(el);
    if(!mode||mode.editor!==editor)throw Error('Editor changed since preflight.');
    const tr=state.tr;let pos=posEnd;
    if(action==='append') pos=append(tr,text,mode.strategy);
    else if(action==='keep-literal') {
      const {query,raw}=JSON.parse(text);
      if(typeof query!=='string'||typeof raw!=='string'||!query.startsWith('@')||!raw.startsWith('@')||/[\r\n]/.test(query+raw))throw Error('Invalid literal mention replacement.');
      const start=posEnd-query.length;
      if(start<1||state.doc.textBetween(start,posEnd,'\n','\uFFFC')!==query)throw Error('Expected mention query is not at the end of the document.');
      tr.insertText(raw,start,posEnd);tr.doc.check();
      // Move the selection outside the autocomplete trigger without simulating a key.
      // Subsequent append transactions explicitly insert at the document end.
      pos=1;
    } else if(action==='trim-space') {
      const last=state.doc.lastChild.lastChild;
      if(!last?.isText||!/[ \u00a0]$/.test(last.text))throw Error('Automatic mention space not present in editor state.');
      tr.delete(posEnd-1,posEnd);pos=posEnd-1;tr.doc.check();
    } else throw Error('Unsupported editor operation.');
    tr.setSelection(state.selection.constructor.near(tr.doc.resolve(pos),-1));
    view.dispatch(tr);view.focus();
    return {};
  }
  document.addEventListener(REQ,event=>{
    const el=event.target;let req;
    try{req=JSON.parse(event.detail);}catch{return;}
    if(typeof req?.nonce!=='string'||typeof req.text!=='string')return;
    let response;
    try{response={nonce:req.nonce,ok:true,...apply(el,req.action,req.text)};}
    catch(e){response={nonce:req.nonce,ok:false,error:String(e.message||e)};}
    el.dispatchEvent(new CustomEvent(RES,{detail:JSON.stringify(response)}));
  },true);
})();

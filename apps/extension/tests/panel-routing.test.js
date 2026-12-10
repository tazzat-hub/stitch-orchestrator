const {test}=require('node:test');const a=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');const core=require('../core.js'),model=require('../panel-model.js');
const src=fs.readFileSync(require.resolve('../panel.js'),'utf8');
async function fixture({storedKnown={}}={}){
 const tabs=[{id:11,windowId:1,url:'https://stitch.google.com/projects/111',title:'Stitch - Projects'},{id:22,windowId:2,url:'https://stitch.google.com/projects/222',title:'Stitch - Projects'}];
 const calls=[];let resolvePrepare;let hold=false;let fail=false;
 const storage={stitch_known_projects_v1:{...storedKnown}};
 class El{
   constructor(){this.value='';this.checked=false;this.dataset={};this.children=[];this.handlers={};this.classList={add(){},remove(){},toggle(){}};this.attrs={};}
   addEventListener(n,f){this.handlers[n]=f;}
   setAttribute(k,v){this.attrs[k]=v;}
   getAttribute(k){return this.attrs[k];}
   replaceChildren(){this.children=[];}
   append(...x){this.children.push(...x);}
   fire(n){return this.handlers[n]?.();}
 }
 const els=new Map();const get=id=>{if(!els.has(id))els.set(id,new El());return els.get(id);};const noop={addListener(){}};
 const chrome={
   storage:{local:{async get(k){if(Array.isArray(k))return Object.fromEntries(k.map(x=>[x,storage[x]]));return {[k]:storage[k]};},async set(obj){Object.assign(storage,obj);}}},
   tabs:{
     query:async()=>tabs,
     get:async id=>{const t=tabs.find(t=>t.id===id);if(!t)throw Error('closed');return t;},
     create:async opts=>{calls.push(['create',opts.url]);const next={id:33,windowId:1,url:opts.url,title:'Saved Project',active:true};tabs.push(next);return next;},
     update:async(id)=>calls.push(['activate',id]),
     sendMessage:async(id,msg,opts)=>{calls.push([msg.stitch,id,opts,msg]);if(msg.stitch==='projectInfo')return {name:id===11?'Project Alpha':'Project Beta'};if(msg.stitch==='probe')return {count:1,active:false};if(msg.stitch==='clear')return {ok:true,events:['Draft text and native references cleared; attachments unchanged.']};if(msg.stitch==='prepare'){if(hold)await new Promise(r=>resolvePrepare=r);return fail?{ok:false,error:'missing reference',events:['STOP: missing reference']}:{ok:true,chips:[],events:[],submissionRequested:msg.autoSubmit};}return {active:false,events:[]};},
     onCreated:noop,onRemoved:noop,onUpdated:noop,onAttached:noop
   },
   webNavigation:{getAllFrames:async({tabId})=>[{url:`https://app-companion-430619.appspot.com/projects/${tabId===11?'111':'222'}`,documentId:`doc-${tabId}`}]},
   windows:{update:async(id)=>{calls.push(['focus',id]);},getAll:async()=>[{id:1,focused:true}]}
 };
 vm.runInNewContext(src,{StitchCore:core,StitchPanelModel:model,URLSearchParams,location:{search:'?mode=popup&tabId=11&project=%2Fprojects%2F111'},document:{getElementById:get,createElement:()=>new El(),addEventListener(){}},chrome,confirm:()=>true,navigator:{},setTimeout,clearTimeout,setInterval,clearInterval});
 const settle=()=>new Promise(r=>setImmediate(r));await settle();await settle();
 return {tabs,calls,get,settle,storage,hold(){hold=true;},release(){resolvePrepare();},fail(v){fail=v;}};
}

test('origin defaults, project rows omit Chrome Tab ID, and other project can be selected for prepare and clear',async()=>{
  const f=await fixture();
  a.equal(f.get('project').value,'11:/projects/111');
  const opts=f.get('project').children.flatMap(o=>o.children);
  a.ok(opts.some(o=>o.textContent==='Project Beta · 222'));
  a.ok(opts.every(o=>!/Tab\s+\d+/.test(o.textContent)));
  f.get('project').value='22:/projects/222';
  f.get('project').fire('change');
  f.get('prompt').value='test';
  f.get('prompt').fire('input');
  await f.get('prepare').fire('click');
  await f.settle();
  await f.get('clearStitch').fire('click');
  const operations=f.calls.filter(c=>['prepare','clear'].includes(c[0]));
  a.deepEqual(operations.map(c=>[c[0],c[1],c[2].documentId,c[3].projectPath]),[['prepare',22,'doc-22','/projects/222'],['clear',22,'doc-22','/projects/222']]);
});

test('closed saved projects appear in Closed group and switch action button to Open',async()=>{
  const f=await fixture({storedKnown:{'333':{projectId:'333',path:'/projects/333',name:'Archived Design',updatedAt:100}}});
  const closedGroup=f.get('project').children.find(g=>g.label==='Closed (saved)');
  a.ok(closedGroup);
  a.ok(closedGroup.children.some(o=>o.textContent==='Archived Design · 333 · Closed'));
  f.get('project').value='closed:/projects/333';
  f.get('project').fire('change');
  a.equal(f.get('activateTabLabel').textContent,'Open');
  a.equal(f.get('prepare').disabled,true);
  await f.get('activateTab').fire('click');
  await f.settle();
  a.ok(f.calls.some(c=>c[0]==='create'&&c[1]==='https://stitch.google.com/projects/333'));
});

test('navigation after selection fails closed; no fallback operation on another project',async()=>{
  const f=await fixture();
  f.tabs[0].url='https://stitch.google.com/projects/999';
  f.get('prompt').value='test';
  await f.get('prepare').fire('click');
  a.equal(f.calls.some(c=>c[0]==='prepare'),false);
  a.match(f.get('state').textContent,/changed projects/);
});

test('selection stays locked during execution and does not redirect a running request',async()=>{
  const f=await fixture();
  f.hold();
  f.get('prompt').value='test';
  const running=f.get('prepare').fire('click');
  await f.settle();
  a.equal(f.get('project').disabled,true);
  f.get('project').value='22:/projects/222';
  f.get('project').fire('change');
  f.release();
  await running;
  await f.settle();
  a.equal(f.calls.filter(c=>c[0]==='prepare')[0][1],11);
  a.equal(f.get('project').value,'11:/projects/111');
});

test('activate tab selects only the selected project and focuses its containing window',async()=>{
  const f=await fixture();
  f.get('project').value='22:/projects/222';
  f.get('project').fire('change');
  await f.get('activateTab').fire('click');
  a.deepEqual(f.calls.filter(c=>['activate','focus'].includes(c[0])),[['activate',22],['focus',2]]);
  a.equal(f.calls.some(c=>['prepare','clear'].includes(c[0])),false);
});

test('activate refuses a navigated project',async()=>{
  const f=await fixture();
  f.tabs[0].url='https://stitch.google.com/projects/999';
  await f.get('activateTab').fire('click');
  a.equal(f.calls.some(c=>c[0]==='activate'),false);
});

test('clear and retry is bound to failed project and never sends',async()=>{
  const f=await fixture();
  f.fail(true);
  f.get('prompt').value='test';
  await f.get('prepare').fire('click');
  await f.settle();
  a.equal(f.get('recovery').hidden,false);
  f.get('autoSubmit').checked=true;
  f.fail(false);
  await f.get('retry').fire('click');
  const calls=f.calls.filter(c=>['clear','prepare'].includes(c[0]));
  a.deepEqual(calls.map(c=>[c[0],c[1]]),[['prepare',11],['clear',11],['prepare',11]]);
  a.equal(calls[2][3].autoSubmit,false);
});

test('retry does not clear a different project',async()=>{
  const f=await fixture();
  f.fail(true);
  f.get('prompt').value='test';
  await f.get('prepare').fire('click');
  await f.settle();
  f.get('project').value='22:/projects/222';
  f.get('project').fire('change');
  await f.get('retry').fire('click');
  a.equal(f.calls.some(c=>c[0]==='clear'),false);
});

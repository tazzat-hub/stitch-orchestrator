const {test}=require('node:test');const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');
const source=fs.readFileSync(require.resolve('../content.js'),'utf8');
const core=require('../core.js');
function fixture({initial='',disabled=false,corrupt=false,duplicate=false,unexpectedSend=false,ambiguous=false,stuckDropdown=false,corruptLiteral=false}={}){
 let listener, clicks=0, value=initial, pending, prevented=0, dropdown=false, clock=0; const handlers={};
 class Element {isConnected=true;getClientRects(){return [1]} getAttribute(){return null;} }
 const editor=new Element(),button=new Element(),composer=new Element();
 editor.nodeType=1;editor.matches=()=>false;editor.querySelectorAll=()=>[];editor.closest=()=>composer;
 Object.defineProperties(editor,{textContent:{get:()=>value},childNodes:{get:()=>[{nodeType:1,matches:()=>false,childNodes:[{nodeType:3,nodeValue:value}]}]}});
 editor.focus=()=>{};editor.lastElementChild=null;
 editor.addEventListener=(name,fn)=>{pending=fn};editor.removeEventListener=()=>{};
 editor.dispatchEvent=event=>{const req=JSON.parse(event.detail);if(req.action==='append'){value+=req.text+(corrupt?'!':'');if(unexpectedSend)button.click();}if(req.action==='keep-literal'){const {query,raw}=JSON.parse(req.text);assert.ok(value.endsWith(query));value=value.slice(0,-query.length)+raw+(corruptLiteral?'!':'');dropdown=stuckDropdown;}if(req.action==='clear')value='';pending({detail:JSON.stringify({nonce:req.nonce,ok:true,strategy:'paragraph',schema:['doc','paragraph','text']})});};
 button.disabled=disabled;button.closest=selector=>selector.includes('button')?button:composer;
 button.click=()=>{const e={type:'click',target:button,preventDefault(){this.prevented=true;prevented++},stopImmediatePropagation(){}};handlers.click(e);if(!e.prevented)clicks++;};
 composer.querySelectorAll=()=>duplicate?[button,new Element()]:[button];
 const listbox=new Element();const opts=['9999 A','9999 B'].map((label,i)=>{const o=new Element();o.id='a-opt-node_'+i;o.closest=()=>listbox;o.querySelector=()=>({textContent:label});return o;});
 const document={querySelectorAll:s=>s.includes('button[role=')?(dropdown&&ambiguous?opts:[]):s.includes('listbox')?(dropdown?[listbox]:[]):[editor],addEventListener(){},createRange:()=>({selectNodeContents(){},collapse(){}}),execCommand:(cmd,ui,text)=>{value+=text;dropdown=true;return true;}};
 vm.runInNewContext(source,{StitchCore:core,document,Date:{now:()=>clock+=100},getSelection:()=>({removeAllRanges(){},addRange(){}}),window:{addEventListener:(n,f)=>handlers[n]=f},location:{href:'https://example.test/projects/1'},Element,getComputedStyle:()=>({visibility:'visible'}),crypto:{randomUUID:()=>String(Math.random())},CustomEvent:class{constructor(type,opts){this.detail=opts.detail}},setTimeout:r=>r(),chrome:{runtime:{id:'test',onMessage:{addListener:f=>listener=f}}}});
 return {run:(stitch,extra={})=>new Promise(resolve=>listener({stitch,...extra},{id:'test'},resolve)),get clicks(){return clicks},get text(){return value},get prevented(){return prevented}};
}
test('default prepares without submitting',async()=>{const f=fixture();const r=await f.run('prepare',{prompt:'test'});assert.equal(r.ok,true);assert.equal(r.submissionRequested,false);assert.equal(f.clicks,0);});
test('explicit opt-in clicks Send exactly once',async()=>{const f=fixture();const r=await f.run('prepare',{prompt:'test',autoSubmit:true});assert.equal(r.ok,true);assert.equal(r.submissionRequested,true);assert.equal(f.clicks,1);});
test('validation failure blocks auto-submit',async()=>{const f=fixture({corrupt:true});const r=await f.run('prepare',{prompt:'test',autoSubmit:true});assert.equal(r.ok,false);assert.equal(f.clicks,0);});
test('disabled or ambiguous Send does not click',async()=>{for(const config of [{disabled:true},{duplicate:true}]){const f=fixture(config);assert.equal((await f.run('prepare',{prompt:'test',autoSubmit:true})).ok,false);assert.equal(f.clicks,0);}});
test('unexpected submission during preparation is blocked',async()=>{const f=fixture({unexpectedSend:true});const r=await f.run('prepare',{prompt:'test',autoSubmit:true});assert.equal(r.ok,false);assert.equal(f.prevented,1);assert.equal(f.clicks,0);});
test('clear verifies the editor and does not submit',async()=>{const f=fixture({initial:'old draft'});assert.equal((await f.run('clear')).ok,true);assert.equal(f.text,'');assert.equal(f.clicks,0);});
test('existing draft is not silently replaced or submitted',async()=>{const f=fixture({initial:'existing'});assert.equal((await f.run('prepare',{prompt:'test',autoSubmit:true})).ok,false);assert.equal(f.text,'existing');assert.equal(f.clicks,0);});

test('missing numeric reference stays literal and preparation continues',async()=>{const f=fixture();const prompt='Use @9999 as an example.\n\nRepeat @9999';const r=await f.run('prepare',{prompt,missingPolicy:'keep-literal',autoSubmit:true});assert.equal(r.ok,true,r.error);assert.deepEqual(Array.from(r.skipped),['@9999','@9999']);assert.equal(f.text,prompt);assert.equal(f.clicks,0);assert.equal(r.submissionRequested,false);});
test('missing full title is restored in full, not truncated to query',async()=>{const f=fixture();const prompt='Use @{Missing screen title}.';const r=await f.run('prepare',{prompt,missingPolicy:'keep-literal'});assert.equal(r.ok,true,r.error);assert.equal(f.text,prompt);});
test('explicit send-literal policy may send once after verification',async()=>{const f=fixture();const r=await f.run('prepare',{prompt:'Use @9999',missingPolicy:'send-literal',autoSubmit:true});assert.equal(r.ok,true,r.error);assert.equal(f.clicks,1);});
test('strict mode still stops on missing reference',async()=>{const f=fixture();const r=await f.run('prepare',{prompt:'Use @9999',missingPolicy:'strict',autoSubmit:true});assert.equal(r.ok,false);assert.equal(f.clicks,0);});
test('ambiguous reference still stops in permissive mode',async()=>{const f=fixture({ambiguous:true});const r=await f.run('prepare',{prompt:'Use @9999',missingPolicy:'send-literal',autoSubmit:true});assert.equal(r.ok,false);assert.match(r.error,/multiple exact matches/);assert.equal(f.clicks,0);});
test('stuck autocomplete blocks completion and send',async()=>{const f=fixture({stuckDropdown:true});const r=await f.run('prepare',{prompt:'Use @9999',missingPolicy:'send-literal',autoSubmit:true});assert.equal(r.ok,false);assert.match(r.error,/dropdown did not close/);assert.equal(f.clicks,0);});
test('literal replacement corruption blocks completion and send',async()=>{const f=fixture({corruptLiteral:true});const r=await f.run('prepare',{prompt:'Use @9999',missingPolicy:'send-literal',autoSubmit:true});assert.equal(r.ok,false);assert.match(r.error,/Literal mention verification failed/);assert.equal(f.clicks,0);});

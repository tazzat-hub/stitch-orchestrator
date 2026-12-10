const {test}=require('node:test');const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');
const source=fs.readFileSync(require.resolve('../background.js'),'utf8');

function fixture({initialMode=null,existingPopups=[],withSidePanel=true}={}){
  let click;
  const createdWindows=[];
  const updatedWindows=[];
  const openedSidePanels=[];
  const storage=initialMode?{stitch_ui_prefs_v1:{uiMode:initialMode}}:{};
  const chrome={
    action:{onClicked:{addListener(fn){click=fn;}}},
    runtime:{getURL:p=>'chrome-extension://example/'+p},
    storage:{
      local:{
        async get(k){return typeof k==='string'?{[k]:storage[k]}:{...storage};},
        async set(obj){Object.assign(storage,obj);}
      }
    },
    windows:{
      async getAll(){return existingPopups;},
      async create(opts){createdWindows.push(opts);return {id:900+createdWindows.length};},
      async update(id,opts){updatedWindows.push({id,opts});return {id};}
    }
  };
  if(withSidePanel){
    chrome.sidePanel={
      async open(opts){openedSidePanels.push(opts);}
    };
  }
  vm.runInNewContext(source,{URL,URLSearchParams,console,Promise,chrome});
  const settle=()=>new Promise(r=>setImmediate(r));
  return{click,createdWindows,updatedWindows,openedSidePanels,storage,settle};
}

test('default first-start action opens the Chrome side panel synchronously',async()=>{
  const f=fixture({withSidePanel:true});
  await f.settle();
  f.click({id:42,windowId:7,url:'https://stitch.google.com/projects/123?test=1'});
  await f.settle();
  assert.equal(f.openedSidePanels.length,1);
  assert.equal(f.openedSidePanels[0].windowId,7);
  assert.equal(f.createdWindows.length,0);
  assert.equal(f.storage.stitch_ui_origin_v1.project,'/projects/123');
});

test('popup mode launches a persistent popup bound to originating project and tab',async()=>{
  const f=fixture({initialMode:'popup',withSidePanel:true});
  await f.settle();
  f.click({id:42,windowId:7,url:'https://stitch.google.com/projects/123?test=1'});
  await f.settle();
  const w=f.createdWindows[0];
  assert.equal(w.type,'popup');
  const url=new URL(w.url);
  assert.equal(url.searchParams.get('mode'),'popup');
  assert.equal(url.searchParams.get('tabId'),'42');
  assert.equal(url.searchParams.get('project'),'/projects/123');
});

test('popup mode focuses an already-open extension popup window instead of opening a duplicate',async()=>{
  const f=fixture({
    initialMode:'popup',
    existingPopups:[{id:555,tabs:[{url:'chrome-extension://example/panel.html?mode=popup'}]}]
  });
  await f.settle();
  f.click({id:42,windowId:7,url:'https://stitch.google.com/projects/123'});
  await f.settle();
  assert.equal(f.createdWindows.length,0);
  assert.equal(f.updatedWindows.length,1);
  assert.equal(f.updatedWindows[0].id,555);
  assert.equal(f.updatedWindows[0].opts.focused,true);
});

test('popup mode on non-project page does not bind an unrelated tab',async()=>{
  const f=fixture({initialMode:'popup'});
  await f.settle();
  f.click({id:42,windowId:7,url:'https://example.com/'});
  await f.settle();
  assert.equal(new URL(f.createdWindows[0].url).searchParams.has('tabId'),false);
});

test('manifest enables side panel without expanding host permissions',()=>{
  const m=require('../manifest.json');
  assert.equal(m.side_panel?.default_path,'panel.html?mode=sidepanel');
  assert.ok(m.permissions.includes('sidePanel'));
  assert.deepEqual(m.host_permissions,['https://stitch.google.com/*','https://app-companion-430619.appspot.com/*']);
});

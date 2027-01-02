const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

test('shell install limits concurrent downloads and reuses only fingerprinted assets',async()=>{
  const listeners={}, stored=new Map(), reused=[];
  let active=0, peak=0, downloads=0;
  const previous={match:async url=>url.includes('rev=')?{url}:undefined};
  const current={
    put:async(url,value)=>{stored.set(url,value);reused.push(url);},
    add:async request=>{active++;peak=Math.max(peak,active);downloads++;await new Promise(r=>setTimeout(r,2));active--;stored.set(request.url,true);}
  };
  const context={
    self:{addEventListener:(name,fn)=>{listeners[name]=fn;}},
    caches:{keys:async()=>['technominds-old'],open:async name=>name==='technominds-old'?previous:current},
    Request:class {constructor(url){this.url=url;}},
  };
  const source=fs.readFileSync('service-worker.js','utf8')
    .replace('const ASSET_REVISIONS = {};','const ASSET_REVISIONS = {"/assets/app.js":"testhash"};');
  vm.runInNewContext(source,context);
  let installation;
  listeners.install({waitUntil:p=>{installation=p;}});
  await installation;
  assert.ok(peak<=6);
  assert.ok(downloads>0);
  assert.ok(reused.length>0);
  assert.ok([...stored.keys()].every(url=>typeof url==='string'));
  assert.ok(reused.every(url=>url.includes('rev=')));
});

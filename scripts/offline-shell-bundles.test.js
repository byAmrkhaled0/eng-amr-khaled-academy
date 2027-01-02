'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const {shellDependencies}=require('./asset-revisions');

test('cached portal pages include generated bundles and their CSS dependencies',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tm-offline-'));
  try{
    fs.mkdirSync(path.join(root,'assets'),{recursive:true});
    for(const [page,bundle] of [['student','student'],['parent','parent'],['teacher-login','admin']]){
      fs.writeFileSync(path.join(root,page+'.html'),'<link href="assets/'+bundle+'-core.bundle.css?v=1&rev=abc">');
      fs.writeFileSync(path.join(root,'assets',bundle+'-core.bundle.css'),'a{background:url(icon.svg)}');
    }
    fs.writeFileSync(path.join(root,'assets/icon.svg'),'<svg/>');
    const worker='const APP_SHELL = ["/student.html","/parent.html"];';
    const revisions=Object.fromEntries(['student-core.bundle.css','parent-core.bundle.css','admin-core.bundle.css','icon.svg'].map(n=>['/assets/'+n,'abc']));
    assert.deepEqual(shellDependencies(root,worker,revisions),['/assets/icon.svg','/assets/parent-core.bundle.css','/assets/student-core.bundle.css']);
    delete revisions['/assets/student-core.bundle.css'];
    assert.throws(()=>shellDependencies(root,worker,revisions),/Missing offline shell bundle/);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('installation fails if a required generated bundle cannot be cached',async()=>{
  const source=fs.readFileSync('service-worker.js','utf8').replace('const SHELL_ASSET_DEPENDENCIES = [];',
    'const SHELL_ASSET_DEPENDENCIES = ["/assets/student-core.bundle.css"];');
  const listeners={};
  vm.runInNewContext(source,{
    self:{addEventListener:(name,fn)=>listeners[name]=fn},
    caches:{keys:async()=>[],open:async()=>({add:async request=>{
      if(request.url.includes('student-core.bundle.css'))throw Error('synthetic network failure');
    }})},
    Request:class {constructor(url){this.url=url;}}
  });
  let installation;listeners.install({waitUntil:p=>installation=p});
  await assert.rejects(installation,/Required offline shell unavailable.*student-core/);
});

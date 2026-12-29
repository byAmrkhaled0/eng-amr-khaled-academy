'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createRouteRegistry,createRequestPool}=require('../assets/admin-roster-state');
const {createAdminDOM}=require('./testing/admin-dom');
const deferred=()=>{let resolve,reject;const promise=new Promise((r,j)=>{resolve=r;reject=j;});return {promise,resolve,reject};};

test('route registry resolves aliases, history URLs and rejects inherited or unknown names',()=>{
  const routes=createRouteRegistry([['overview'],['classroom'],['theoryLectures']],{operations:'classroom',classLinks:'theoryLectures'});
  assert.equal(routes.resolve('/teacher-login.html?section=operations'),'classroom');
  assert.equal(routes.resolve('/teacher-login.html#classLinks'),'theoryLectures');
  for(const raw of ['constructor','__proto__','missing',''])assert.equal(routes.resolve('/?section='+raw),'overview');
  assert.equal(routes.has('operations'),true);assert.equal(routes.has('constructor'),false);
});
test('overlapping reads share keys and independent batches can finish out of order',async()=>{
  const pool=createRequestPool(),a=deferred(),b=deferred(),calls=[];
  const load=keys=>{calls.push([...keys]);return keys.includes('materials')?a.promise:b.promise;};
  const first=pool.loadMany(['materials'],load),second=pool.loadMany(['materials','questions'],load);
  assert.deepEqual(calls,[['materials'],['questions']]);
  b.resolve({questions:[2]});a.resolve({materials:[1]});
  assert.deepEqual(await first,{materials:[1]});assert.deepEqual(await second,{materials:[1],questions:[2]});
});
test('failed requests retry and invalidation cannot remove a newer pending request',async()=>{
  const pool=createRequestPool(),old=deferred(),next=deferred(),ticket=pool.ticket();
  const stale=pool.loadMany(['x'],()=>old.promise);pool.invalidate();
  const fresh=pool.loadMany(['x'],()=>next.promise);
  old.resolve({x:1});await stale;assert.equal(pool.isCurrent(ticket),false);
  let extra=0;const joined=pool.loadMany(['x'],()=>{extra++;return {};});
  next.reject(new Error('offline'));await assert.rejects(fresh);await assert.rejects(joined);assert.equal(extra,0);
  assert.deepEqual(await pool.loadMany(['x'],()=>({x:3})),{x:3});
});
test('navigation loads a second workspace independently and ignores a late failure',async()=>{
  const dom=await createAdminDOM();
  try{
    const materials=deferred(),reviews=deferred(),calls=[];
    dom.window.MFCloud={ready:true,loadStaffContent:({collections})=>{calls.push([...collections]);return collections.includes('materials')?materials.promise:reviews.promise;}};
    dom.run("currentSection='theoryLectures';renderSection()");const first=dom.run('adminContentPromise');
    dom.run("currentSection='reviews';renderSection()");const second=dom.run('adminContentPromise');
    assert.deepEqual(calls,[['materials'],['reviews']]);
    // Leave the workspace before settling to isolate routing from its renderer.
    dom.run("currentSection='bookings';renderSection()");const before=dom.document.getElementById('adminContent').innerHTML;
    reviews.resolve({reviews:[]});await second;materials.reject(new Error('offline'));await first;
    assert.equal(dom.document.getElementById('adminContent').innerHTML,before);
    assert.equal(dom.run("adminContentLoadedCollections.has('reviews')"),true);
    assert.equal(dom.run("adminContentLoadedCollections.has('materials')"),false);
  }finally{dom.close();}
});
test('a previous session cannot populate content after reload invalidation',async()=>{
  const dom=await createAdminDOM();
  try{
    const request=deferred();dom.window.MFCloud={ready:true,loadStaffContent:()=>request.promise};
    dom.run("currentSection='theoryLectures';renderSection()");const pending=dom.run('adminContentPromise');
    dom.run("adminContentRequests.invalidate();adminContentWaiters.clear();currentSection='bookings'");
    request.resolve({materials:[{id:'stale'}]});await pending;
    assert.equal(dom.run("adminContentLoadedCollections.has('materials')"),false);
  }finally{dom.close();}
});

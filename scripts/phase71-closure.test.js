'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createAdminDOM}=require('./testing/admin-dom');
const deferred=()=>{let resolve,reject;const promise=new Promise((r,j)=>{resolve=r;reject=j;});return {promise,resolve,reject};};
const settle=async dom=>{await dom.tick(60);await dom.tick(0);};
function setup(dom,role='admin'){
  dom.run("currentStaff={role:"+JSON.stringify(role)+",allowed:true,uid:'synthetic'};adminRecordsReady=true");
  dom.window.__tmAdminSectionAssetsReady=()=>true;
  dom.window.renderTheoryLectures=()=>{dom.document.getElementById('adminContent').textContent='theory rendered';};
}
test('backup partial failure never blocks theory and retries only failed collections',async()=>{
  const dom=await createAdminDOM();
  try{
    setup(dom);
    const keys=['materials','questions','exams','reviews','assignments'];
    const requests=Object.fromEntries(keys.map(k=>[k,deferred()])),calls=[];
    dom.window.MFCloud={ready:true,loadStaffContent:({collections})=>{
      calls.push([...collections]);
      return Promise.all(collections.map(async key=>[key,await requests[key].promise])).then(Object.fromEntries);
    }};
    dom.window.goAdminSection('backup');await settle(dom);
    dom.window.goAdminSection('theoryLectures');await settle(dom);
    requests.materials.resolve([{id:'m'}]);await settle(dom);
    assert.equal(dom.document.getElementById('adminContent').textContent,'theory rendered');
    requests.reviews.reject(new Error('reviews unavailable'));
    for(const k of ['questions','exams','assignments'])requests[k].resolve([]);
    await settle(dom);
    assert.equal(dom.document.getElementById('adminContent').textContent,'theory rendered');
    assert.deepEqual(calls.flat().sort(),[...keys].sort());
    requests.reviews=deferred();dom.window.goAdminSection('reviews');await settle(dom);
    assert.deepEqual(calls.at(-1),['reviews']);requests.reviews.resolve([]);await settle(dom);
    assert.equal(calls.flat().filter(k=>k==='materials').length,1);
  }finally{dom.close();}
});
test('wrapped navigation canonicalizes aliases before checking the current role',async()=>{
  const dom=await createAdminDOM();
  try{
    setup(dom);dom.window.MFCloud={ready:false};
    dom.window.goAdminSection('operations');await settle(dom);assert.equal(dom.run('currentSection'),'classroom');
    dom.window.goAdminSection('classLinks');await settle(dom);assert.equal(dom.run('currentSection'),'theoryLectures');
    dom.run("currentStaff.role='assistant'");
    dom.window.goAdminSection('operations');dom.window.goAdminSection('classLinks');dom.window.goAdminSection('payments');await settle(dom);
    assert.equal(dom.run('currentSection'),'payments');
    dom.window.goAdminSection('classLinks');dom.window.goAdminSection('unknown');await settle(dom);
    assert.equal(dom.run('currentSection'),'payments');
  }finally{dom.close();}
});
test('slow unrelated collections do not delay a rapidly revisited section',async()=>{
  const dom=await createAdminDOM();
  try{
    setup(dom);const keys=['materials','questions','exams','reviews','assignments'];
    const requests=Object.fromEntries(keys.map(k=>[k,deferred()])),calls=[];
    dom.window.MFCloud={ready:true,loadStaffContent:({collections:[key]})=>{
      calls.push(key);return requests[key].promise.then(rows=>({[key]:rows}));
    }};
    dom.window.goAdminSection('backup');await settle(dom);
    for(const section of ['theoryLectures','reviews','theoryLectures']){dom.window.goAdminSection(section);await settle(dom);}
    requests.materials.resolve([{id:'m'}]);await settle(dom);
    assert.equal(dom.document.getElementById('adminContent').textContent,'theory rendered');
    assert.deepEqual([...calls].sort(),[...keys].sort());
    for(const key of keys.slice(1))requests[key].resolve([]);
    await settle(dom);assert.equal(dom.document.getElementById('adminContent').textContent,'theory rendered');
  }finally{dom.close();}
});
test('stopped session cannot write late results or evict a new session request',async()=>{
  const dom=await createAdminDOM();
  try{
    setup(dom);const old=deferred(),fresh=deferred();let calls=0;
    dom.window.MFCloud={ready:true,loadStaffContent:()=> (++calls===1?old:fresh).promise};
    dom.window.goAdminSection('theoryLectures');await settle(dom);
    dom.run("stopAdminLiveData();adminContentLoadedCollections.clear();currentStaff={role:'admin',allowed:true,uid:'new'}");
    dom.window.goAdminSection('materials');await settle(dom);
    old.resolve({materials:[{id:'old'}]});await settle(dom);
    assert.equal(dom.run("adminContentLoadedCollections.has('materials')"),false);
    fresh.resolve({materials:[{id:'new'}]});await settle(dom);
    assert.equal(dom.run("adminData.materials[0].id"),'new');assert.equal(calls,2);
  }finally{dom.close();}
});
test('actual logout invalidates an in-flight content request',async()=>{
  const dom=await createAdminDOM();
  try{
    setup(dom);const pending=deferred();let signedOut=0;
    dom.window.MFCloud={ready:true,loadStaffContent:()=>pending.promise,signOut:async()=>{signedOut++;}};
    dom.window.OfflineAttendance={counts:async()=>({total:0}),clearRoster:async()=>{}};
    dom.window.goAdminSection('theoryLectures');await settle(dom);
    await dom.window.adminLogout();
    pending.resolve({materials:[{id:'previous-session'}]});await settle(dom);
    assert.equal(signedOut,1);assert.equal(dom.run('currentStaff'),null);
    assert.equal(dom.run("adminContentLoadedCollections.has('materials')"),false);
  }finally{dom.close();}
});
test('collection results cannot overwrite each other with unrelated empty fields',async()=>{
  const {createRequestPool}=require('../assets/admin-roster-state');
  const pool=createRequestPool();
  const data=await pool.loadMany(['materials','reviews'],async([key])=>({
    materials:key==='materials'?[1]:[],reviews:key==='reviews'?[2]:[],settings:{}
  }));
  assert.deepEqual(data,{materials:[1],reviews:[2]});
});

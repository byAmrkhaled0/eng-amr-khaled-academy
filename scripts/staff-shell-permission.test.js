'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../assets/firebase-sync.js'),'utf8');
const methods=source.slice(source.indexOf('prepareStaffShell:verifiedProfile=>{'),source.indexOf('      loadStaffContent:options=>'));
function fixture(profilePromise,corePromise){
  const auth={currentUser:{uid:'staff'}},calls=[];
  const context={auth,getCurrentStaffProfile:()=>{calls.push('permission');return profilePromise;},
    loadStaffCoreCollections:()=>{calls.push('core');return corePromise;},
    loadStaffCollections:()=>{throw Error('unexpected reload');},loadPublicCollections:()=>({})};
  return {api:vm.runInNewContext('({'+methods+'})',context),auth,calls};
}
test('staff shell overlaps the permission recheck and data loading',async()=>{
  const f=fixture(Promise.resolve({uid:'staff',allowed:true}),Promise.resolve({students:[{id:'synthetic'}]}));
  const prepared=f.api.prepareStaffShell();
  assert.deepEqual(f.calls,['core','permission']);
  const data=await f.api.loadSiteData({fast:true,shell:true},prepared);
  assert.equal(data.students[0].id,'synthetic');
  assert.deepEqual(f.calls,['core','permission']);
});
test('denied permission and changed identity never release prepared data',async()=>{
  const denied=fixture(Promise.resolve({uid:'staff',allowed:false}),Promise.resolve({students:[]}));
  await assert.rejects(denied.api.loadSiteData({fast:true,shell:true},denied.api.prepareStaffShell()),/صلاحية/);
  let finish;const pending=new Promise(r=>finish=r);
  const changed=fixture(Promise.resolve({uid:'staff',allowed:true}),pending);
  const result=changed.api.loadSiteData({fast:true,shell:true},changed.api.prepareStaffShell());
  await new Promise(resolve=>setImmediate(resolve));changed.auth.currentUser={uid:'other'};finish({students:[{id:'private'}]});
  await assert.rejects(result,/انتهت جلسة/);
});

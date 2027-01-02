'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
function fixture(loadSiteData=async()=>({students:[]})){
 const reads=[],cloud={loadSiteData,loadStaffContent:async()=>({exams:[],assignments:[]})};
 const firebase={firestore:()=>({collection:name=>({limit:()=>({get:async()=>{reads.push(name);return {docs:[{id:name,data:()=>({title:name})}]};}})})})};
 const window={MFCloud:cloud},context={window,firebase,document:{addEventListener(){},querySelector(){return null;}},sessionStorage:{getItem(){return '1';}},console};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../assets/v638-admin-recovery.js'),'utf8'),context);
 return {cloud,reads};
}
test('shell does not read unrelated legacy content',async()=>{
 const f=fixture();await f.cloud.loadSiteData({fast:true,shell:true});assert.deepEqual(f.reads,[]);
});
test('section requests retain legacy rows only for requested collections',async()=>{
 const f=fixture(),result=await f.cloud.loadStaffContent({collections:['assignments']});
 assert.deepEqual(f.reads,['assignments']);assert.equal(result.assignments[0].id,'assignments');
});
test('full legacy load still recovers both collections',async()=>{
 const f=fixture(),result=await f.cloud.loadSiteData({fast:false});
 assert.deepEqual(f.reads,['exams','assignments']);assert.equal(result.exams[0].id,'exams');
});

test('recovery passes the verified staff shell capability to the original loader', async () => {
 const prepared = async () => ({students: []});
 const f = fixture(async (options, capability) => { assert.equal(capability, prepared); return capability(); });
 await f.cloud.loadSiteData({fast:true, shell:true}, prepared);
});

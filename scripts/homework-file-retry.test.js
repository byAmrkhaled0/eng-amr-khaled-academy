'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../assets/firebase-sync.js'),'utf8');
const start=source.indexOf('submitAssignmentFile:async('),end=source.indexOf('getAssignmentHomeworkFile:',start);
function fixture(){
 let n=0,fail='',pending=false;
 const grants=new Map(),uploads=[],finalizations=[],abandons=[];
 const error=code=>Object.assign(Error(code),{code:'functions/'+code});
 const calls={
  prepareHomeworkUpload:async p=>{const id=String(++n),g={uploadId:id,attemptNumber:1,path:'path/'+id,safeName:p.fileName};grants.set(id,{name:p.fileName});return g;},
  registerHomeworkSubmission:async p=>{
   finalizations.push(p);const g=grants.get(p.uploadId);
   if(fail==='before'){fail='';throw error('unavailable');}
   if(!g?.bytes)throw error('not-found');
   g.committed=true;
   if(fail==='after'){fail='';throw error('unavailable');}
   return {ok:true,submission:{fileName:g.name},duplicate:!!g.duplicate};
  },
  abandonAssignmentHomeworkUpload:async p=>{
   abandons.push(p);if(pending)throw error('aborted');
   const g=grants.get(p.uploadId);
   if(g?.committed)return {abandoned:false,result:{ok:true,duplicate:true,submission:{fileName:g.name}}};
   grants.delete(p.uploadId);return {abandoned:true};
  }
 };
 const context={calls,AbortController,Date,normalizeCode:String,cleanDocId:String,portalPayload:async(_,v)=>v,
  upload:async(file,storagePath)=>{if(fail==='cancel'){fail='';throw error('canceled');}uploads.push(file);grants.get(storagePath.split('/').pop()).bytes=file;}};
 const api=vm.runInNewContext('({'+source.slice(start,end)+'})',context);
 return {submit:(file,state)=>api.submitAssignmentFile(file,'123456','assignment',state),uploads,finalizations,abandons,grants,
  fail:v=>{fail=v;},pending:v=>{pending=v;}};
}
const original={name:'original.pdf',size:12,type:'application/pdf'},replacement={name:'replacement.pdf',size:12,type:'application/pdf'};
test('replacement abandons the old uncommitted grant before uploading new bytes',async()=>{
 const f=fixture(),state={};f.fail('before');
 await assert.rejects(f.submit(original,state),/unavailable/);
 state.fileSelectionChanged=true;
 const result=await f.submit(replacement,state);
 assert.equal(result.submission.fileName,'replacement.pdf');
 assert.deepEqual(f.uploads,[original,replacement]);
 assert.equal(f.abandons.length,1);assert.equal(f.finalizations.length,2);
 assert.equal(f.finalizations[1].fileName,'replacement.pdf');
});
test('lost acknowledgment with replacement preserves the accepted original',async()=>{
 const f=fixture(),state={};f.fail('after');
 await assert.rejects(f.submit(original,state),/unavailable/);state.fileSelectionChanged=true;
 const result=await f.submit(replacement,state);
 assert.equal(result.previousSubmission,true);assert.equal(result.submission.fileName,'original.pdf');
 assert.equal(f.uploads.length,1);assert.equal(f.finalizations.length,1);
});
test('uncertain in-flight finalization blocks replacement until reconciled',async()=>{
 const f=fixture(),state={};f.fail('before');await assert.rejects(f.submit(original,state));
 state.fileSelectionChanged=true;f.pending(true);
 await assert.rejects(f.submit(replacement,state),/aborted/);
 assert.equal(f.uploads.length,1);assert.equal(f.finalizations.length,1);
 f.pending(false);await f.submit(replacement,state);assert.equal(f.uploads.length,2);
});
test('cancelled upload and expired permits obtain a safe fresh grant',async()=>{
 const f=fixture(),state={};f.fail('cancel');await assert.rejects(f.submit(original,state),/canceled/);
 state.fileSelectionChanged=true;state.expiresAt=Date.now()-1;
 await f.submit(replacement,state);
 assert.deepEqual(f.uploads,[replacement]);assert.equal(f.abandons.length,1);
});
test('same-file retry reconciles the original grant without a second upload',async()=>{
 const f=fixture(),state={};f.fail('after');await assert.rejects(f.submit(original,state));
 const result=await f.submit({...original},state);
 assert.equal(result.submission.fileName,'original.pdf');assert.equal(f.uploads.length,1);assert.equal(f.abandons.length,0);
});
test('selection changed while a grant is being prepared never uploads the stale file',async()=>{
 const f=fixture(),state={selectionVersion:0};
 const pending=f.submit(original,state);
 state.selectionVersion++;state.fileSelectionChanged=true;
 await assert.rejects(pending,/selection changed/i);
 assert.equal(f.uploads.length,0);assert.equal(f.finalizations.length,0);
 await f.submit(replacement,state);assert.deepEqual(f.uploads,[replacement]);
});
test('expired same-file grant reconciles before creating a fresh grant',async()=>{
 const f=fixture(),state={};f.fail('before');
 await assert.rejects(f.submit(original,state));state.expiresAt=Date.now()-1;
 await f.submit(original,state);
 assert.equal(f.abandons.length,1);assert.equal(f.uploads.length,2);
});

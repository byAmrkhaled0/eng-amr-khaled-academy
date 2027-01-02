'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {initializeTestEnvironment,assertFails,assertSucceeds}=require('@firebase/rules-unit-testing');
const {ref,uploadBytes}=require('firebase/storage');
const s=require('./testing/security-emulator');
if(!/^127\.0\.0\.1:\d+$/.test(process.env.FUNCTIONS_EMULATOR_HOST||''))throw Error('Isolated Functions emulator required');
const base=('http://'+process.env.FUNCTIONS_EMULATOR_HOST+'/demo-technominds/europe-west1/');
let token,otherToken,parentToken,env,storage;
const p=(extra={},other=false)=>s.portal(other?otherToken:token,other?s.other:s.code,extra);
async function call(name,data){
 const response=await fetch(base+name,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({data}),signal:AbortSignal.timeout(60000)});
 const body=await response.json();
 if(!response.ok||body.error){const error=new Error(JSON.stringify(body.error));error.code=String(body.error?.status||'').toLowerCase().replaceAll('_','-');throw error;}
 return body.result;
}
const common={grade:s.grade,scheduleId:'sec-group',group:'اختبار',active:true,published:true,createdAt:s.joined,academicYear:'2026/2027'};
async function put(id,record){await s.db.doc('assignments/'+id).set({...common,id,title:id,...record});}
test.before(async()=>{
 ({token,otherToken,parent:parentToken}=await s.seed());
 const {emulatorPort}=require('./testing/emulator-ports');
 env=await initializeTestEnvironment({projectId:'demo-technominds',firestore:{host:'127.0.0.1',port:emulatorPort('FIRESTORE_EMULATOR_HOST'),rules:fs.readFileSync(path.join(__dirname,'../firestore.rules'),'utf8')},storage:{host:'127.0.0.1',port:emulatorPort('FIREBASE_STORAGE_EMULATOR_HOST'),rules:fs.readFileSync(path.join(__dirname,'../storage.rules'),'utf8')}});
 storage=env.unauthenticatedContext().storage('gs://'+s.admin.storage().bucket().name);
});
test.after(async()=>{await env?.cleanup();});
test('legacy text, code, MCQ, true/false and mixed snapshots preserve grades and retries',async()=>{
 for(const [id,record,answer,expected] of [
  ['contract-text',{type:'text',question:'Explain',totalScore:4},{answer:'written'},null],
  ['contract-code',{type:'code',question:'Write code',totalScore:4},{answer:'  x = 1\n'},null],
  ['contract-mcq',{type:'mcq',question:'Pick',choices:['A','B'],correctIndex:0,totalScore:4},{selectedOption:0},4],
  ['contract-tf',{type:'truefalse',question:'True?',choices:['True','False'],correctIndex:0,totalScore:4},{selectedOption:0},4],
  ['contract-multi',{type:'multi',questions:[{type:'mcq',question:'Pick',choices:['A','B'],correctIndex:0,mark:2},{type:'code',question:'Code',mark:3}]},{answers:{0:0,1:' x=1'}},null]
 ]){
  await put(id,record);
  const result=await call('submitAssignmentAnswer',p({assignmentId:id,...answer}));
  assert.equal(result.score,expected);
  const ref=s.db.doc('homework_submissions/'+result.submissionId),saved=(await ref.get()).data();
  assert.equal(saved.assignmentSnapshot.questions[0].correctIndex,record.type==='mcq'||record.type==='truefalse'?0:record.type==='multi'?0:null);
  await s.db.doc('assignments/'+id).update({title:'Changed later'});
  const retry=await call('submitAssignmentAnswer',p({assignmentId:id,...answer}));
  assert.equal(retry.submissionId,result.submissionId);assert.equal((await ref.get()).data().assignmentSnapshot.title,id);
  if(expected===null){await s.call('reviewHomeworkSubmission',{submissionId:result.submissionId,awarded:{0:2,...(record.type==='multi'?{1:3}:{})}},s.auth);assert.equal((await ref.get()).data().needsManualReview,false);}
 }
});
test('malformed objective keys and missing answers never receive implicit zero-index credit',async()=>{
 for(const [id,key] of [['missing',undefined],['null',null],['empty',''],['bad',9]]){
  await put('contract-'+id,{type:'mcq',question:'Pick',choices:['A','B'],...(key===undefined?{}:{correctIndex:key}),totalScore:1});
  await assert.rejects(call('submitAssignmentAnswer',p({assignmentId:'contract-'+id,selectedOption:0})),e=>e.code==='failed-precondition');
 }
 await put('contract-no-answer',{type:'mcq',choices:['A','B'],correctIndex:0,totalScore:1});
 await assert.rejects(call('submitAssignmentAnswer',p({assignmentId:'contract-no-answer'})),e=>e.code==='invalid-argument');
});
test('file opt-in, actual Storage rules, finalization, lost acknowledgment and manual grade',async()=>{
 const id='contract-file',pdf=Buffer.from('%PDF-1.4\nSynthetic answer\n%%EOF');
 await put('contract-download',{type:'file',fileUrl:'https://example.test/teacher.pdf',totalScore:5});
 await put(id,{type:'file',submissionMode:'file',totalScore:5});
 await assert.rejects(call('prepareHomeworkUpload',p({assignmentId:'contract-download',fileName:'x.pdf',contentType:'application/pdf',size:pdf.length})),e=>e.code==='permission-denied');
 await assert.rejects(call('submitAssignmentAnswer',p({assignmentId:id,answer:'bypass'})),e=>e.code==='failed-precondition');
 const permit=await call('prepareHomeworkUpload',p({assignmentId:id,fileName:'x.pdf',contentType:'application/pdf',size:pdf.length}));
 const upload=()=>uploadBytes(ref(storage,permit.path),pdf,{contentType:'application/pdf'});
 await assertSucceeds(upload());await assertFails(upload());
 const payload={assignmentId:id,attemptNumber:permit.attemptNumber,uploadId:permit.uploadId,path:permit.path,fileName:'x.pdf'};
 await assert.rejects(call('registerHomeworkSubmission',p(payload,true)),e=>e.code==='permission-denied');
 const result=await call('registerHomeworkSubmission',p(payload));assert(result.ok);
 const retry=await call('registerHomeworkSubmission',p(payload));assert(retry.duplicate);assert.equal(retry.id,result.id);
 const row=(await s.db.doc('homework_submissions/'+result.id).get()).data();
 assert.equal(row.needsManualReview,true);assert.equal(row.score,null);assert(!row.fileUrl);
 assert.deepEqual((await s.admin.storage().bucket().file(row.filePath).download())[0],pdf);
 const own=await call('getAssignmentHomeworkFile',p({submissionId:result.id}));
 assert.match(own.url,/^http/);
 const staff=await s.call('getAssignmentHomeworkFile',{submissionId:result.id},s.auth);
 assert.match(staff.url,/^http/);
 await assert.rejects(call('getAssignmentHomeworkFile',p({submissionId:result.id},true)),e=>e.code==='permission-denied');
 const grade=await s.call('reviewHomeworkSubmission',{submissionId:result.id,awarded:{0:4}},s.auth);assert.equal(grade.score,4);
 await require('./testing/emulator-settle').waitForEmulatorQuiet();
 const monthKey=new Intl.DateTimeFormat('sv-SE',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit'}).format(new Date());
 const report=await call('getParentMonthlyReport',s.portal(parentToken,s.code,{monthKey}));
 assert(report.homework.rows.some(row=>row.assignment.id===id&&row.submission?.score===4));
 await assert.rejects(call('prepareHomeworkUpload',p({assignmentId:id,fileName:'x.pdf',contentType:'application/pdf',size:pdf.length})),e=>e.code==='already-exists');
});
test('expired grants, fake PDFs, deadline and changed audience cannot finalize',async()=>{
 const pdf=Buffer.from('%PDF-1.4\nSynthetic\n%%EOF'),id='contract-file-invalid';
 await put(id,{type:'file',submissionMode:'file',totalScore:5});
 const prepare=()=>call('prepareHomeworkUpload',p({assignmentId:id,fileName:'x.pdf',contentType:'application/pdf',size:pdf.length}));
 const register=permit=>call('registerHomeworkSubmission',p({assignmentId:id,attemptNumber:permit.attemptNumber,uploadId:permit.uploadId,path:permit.path}));
 const expired=await prepare();await s.db.doc('_homework_upload_tokens/'+expired.uploadId).update({expiresAt:s.admin.firestore.Timestamp.fromMillis(Date.now()-1000)});
 await assert.rejects(register(expired),e=>e.code==='permission-denied');
 const fake=await prepare();await uploadBytes(ref(storage,fake.path),Buffer.alloc(pdf.length,65),{contentType:'application/pdf'});
 await assert.rejects(register(fake),e=>e.code==='invalid-argument');
 const valid=await prepare();await uploadBytes(ref(storage,valid.path),pdf,{contentType:'application/pdf'});
 await s.db.doc('assignments/'+id).update({scheduleId:'other-group'});
 await assert.rejects(register(valid),e=>e.code==='permission-denied');
 await s.db.doc('assignments/'+id).update({scheduleId:'sec-group',dueDate:'2000-01-01'});
 await assert.rejects(register(valid),e=>e.code==='deadline-exceeded');
});
test('replacement revokes the old grant and stores the grant-bound filename',async()=>{
 const id='contract-replacement',bytes=Buffer.from('%PDF-1.4\nSynthetic original\n%%EOF');
 await put(id,{type:'file',submissionMode:'file',totalScore:5});
 const prepare=name=>call('prepareHomeworkUpload',p({assignmentId:id,fileName:name,contentType:'application/pdf',size:bytes.length}));
 const identity=g=>({assignmentId:id,uploadId:g.uploadId,attemptNumber:g.attemptNumber,path:g.path});
 const abandon=(g,other=false)=>call('abandonAssignmentHomeworkUpload',p(identity(g),other));
 const original=await prepare('original.pdf');
 await uploadBytes(ref(storage,original.path),bytes,{contentType:'application/pdf'});
 await assert.rejects(abandon(original,true),e=>e.code==='permission-denied');
 const token=s.db.doc('_homework_upload_tokens/'+original.uploadId);
 await token.update({status:'finalizing'});
 await assert.rejects(abandon(original),e=>e.code==='aborted');
 await token.update({status:'prepared'});
 assert.equal((await abandon(original)).abandoned,true);
 assert.equal((await abandon(original)).abandoned,true);
 await assert.rejects(call('registerHomeworkSubmission',p(identity(original))),e=>e.code==='aborted');
 const replacement=await prepare('replacement.pdf');
 await uploadBytes(ref(storage,replacement.path),bytes,{contentType:'application/pdf'});
 const result=await call('registerHomeworkSubmission',p({...identity(replacement),fileName:'spoofed.pdf'}));
 const stored=(await s.db.doc('homework_submissions/'+result.id).get()).data();
 assert.equal(stored.fileName,'replacement.pdf');
 const reconciled=await abandon(replacement);
 assert.equal(reconciled.abandoned,false);assert.equal(reconciled.result.id,result.id);
 assert.equal(reconciled.fileName,'replacement.pdf');
 await assert.rejects(abandon(original),e=>e.code==='already-exists');
 assert.equal((await s.db.doc('homework_submissions/'+result.id).get()).data().fileName,'replacement.pdf');
});
test('expired grants can be revoked without permitting finalization',async()=>{
 const id='contract-replace-expired',bytes=Buffer.from('%PDF-1.4\nSynthetic\n%%EOF');
 await put(id,{type:'file',submissionMode:'file',totalScore:5});
 const g=await call('prepareHomeworkUpload',p({assignmentId:id,fileName:'expired.pdf',contentType:'application/pdf',size:bytes.length}));
 await s.db.doc('_homework_upload_tokens/'+g.uploadId).update({expiresAt:s.admin.firestore.Timestamp.fromMillis(Date.now()-1000)});
 const identity={assignmentId:id,uploadId:g.uploadId,attemptNumber:g.attemptNumber,path:g.path};
 await assert.rejects(call('registerHomeworkSubmission',p(identity)),e=>e.code==='permission-denied');
 assert.equal((await call('abandonAssignmentHomeworkUpload',p(identity))).abandoned,true);
});

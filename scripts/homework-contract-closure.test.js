'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {objectiveIndex,decideHomeworkAttempt}=require('../functions/lib/homework-domain');
test('objective indexes preserve zero and reject absent or malformed keys',()=>{
 const choices=['A','B'];
 for(const value of [0,'0',1,'1'])assert.equal(objectiveIndex(value,choices),Number(value));
 for(const value of [undefined,null,'',' ',false,true,NaN,1.5,-1,2,{},'0x0'])assert.equal(objectiveIndex(value,choices),null);
 assert.equal(objectiveIndex(0,[]),null);
});
test('file submissions share the existing attempt lock and grant policy',()=>{
 assert.equal(decideHomeworkAttempt().attemptNumber,1);
 assert.equal(decideHomeworkAttempt({lock:{submittedAttempts:1}}).allowed,false);
 assert.equal(decideHomeworkAttempt({lock:{submittedAttempts:1},grant:{status:'open',attemptNumber:2}}).attemptNumber,2);
});

test('file retry reconciles the existing grant even when File objects differ',async()=>{
 const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
 const source=fs.readFileSync(path.join(__dirname,'../assets/firebase-sync.js'),'utf8');
 const start=source.indexOf('submitAssignmentFile:async('),end=source.indexOf('getAssignmentHomeworkFile:',start);
 assert(start>=0&&end>start);
 let prepares=0,uploads=0,registrations=0;
 const calls={
  prepareHomeworkUpload:async()=>({uploadId:String(++prepares),attemptNumber:1,path:'local',safeName:'a.pdf'}),
  registerHomeworkSubmission:async()=>{if(++registrations===1)throw Object.assign(Error('lost ack'),{code:'functions/unavailable'});return {ok:true,duplicate:true};}
 };
 const context={calls,AbortController,Date,normalizeCode:String,cleanDocId:String,portalPayload:async(_,v)=>v,upload:async()=>{uploads++;}};
 const api=vm.runInNewContext('({'+source.slice(start,end)+'})',context),state={};
 await assert.rejects(api.submitAssignmentFile({name:'a.pdf',size:1,type:'application/pdf'},'123456','a',state),/lost ack/);
 const result=await api.submitAssignmentFile({name:'a.pdf',size:1,type:'application/pdf'},'123456','a',state);
 assert.equal(result.duplicate,true);assert.equal(prepares,1);assert.equal(uploads,1);assert.equal(registrations,2);
});
test('teacher explicitly selects file submission and can return to question editing',async()=>{
 const {createAdminDOM,tick}=require('./testing/admin-dom'),ui=await createAdminDOM();
 try{
  ui.window.goAdminSection('assignments');await tick(100);
  const form=ui.document.getElementById('assignmentFormV6061');
  assert(form);assert.equal(form.elements.submissionMode.value,'questions');
  form.elements.submissionMode.value='file';form.elements.submissionMode.dispatchEvent(new ui.window.Event('change',{bubbles:true}));
  assert.equal(form.querySelector('[data-homework-file-settings]').hidden,false);
  assert.equal(form.querySelector('#homeworkQuestionsBuilder').hidden,true);
  assert.equal(form.elements.fileMaxScore.disabled,false);
  form.elements.submissionMode.value='download';form.elements.submissionMode.dispatchEvent(new ui.window.Event('change',{bubbles:true}));
  assert.equal(form.elements.fileMaxScore.disabled,true);
  form.elements.submissionMode.value='questions';form.elements.submissionMode.dispatchEvent(new ui.window.Event('change',{bubbles:true}));
  assert.equal(form.querySelector('#homeworkQuestionsBuilder').hidden,false);
 }finally{ui.close();}
});

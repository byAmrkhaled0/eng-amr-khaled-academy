'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {JSDOM}=require('jsdom'),browse=require('../functions/lib/question-bank-browse');
const read=n=>fs.readFileSync(path.join(__dirname,'..',n),'utf8');
const wait=()=>new Promise(r=>setTimeout(r,400));
function fixture(service){
 const dom=new JSDOM('<main></main><div id="theoryBanksMount"></div>',{url:'https://example.test/teacher-login.html',runScripts:'outside-only'}),w=dom.window;
 w.GRADES=['أساسيات برمجة'];w.adminData={materials:[{id:'L1',title:'درس',grade:w.GRADES[0],lectureCategory:'theory'}],groups:[],settings:{}};
 w.aToast=()=>{};w.hydrateIcons=()=>{};w.content=html=>w.document.querySelector('main').innerHTML=html;w.confirm=()=>false;
 w.MFCloud={listCurriculumAdmin:async()=>({rows:[],scannedCount:0}),...service};
 w.eval(read('assets/curriculum-admin.js'));return {dom,w,d:w.document};
}
test('legacy filename and question type search and separate question type filter',()=>{
 for(const row of [{title:'قديم',fileName:'loops.pdf',questionType:'trace_code',filePath:'x.pdf'},{title:'جديد',content:'أسئلة',type:'program'}]){
  assert.equal(browse.matches(row,{query:row.fileName||row.type}),true);
  assert.equal(browse.matches(row,{questionType:row.questionType||row.type}),true);
  assert.equal(browse.matches(row,{questionType:'mcq'}),false);
 }
 assert.equal(browse.matches({title:'أساسيات',fileName:'loops.pdf'},{query:'اساسيات'}),true);
 assert.equal(browse.matches({filePath:'x.pdf',questionType:'mcq'},{type:'pdf',questionType:'mcq'}),true);
});
test('embedded context cannot query without a selected lecture or render stale results',async()=>{
 const calls=[];let resolve;
 const {dom,w,d}=fixture({listCurriculumAdmin:p=>{calls.push(p);return new Promise(r=>resolve=r);}});
 try{
  w.mountTheoryQuestionBanks();const select=d.querySelector('#questionBankLessonFilter'),search=d.querySelector('[data-bank-filter=query]');
  search.value='x';search.dispatchEvent(new w.Event('input'));await wait();assert.equal(calls.length,0);
  select.value='L1';select.dispatchEvent(new w.Event('change'));assert.equal(calls.length,1);assert.equal(calls[0].lectureId,'L1');
  select.value='';select.dispatchEvent(new w.Event('change'));search.value='y';search.dispatchEvent(new w.Event('input'));await wait();
  resolve({rows:[{id:'other',title:'Unrelated'}],scannedCount:1});await wait();
  assert.equal(calls.length,1);assert.doesNotMatch(d.querySelector('#questionBanksAdminList').textContent,/Unrelated/);
 }finally{dom.window.close();}
});
test('editing an archived bank cannot claim to publish or change its lifecycle',async()=>{
 let saves=0;const {dom,w,d}=fixture({listCurriculumAdmin:async()=>({rows:[{id:'old',title:'Archived',grade:'أساسيات برمجة',content:'text',archived:true,status:'hidden'}],scannedCount:1}),upsertCurriculumEntity:async()=>{saves++;}});
 try{
  w.renderQuestionBanksAdmin();await wait();const status=d.querySelector('[data-bank-filter=status]');status.value='archived';status.dispatchEvent(new w.Event('change'));await wait();
  d.querySelector('[data-edit-question-bank]').click();const form=d.querySelector('#questionBankEditorForm');assert.ok(form);
  form.elements.status.value='published';form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await wait();
  assert.equal(saves,0);assert.ok(form.isConnected);
 }finally{dom.window.close();}
});
test('standalone client search and question-type filter retain legacy metadata',async()=>{
 const rows=[{id:'one',title:'قديم',fileName:'loops.pdf',questionType:'trace_code'},
  {id:'two',title:'حديث',content:'نص',type:'program'}];
 const {dom,w,d}=fixture({listCurriculumAdmin:async()=>({rows,scannedCount:2})});
 try{
  w.renderQuestionBanksAdmin();await wait();
  const search=d.querySelector('[data-bank-filter=query]');search.value='loops.pdf';search.dispatchEvent(new w.Event('input'));
  assert.equal(d.querySelectorAll('.question-bank-admin-card').length,1);
  search.value='trace_code';search.dispatchEvent(new w.Event('input'));assert.match(d.querySelector('.question-bank-admin-card').textContent,/قديم/);
  search.value='';search.dispatchEvent(new w.Event('input'));
  const type=d.querySelector('[data-bank-filter=questionType]');type.value='program';type.dispatchEvent(new w.Event('change'));
  assert.equal(d.querySelectorAll('.question-bank-admin-card').length,1);assert.match(d.querySelector('.question-bank-admin-card').textContent,/حديث/);
 }finally{dom.window.close();}
});
test('configured indexes cover actual admin query combinations and cursor ordering',()=>{
 const indexes=JSON.parse(read('firestore.indexes.json')).indexes;
 const covers=(collection,fields,direction)=>indexes.some(i=>i.collectionGroup===collection&&i.queryScope==='COLLECTION'&&
  i.fields.map(f=>f.fieldPath).join(',')===[...fields,'order'].join(',')&&i.fields.at(-1).order===direction);
 const combinations=[[],['grade'],['term'],['grade','term']];
 for(const collection of ['curriculum','units','lectures','lecture_materials','assignments_v2','assignment_questions','question_banks','bank_questions','monthly_exams','exam_questions_v2','teacher_files']){
  for(const fields of combinations)for(const direction of ['ASCENDING','DESCENDING']){
   if(fields.length)assert.ok(covers(collection,fields,direction),[collection,fields,direction].join(' '));
  }
 }
 for(const fields of [['lectureId'],['lectureId','grade'],['lectureId','term'],['lectureId','grade','term']]){
  for(const direction of ['ASCENDING','DESCENDING'])assert.ok(covers('question_banks',fields,direction),[fields,direction].join(' '));
 }
 const source=read('functions/index.js');assert.match(source,/orderBy\('order', direction\)\.orderBy\(FieldPath\.documentId\(\), direction\)/);
 assert.match(source,/startAfter\(cursor\.order, cursor\.id\)/);
});

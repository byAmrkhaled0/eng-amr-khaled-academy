'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createAdminDOM,tick}=require('./testing/admin-dom');
test('teacher preview updates public choices without displaying answer keys',async()=>{
 const {JSDOM}=require('jsdom'),fs=require('node:fs'),path=require('node:path');
 const dom=new JSDOM('<article data-homework-question><textarea data-homework-text>Question</textarea><select data-homework-type><option value="mcq">MCQ</option></select><input data-homework-option value="Alpha"><input data-homework-option value="Beta"><select data-homework-correct><option>SECRET_KEY</option></select></article>',{runScripts:'outside-only'});
 try{
  const w=dom.window;w.homeworkPromptHtml=()=>'<p>Question</p>';
  w.eval(fs.readFileSync(path.join(__dirname,'../assets/admin-assessment-preview.js'),'utf8'));
  const input=w.document.querySelector('textarea');input.dispatchEvent(new w.FocusEvent('focusin',{bubbles:true}));
  const details=w.document.querySelector('details');details.open=true;details.dispatchEvent(new w.Event('toggle'));
  assert.match(details.textContent,/Alpha/);assert.doesNotMatch(details.textContent,/SECRET_KEY/);
  const option=w.document.querySelector('[data-homework-option]');option.value='Updated';option.dispatchEvent(new w.Event('input',{bubbles:true}));
  assert.match(details.textContent,/Updated/);await tick(20);
 }finally{dom.window.close();}
});
test('exam filters retain the open editor and cancel discarding changes',async()=>{
 const ui=await createAdminDOM();
 try{
  ui.window.MFCloud.getExamDashboard=async()=>({exams:[]});
  ui.run("adminData.exams=[{id:'exam-a',title:'Alpha',grade:'G',duration:20},{id:'exam-b',title:'Beta',assessmentMode:'paper'}];");
  ui.window.renderExams();await tick(50);
  const search=ui.document.querySelector('.admin-assessment-picker input[type=search]');assert(search);
  search.value='Alpha';search.dispatchEvent(new ui.window.Event('input',{bubbles:true}));
  assert.equal([...ui.document.querySelectorAll('.admin-exam-card')].filter(el=>!el.hidden).length,1);
  ui.window.toggleExamCreator(true);
  const form=ui.document.getElementById('examFormV6061');form.dataset.editorDirty='true';
  let confirmations=0;ui.window.confirm=()=>{confirmations++;return false;};
  ui.window.toggleExamCreator(false);
  assert.equal(ui.document.getElementById('examCreatorPanel').hidden,false);
  ui.window.openAdminExamDetails('exam-a');
  assert.equal(ui.document.getElementById('examFormV6061'),form);
  assert.equal(confirmations,2);
 }finally{ui.close();}
});
test('question bank search filters loaded rows without another database query',async()=>{
 const ui=await createAdminDOM();
 try{
  let reads=0;ui.window.MFCloud.listCurriculumAdmin=async()=>{reads++;return {rows:[{id:'a',title:'Alpha',grade:'G',unitId:'u1'},{id:'b',title:'Beta',grade:'H',unitId:'u2'}],hasMore:true,nextCursor:'next'};};
  ui.window.goAdminSection('questionBanks');await tick(60);
  const search=ui.document.querySelector('.question-bank-toolbar input[type=search]');assert(search);
  const before=reads;search.value='Beta';search.dispatchEvent(new ui.window.Event('input',{bubbles:true}));
  assert.equal(reads,before);assert.equal(ui.document.querySelectorAll('.question-bank-admin-card').length,1);
  assert.match(ui.document.querySelector('.question-bank-admin-card').textContent,/Beta/);
  assert.equal(ui.document.getElementById('questionBanksLoadMore').hidden,false);
  search.value='';search.dispatchEvent(new ui.window.Event('input',{bubbles:true}));
  const unit=ui.document.querySelector('[data-bank-category=unit]');unit.value='u1';unit.dispatchEvent(new ui.window.Event('change',{bubbles:true}));
  assert.match(ui.document.querySelector('.question-bank-admin-card').textContent,/Alpha/);assert.equal(reads,before);
 }finally{ui.close();}
});
test('bank text opens the existing import preview without publishing',async()=>{
 const ui=await createAdminDOM();
 try{
  let writes=0;ui.window.MFCloud.listCurriculumAdmin=async()=>({rows:[{id:'a',title:'Bank',content:'1. Question\nA) One\nB) Two\nC) Three\nD) Four\nالإجابة: B\nالدرجة: 2'}],hasMore:false});
  ui.window.MFCloud.saveContent=async()=>{writes++;};
  ui.window.goAdminSection('questionBanks');await tick(70);
  const button=[...ui.document.querySelectorAll('.question-bank-admin-card button')].find(e=>e.textContent.includes('استيراد إلى واجب'));assert(button);button.click();
  await tick(100);
  const panel=ui.document.querySelector('[data-bulk-import="homework"]');assert(panel);assert(panel.open);
  assert.equal(panel.querySelectorAll('.bulk-question-preview').length,1);
  assert.equal(panel.querySelector('[data-bulk-apply]').disabled,false);assert.equal(writes,0);
 }finally{ui.close();}
});

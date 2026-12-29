'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createAdminDOM,tick}=require('./testing/admin-dom');
test('filtered exam cards win the desktop and mobile CSS cascade',()=>{
 const {JSDOM}=require('jsdom'),{cascade}=require('./testing/css-cascade');
 const dom=new JSDOM('<div class="admin-workspace-e"><div id="adminRoot" class="phase53-admin"><div class="admin-exam-grid"><article class="admin-exam-card" hidden></article><article class="admin-exam-card"></article></div></div></div>');
 try{
  const [card,visible]=dom.window.document.querySelectorAll('article');
  for(const width of [390,1024,1440]){
   const style=cascade({width});assert.equal(style(card).display,'none','width '+width);
   assert.notEqual(style(visible).display,'none');
  }
 }finally{dom.window.close();}
});
async function openEditor(kind){
 const ui=await createAdminDOM();
 ui.window.MFCloud.getHomeworkAdminWorkspace=async()=>({assignments:[],submissions:[]});
 ui.window.MFCloud.getExamDashboard=async()=>({exams:[]});
 ui.run("adminData.assignments=[{id:'hw-qa',title:'Homework',type:'multi',questions:[{type:'mcq',question:'Q',mark:1,choices:['a','b','c','d'],correctIndex:0}]}];adminData.exams=[{id:'ex-qa',title:'Exam',duration:20,text:'Q\\nType: mcq\\nA) a\\nB) b\\nC) c\\nD) d\\nAnswer: A'}];");
 ui.window.goAdminSection(kind==='homework'?'assignments':'exams');await tick(80);
 if(kind==='homework')ui.window.editHomeworkAssignment('hw-qa');else ui.window.editLiveExam('ex-qa');
 await tick(20);return ui;
}
function changeTitle(ui,kind){
 const form=ui.document.getElementById(kind==='homework'?'assignmentFormV6061':'examFormV6061');
 const title=form.elements.title;title.value='Unsaved title';title.dispatchEvent(new ui.window.Event('input',{bubbles:true}));return {form,title};
}
test('cancel browser back preserves editor values and URL',async()=>{
 const ui=await openEditor('homework');try{
  const {form,title}=changeTitle(ui,'homework'),url=ui.window.location.href;let prompts=0;
  ui.window.confirm=()=>{prompts++;return false;};
  ui.window.history.back();await tick(150);
  assert.equal(prompts,1);assert.equal(ui.window.location.href,url);assert.equal(ui.document.getElementById(form.id),form);assert.equal(title.value,'Unsaved title');
 }finally{ui.close();}
});
test('same-section and direct navigation cannot replace a dirty exam',async()=>{
 const ui=await openEditor('exam');try{
  const {form,title}=changeTitle(ui,'exam'),url=ui.window.location.href;let prompts=0;
  ui.window.confirm=()=>{prompts++;return false;};
  ui.window.goAdminSection('exams');await tick(60);
  assert.equal(ui.document.getElementById(form.id),form);assert.equal(title.value,'Unsaved title');assert.equal(ui.window.location.href,url);assert.equal(prompts,1);
  ui.window.goAdminSection('overview');await tick(60);assert.equal(ui.document.getElementById(form.id),form);assert.equal(prompts,2);
 }finally{ui.close();}
});
test('structural homework changes are dirty immediately and direct navigation is guarded',async()=>{
 const ui=await openEditor('homework');try{
  const form=ui.document.getElementById('assignmentFormV6061');ui.window.addHomeworkQuestion();
  assert.equal(form.dataset.editorDirty,'true');let prompts=0;ui.window.confirm=()=>{prompts++;return false;};
  ui.window.goAdminSection('overview');await tick(60);assert.equal(ui.document.getElementById(form.id),form);assert.equal(prompts,1);
 }finally{ui.close();}
});
test('marks, question order, targets and programmatic edits survive cancellation',async()=>{
 const ui=await openEditor('homework');try{
  const form=ui.document.getElementById('assignmentFormV6061');
  ui.window.addHomeworkQuestion();
  const list=form.querySelector('#homeworkQuestionsBuilder');
  list.prepend(list.lastElementChild);
  form.querySelector('[data-homework-mark]').value='4';
  const target=form.querySelector('[data-homework-target-student] input');
  if(target)target.checked=true;
  let prompts=0;ui.window.confirm=()=>{prompts++;return false;};
  const original=[...list.children];
  ui.window.editHomeworkAssignment('hw-qa');
  assert.equal(prompts,1);assert.deepEqual([...list.children],original);
  assert.equal(form.querySelector('[data-homework-mark]').value,'4');
  if(target)assert.equal(target.checked,true);
 }finally{ui.close();}
});
test('accepted history navigation and forward do not prompt twice',async()=>{
 const ui=await openEditor('exam');try{
  changeTitle(ui,'exam');let prompts=0;ui.window.confirm=()=>{prompts++;return true;};
  ui.window.history.back();await tick(180);
  assert.equal(prompts,1);assert.notEqual(ui.run('currentSection'),'exams');
  ui.window.history.forward();await tick(180);
  assert.equal(prompts,1);assert.equal(ui.run('currentSection'),'exams');
 }finally{ui.close();}
});
test('background rerenders preserve an open editor even before input events',async()=>{
 const ui=await openEditor('exam');try{
  const form=ui.document.getElementById('examFormV6061');form.elements.title.value='Programmatic title';
  ui.run('renderSection()');await tick(70);
  assert.equal(ui.document.getElementById(form.id),form);
  ui.window.confirm=()=>false;ui.window.goAdminSection('exams');
  assert.equal(form.elements.title.value,'Programmatic title');
 }finally{ui.close();}
});

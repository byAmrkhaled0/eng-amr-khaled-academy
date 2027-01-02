'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createAdminDOM,tick}=require('./testing/admin-dom');
async function editor(kind){
 const ui=await createAdminDOM();
 ui.window.MFCloud.getHomeworkAdminWorkspace=async()=>({assignments:[],submissions:[]});
 ui.window.MFCloud.getExamDashboard=async()=>({exams:[]});
 ui.run("adminData.assignments=[{id:'hw-qa',title:'Homework',type:'multi',questions:[{type:'mcq',question:'Q',mark:1,choices:['a','b','c','d'],correctIndex:0}]}];adminData.exams=[{id:'ex-qa',title:'Exam',duration:20,text:'Q'}];");
 ui.window.goAdminSection(kind==='homework'?'assignments':'exams');await tick(80);
 if(kind==='homework')ui.window.editHomeworkAssignment('hw-qa');else ui.window.editLiveExam('ex-qa');
 await tick(20);return ui;
}
function change(ui,el,value){el.value=value;el.dispatchEvent(new ui.window.Event('input',{bubbles:true}));el.dispatchEvent(new ui.window.Event('change',{bubbles:true}));}
for(const id of ['adminWorkspaceYear','adminWorkspaceTerm','adminWorkspaceMonth'])test('context cancellation preserves '+id,async()=>{
 const ui=await editor('homework');try{
  const form=ui.document.getElementById('assignmentFormV6061'),select=ui.document.getElementById(id),old=select.value,url=ui.window.location.href;
  const storage=JSON.stringify({...ui.window.sessionStorage});change(ui,form.elements.title,'Unsaved title');
  let prompts=0;ui.window.confirm=()=>{prompts++;return false;};
  select.selectedIndex=(select.selectedIndex+1)%select.options.length;select.dispatchEvent(new ui.window.Event('change',{bubbles:true}));await tick(30);
  assert.equal(prompts,1);assert.equal(select.value,old);assert.equal(JSON.stringify({...ui.window.sessionStorage}),storage);
  assert.equal(ui.document.getElementById(form.id),form);assert.equal(form.elements.title.value,'Unsaved title');assert.equal(ui.window.location.href,url);
 }finally{ui.close();}
});
test('repeated exam opening retains guard ownership',async()=>{
 const ui=await editor('exam');try{
  const form=ui.document.getElementById('examFormV6061');ui.window.toggleExamCreator(true);
  change(ui,form.elements.title,'Unsaved exam');let prompts=0;ui.window.confirm=()=>{prompts++;return false;};
  ui.window.goAdminSection('overview');await tick(30);
  assert.equal(prompts,1);assert.equal(ui.document.getElementById(form.id),form);assert.equal(form.elements.title.value,'Unsaved exam');
 }finally{ui.close();}
});
async function paper(){
 const ui=await createAdminDOM();ui.window.MFCloud.getExamDashboard=async()=>({exams:[]});
 ui.window.goAdminSection('exams');await tick(80);
 ui.run("adminData.students=[{studentCode:'QA001',name:'QA Student',active:true}];adminData.exams=[{id:'paper-qa',title:'Paper',assessmentMode:'paper',totalScore:20,grade:'كل المسارات',group:'كل المجموعات'}];");
 ui.window.openPaperExamGrades('paper-qa');await tick(30);return ui;
}
test('paper metadata and grade controls survive cancelled navigation',async()=>{
 const ui=await paper();try{
  const form=ui.document.getElementById('paperExamForm'),score=ui.document.querySelector('[data-paper-score]'),note=ui.document.querySelector('[data-paper-note]'),absent=ui.document.querySelector('[data-paper-absent]');
  assert.ok(score);change(ui,form.elements.title,'Edited paper');change(ui,score,'17');change(ui,note,'Review');absent.checked=true;absent.dispatchEvent(new ui.window.Event('change',{bubbles:true}));
  let prompts=0;ui.window.confirm=()=>{prompts++;return false;};ui.window.goAdminSection('overview');await tick(30);
  assert.equal(prompts,1);assert.equal(ui.document.getElementById(form.id),form);assert.equal(form.elements.title.value,'Edited paper');assert.equal(note.value,'Review');assert.equal(absent.checked,true);
 }finally{ui.close();}
});
test('paper pending, failed and successful grade saves preserve lifecycle',async()=>{
 const ui=await paper();try{
  const score=ui.document.querySelector('[data-paper-score]'),button=ui.document.getElementById('savePaperExamGrades');assert.ok(score);
  change(ui,score,'16');let reject;ui.window.MFCloud.savePaperExamGradesAdmin=()=>new Promise((_,r)=>{reject=r;});
  let prompts=0;ui.window.confirm=()=>{prompts++;return false;};button.click();await tick(10);
  ui.window.goAdminSection('overview');assert.ok(ui.document.getElementById('paperExamForm'));assert.equal(prompts,0);
  reject(Error('offline'));await tick(30);assert.equal(score.value,'16');
  ui.window.goAdminSection('overview');assert.equal(prompts,1);assert.ok(ui.document.getElementById('paperExamForm'));
  ui.window.MFCloud.savePaperExamGradesAdmin=async()=>({saved:1});button.click();await tick(30);
  ui.window.goAdminSection('overview');await tick(30);assert.equal(prompts,1);assert.equal(ui.run('currentSection'),'overview');
 }finally{ui.close();}
});
test('paper metadata save preserves pending grades and failure retains edits',async()=>{
 const ui=await paper();try{
  const form=ui.document.getElementById('paperExamForm'),score=ui.document.querySelector('[data-paper-score]'),note=ui.document.querySelector('[data-paper-note]');
  change(ui,score,'14');change(ui,note,'Unsaved note');change(ui,form.elements.title,'New title');
  ui.window.MFCloud.savePaperExamGradesAdmin=async()=>{throw Error('offline');};
  form.dispatchEvent(new ui.window.Event('submit',{bubbles:true,cancelable:true}));await tick(20);
  assert.equal(score.value,'14');assert.equal(form.elements.title.value,'New title');
  ui.window.MFCloud.savePaperExamGradesAdmin=async()=>({examId:'paper-qa'});
  form.dispatchEvent(new ui.window.Event('submit',{bubbles:true,cancelable:true}));await tick(20);
  assert.equal(ui.document.querySelector('[data-paper-score]'),score);assert.equal(note.value,'Unsaved note');
  let prompts=0;ui.window.confirm=()=>{prompts++;return false;};ui.window.goAdminSection('overview');
  assert.equal(prompts,1);assert.equal(ui.document.getElementById(form.id),form);
 }finally{ui.close();}
});
test('paper audience changes cannot silently discard grade entries',async()=>{
 const ui=await paper();try{
  const form=ui.document.getElementById('paperExamForm'),score=ui.document.querySelector('[data-paper-score]');
  change(ui,score,'12');change(ui,form.elements.totalScore,'25');
  let calls=0,prompts=0;ui.window.MFCloud.savePaperExamGradesAdmin=async()=>{calls++;return {examId:'paper-qa'};};
  ui.window.confirm=()=>{prompts++;return false;};form.dispatchEvent(new ui.window.Event('submit',{bubbles:true,cancelable:true}));await tick(20);
  assert.equal(prompts,1);assert.equal(calls,0);assert.equal(score.value,'12');assert.equal(form.elements.totalScore.value,'25');
 }finally{ui.close();}
});
test('paper creation establishes a clean baseline after successful save',async()=>{
 const ui=await createAdminDOM();try{
  ui.window.MFCloud.getExamDashboard=async()=>({exams:[]});ui.window.goAdminSection('exams');await tick(80);
  ui.run("adminData.students=[{studentCode:'QA001',name:'QA Student',active:true}];");
  ui.window.openPaperExamGrades();await tick(20);
  const form=ui.document.getElementById('paperExamForm');change(ui,form.elements.title,'New paper');
  ui.window.MFCloud.savePaperExamGradesAdmin=async()=>({examId:'new-paper'});
  form.dispatchEvent(new ui.window.Event('submit',{bubbles:true,cancelable:true}));await tick(20);
  assert.ok(ui.document.querySelector('[data-paper-score]'));
  let prompts=0;ui.window.confirm=()=>{prompts++;return false;};ui.window.goAdminSection('overview');await tick(30);
  assert.equal(prompts,0);assert.equal(ui.run('currentSection'),'overview');
 }finally{ui.close();}
});
test('background full admin rebuild preserves active editor',async()=>{
 const ui=await editor('homework');try{
  const form=ui.document.getElementById('assignmentFormV6061');change(ui,form.elements.title,'Keep me');
  ui.run('renderAdmin()');await tick(20);
  assert.equal(ui.document.getElementById(form.id),form);assert.equal(form.elements.title.value,'Keep me');
 }finally{ui.close();}
});

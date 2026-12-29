'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {JSDOM}=require('jsdom');
const source=fs.readFileSync(path.join(__dirname,'../assets/lesson-summary-ui.js'),'utf8');
function fixture(){
 const dom=new JSDOM('<button id="manage" data-summary-manage data-summary-collection="lectures" data-summary-id="lesson-1">Manage</button><button id="student" data-summary-collection="lectures" data-summary-id="lesson-1" data-student-code="123456">Summary</button>',{url:'http://localhost',runScripts:'outside-only'});
 const w=dom.window,d=w.document,calls=[];let path='',fail=false,resolve;
 w.confirm=()=>true;
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};
 w.URL.createObjectURL=()=> 'blob:preview';w.URL.revokeObjectURL=()=>{};
 w.MFCloud={
  getLessonSummaryImage:async()=>({summaryImagePath:path,url:path?'https://example.test/image':''}),
  getStudentLessonSummaryImage:async()=>({url:'https://example.test/image'}),
  setLessonSummaryImage:async payload=>{calls.push(payload);if(fail)throw Error('offline');if(resolve)return new Promise(r=>{resolve=r;});path=payload.remove?'':'new-path';return {summaryImagePath:path};}
 };
 w.eval(source);
 const click=text=>[...d.querySelectorAll('dialog button')].find(b=>b.textContent===text).click();
 const choose=(type='image/png')=>{const input=d.querySelector('dialog input');Object.defineProperty(input,'files',{configurable:true,value:[new w.File(['image'],'summary.png',{type})]});input.dispatchEvent(new w.Event('change'));return input;};
 return {w,d,calls,click,choose,fail:v=>fail=v,close:()=>w.close()};
}
const tick=()=>new Promise(r=>setTimeout(r,30));
async function until(check){for(let i=0;i<250;i++){if(check())return;await new Promise(r=>setTimeout(r,20));}throw Error('Timed out waiting for image operation');}
test('unsaved selection blocks close and admin navigation until explicitly discarded',async()=>{
 const f=fixture();try{
  f.d.querySelector('#manage').click();await tick();f.choose();let prompts=0;f.w.confirm=()=>{prompts++;return false;};
  f.click('إغلاق');assert.ok(f.d.querySelector('dialog'));assert.equal(f.w.TMLessonSummaryEditor.request(),false);
  assert.equal(prompts,2);assert.equal(f.d.querySelector('dialog img').getAttribute('src'),'blob:preview');
  f.w.confirm=()=>true;assert.equal(f.w.TMLessonSummaryEditor.request(),true);assert.equal(f.d.querySelector('dialog'),null);
  assert.equal(f.d.activeElement.id,'manage');assert.equal(f.calls.length,0);
 }finally{f.close();}
});
test('remove requires confirmation and failed upload keeps the selection for retry',async()=>{
 const f=fixture();try{
  f.d.querySelector('#manage').click();await tick();f.choose();f.fail(true);f.click('رفع واستبدال');await tick();
  assert.match(f.d.querySelector('[role=status]').textContent,/offline/);assert.equal(f.calls.length,1);
  f.fail(false);f.click('رفع واستبدال');await until(()=>f.calls.length===2);assert.equal(f.calls.length,2);
  f.w.confirm=()=>false;f.click('إزالة الصورة');await tick();assert.equal(f.calls.length,2);
  f.w.confirm=()=>true;f.click('إزالة الصورة');await tick();assert.equal(f.calls.at(-1).remove,true);
 }finally{f.close();}
});
test('student viewer retries, zooms and restores focus without progress writes',async()=>{
 const f=fixture();try{
  f.d.querySelector('#student').click();await tick();const img=f.d.querySelector('dialog img');
  img.dispatchEvent(new f.w.Event('error'));assert.equal(f.d.querySelector('.lesson-summary-viewport').hidden,true);
  f.click('إعادة تحميل الصورة');await tick();f.click('تكبير');assert.equal(img.style.width,'150%');
  f.click('تصغير');assert.equal(img.style.width,'100%');f.click('إغلاق');
  assert.equal(f.d.activeElement.id,'student');assert.equal(f.calls.length,0);
 }finally{f.close();}
});
test('legacy resource cards expose summary only on lecture materials',()=>{
 const app=fs.readFileSync(path.join(__dirname,'../assets/app.js'),'utf8');
 const fragment=app.slice(app.indexOf('function resourceCard('),app.indexOf('function sortStudentResources('));
 const context={esc:s=>String(s??''),googleDriveUrl:s=>s,attachmentUrl:s=>s,lessonQuestionBanks:()=>'',currentStudentResources:{student:{studentCode:'123456'}}};
 vm.createContext(context);vm.runInContext(fragment,context);
 for(const category of ['theory','practical']){
  const html=context.resourceCard({id:'lesson-1',lectureCategory:category,hasSummaryImage:true,filePath:'private/file',fileName:'a.pdf',linkUrl:'https://drive.google.com/a'},'material');
  assert.match(html,/ملخص المحاضرة/);assert.match(html,/فتح PDF/);assert.match(html,/تحديد كمكتملة/);assert.match(html,/فتح رابط Google Drive/);
 }
 assert.doesNotMatch(context.resourceCard({id:'quiz',hasSummaryImage:true},'question'),/data-summary-id/);
 assert.doesNotMatch(context.resourceCard({id:'other',hasSummaryImage:true},'material'),/data-summary-id/);
});


test('actual admin navigation protects summary selections even without the assessment bundle',async()=>{
 const f=fixture();try{
  const admin=fs.readFileSync(path.join(__dirname,'../assets/admin.js'),'utf8');
  const start=admin.indexOf('window.goAdminSection=function('),end=admin.indexOf('function renderAdmin(){',start);
  const fragment=admin.slice(start,end);
  assert.ok(fragment.includes('function requestAdminEditorLeave()'));
  const context={window:f.w,adminRouteRegistry:{canonical:x=>x,has:()=>true}};
  vm.createContext(context);vm.runInContext(fragment,context);
  f.d.querySelector('#manage').click();await tick();f.choose();f.w.confirm=()=>false;
  f.w.goAdminSection('overview');
  assert.ok(f.d.querySelector('dialog'));assert.equal(f.d.querySelector('dialog input').files.length,1);
  assert.equal(f.w.location.href,'http://localhost/');
 }finally{f.close();}
});


test('Escape closes the viewer and respects an unsaved management selection',async()=>{
 const f=fixture();try{
  f.d.querySelector('#student').click();await tick();
  f.d.querySelector('dialog').dispatchEvent(new f.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
  assert.equal(f.d.querySelector('dialog'),null);assert.equal(f.d.activeElement.id,'student');
  f.d.querySelector('#manage').click();await tick();f.choose();f.w.confirm=()=>false;
  f.d.querySelector('dialog').dispatchEvent(new f.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
  assert.ok(f.d.querySelector('dialog'));assert.equal(f.d.querySelector('dialog input').files.length,1);
 }finally{f.close();}
});

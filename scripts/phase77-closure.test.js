'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {JSDOM}=require('jsdom');
const root=path.join(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
const tick=()=>new Promise(r=>setTimeout(r,35));
async function teacherLecture(){
 const sync=read('assets/firebase-sync.js'),fragment=sync.slice(sync.indexOf('async function upload(file,folder,'),sync.indexOf('async function getCurrentStaffProfile()'));
 const context={Date,ensureStorageSDK:async()=>{},storageService:()=>({ref:()=>({put:()=>Promise.resolve(),getDownloadURL:async()=> 'https://example.test/upload.pdf'})})};
 vm.createContext(context);vm.runInContext(fragment,context);
 const file={name:'lesson.pdf',type:'application/pdf',size:123};
 const uploaded=await context.upload(file,'teacher-uploads');
 const workflow=read('assets/v60-admin-workflow.js'),start=workflow.indexOf("item={...(existing||{}),...values,id:editingId||"),end=workflow.indexOf(';',start);
 assert.ok(start>=0);
 const scope={existing:null,values:{title:'Lecture'},editingId:'mat-test',ctx:{academicYear:'2026',term:'first'},scheduleId:'',linkUrl:'',uploaded,file,Date};
 return vm.runInNewContext(workflow.slice(start,end)+';item',scope);
}
function cardContext(){
 const app=read('assets/app.js'),fragment=app.slice(app.indexOf('function resourceCard('),app.indexOf('function sortStudentResources('));
 const context={esc:String,googleDriveUrl:s=>s,attachmentUrl:s=>s,lessonQuestionBanks:()=>'',currentStudentResources:{student:{studentCode:'123456'}}};
 vm.createContext(context);vm.runInContext(fragment,context);return context;
}
function fixture(){
 const dom=new JSDOM('<button data-summary-manage data-summary-collection="lectures" data-summary-id="lesson-1">Manage</button>',{url:'http://localhost',runScripts:'outside-only'});
 const w=dom.window,d=w.document,calls=[];let loads=0;
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};
 w.URL.createObjectURL=()=> 'blob:local-selection';w.URL.revokeObjectURL=()=>{};
 w.confirm=()=>true;
 w.MFCloud={
  getLessonSummaryImage:async()=>({summaryImagePath:++loads===1?'old-path':'new-path',url:loads===1?'https://example.test/old.png':'https://example.test/new.png'}),
  setLessonSummaryImage:async payload=>{calls.push(payload);if(calls.length===1)throw Object.assign(Error('conflict'),{code:'functions/aborted'});return {summaryImagePath:'saved-path'};}
 };
 w.eval(read('assets/lesson-summary-ui.js'));d.querySelector('button').click();
 const button=label=>[...d.querySelectorAll('dialog button')].find(b=>b.textContent===label);
 const choose=(type='image/png')=>{
  const input=d.querySelector('dialog input[type=file]'),file=new w.File(['data'],'selection.png',{type});
  Object.defineProperty(input,'files',{configurable:true,value:[file]});input.dispatchEvent(new w.Event('change'));return input;
 };
 return {w,d,calls,button,choose,close:()=>w.close()};
}
test('teacher upload metadata produces exactly one lecture file action',async()=>{
 const row=await teacherLecture(),c=cardContext();
 assert.ok(row.filePath&&row.fileUrl&&row.fileName);row.lectureCategory='practical';row.resourceType='practical-lecture';row.linkUrl='https://drive.google.com/file/d/abc/view';row.hasSummaryImage=true;
 for(const record of [row,{...row,fileUrl:''},{...row,filePath:''}]){
  const html=c.resourceCard(record,'material'),d=new JSDOM(html).window.document;
  const actions=[...d.querySelectorAll('.resource-actions > *')];
  assert.equal(actions.length,4,'drive, file, summary and completion');
  assert.equal(d.querySelectorAll('[data-lecture-resource-file],a[href="https://example.test/upload.pdf"]').length,1);
  assert.equal(d.querySelectorAll('[data-theory-complete]').length,1);
 }
});
test('conflict preserves selection and requires reviewing the latest server image before retry',async()=>{
 const f=fixture();try{
  await tick();const input=f.choose();f.button('رفع واستبدال').click();await tick();
  const img=f.d.querySelector('dialog img');
  assert.equal(img.getAttribute('src'),'https://example.test/new.png');
  assert.equal(input.files.length,1);assert.equal(f.button('رفع واستبدال').disabled,true);
  assert.equal(f.calls.length,1);
  img.dispatchEvent(new f.w.Event('load'));
  const review=f.button('تأكيد مراجعة الصورة الحالية');assert.ok(review&&!review.hidden);review.click();
  assert.equal(img.getAttribute('src'),'blob:local-selection');assert.equal(f.button('رفع واستبدال').disabled,false);
  f.button('رفع واستبدال').click();await tick();assert.equal(f.calls[1].expectedPath,'new-path');
 }finally{f.close();}
});
test('invalid selection retains validation feedback and valid replacement clears it',async()=>{
 const f=fixture();try{
  await tick();f.choose('text/plain');await tick();
  const status=f.d.querySelector('.lesson-summary-status').textContent;
  assert.match(status,/PNG.*3MB/);assert.equal(f.button('رفع واستبدال').disabled,true);
  assert.equal(f.d.querySelector('dialog img').getAttribute('src'),'https://example.test/old.png');assert.equal(f.calls.length,0);
  f.choose();assert.equal(f.button('رفع واستبدال').disabled,false);
  f.d.querySelector('dialog img').dispatchEvent(new f.w.Event('load'));
  assert.doesNotMatch(f.d.querySelector('.lesson-summary-status').textContent,/PNG.*3MB/);
 }finally{f.close();}
});

test('failed conflict refresh blocks replacement until current image is reviewed',async()=>{
 const f=fixture();try{
  await tick();f.choose();
  f.w.MFCloud.getLessonSummaryImage=async()=>{throw Error('offline');};
  f.button('رفع واستبدال').click();await tick();
  assert.equal(f.button('رفع واستبدال').disabled,true);
  assert.equal(f.button('تأكيد مراجعة الصورة الحالية').disabled,true);
  assert.equal(f.d.querySelector('dialog input').files.length,1);
  f.w.MFCloud.getLessonSummaryImage=async()=>({summaryImagePath:'new-path',url:'https://example.test/new.png'});
  f.button('إعادة تحميل الصورة').click();await tick();
  assert.equal(f.button('تأكيد مراجعة الصورة الحالية').disabled,true);
  f.d.querySelector('dialog img').dispatchEvent(new f.w.Event('error'));
  assert.equal(f.button('تأكيد مراجعة الصورة الحالية').disabled,true);
  f.button('إعادة تحميل الصورة').click();await tick();
  f.d.querySelector('dialog img').dispatchEvent(new f.w.Event('load'));
  assert.equal(f.button('تأكيد مراجعة الصورة الحالية').disabled,false);
  assert.equal(f.button('رفع واستبدال').disabled,true);assert.equal(f.calls.length,1);
 }finally{f.close();}
});
test('legacy Drive links and non-lecture resources retain their actions',async()=>{
 const c=cardContext(),base={id:'legacy',resourceType:'class-link',fileUrl:'https://drive.google.com/file/d/abc/view'};
 const html=c.resourceCard(base,'material'),d=new JSDOM(html).window.document;
 assert.equal(d.querySelectorAll('.resource-actions a').length,1);
 assert.equal(d.querySelectorAll('[data-lecture-resource-file]').length,0);
 const bank=c.resourceCard({id:'bank',questionBank:true,filePath:'private/bank.pdf',fileName:'bank.pdf'},'question');
 assert.match(bank,/data-question-bank-file/);assert.doesNotMatch(bank,/data-lecture-resource-file/);
});
test('lecture file URL validation matches the existing local emulator boundary',()=>{
 const app=read('assets/app.js'),a=app.indexOf('function requireCurriculumFileUrl('),b=app.indexOf('const TM_RENDER_ACTIONS=',a);
 const context={URL,window:{TM_LOCAL_PREVIEW:true,TM_LOCAL_EMULATORS:{projectId:'demo-technominds',storage:49598}},location:{hostname:'127.0.0.1'},requireHttpsFileUrl:v=>{if(!v.startsWith('https://'))throw Error('invalid');return v;}};
 vm.createContext(context);vm.runInContext(app.slice(a,b).split('function requireHttpsFileUrl(')[0],context);
 const resolve=context.requireCurriculumFileUrl;
 assert.match(resolve('http://127.0.0.1:49598/demo-technominds.appspot.com/a.pdf'),/a.pdf/);
 for(const url of ['http://127.0.0.1:49599/demo-technominds.appspot.com/a.pdf','http://127.0.0.1:49598/other/a.pdf','http://user@127.0.0.1:49598/demo-technominds.appspot.com/a.pdf','javascript:alert(1)'])assert.throws(()=>resolve(url));
 context.window.TM_LOCAL_PREVIEW=false;assert.throws(()=>resolve('http://127.0.0.1:49598/demo-technominds.appspot.com/a.pdf'));
});

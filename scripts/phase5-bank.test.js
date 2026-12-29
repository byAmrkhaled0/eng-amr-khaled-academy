'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {JSDOM}=require('jsdom'),browse=require('../functions/lib/question-bank-browse');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const tick=()=>new Promise(resolve=>setTimeout(resolve,30));
test('bounded bank filtering normalizes Arabic and respects archive and content types',()=>{
 const row={title:'أساسيات البرمجة',content:'حلقة',filePath:'file.pdf',group:'A',academicYear:'2026',unitId:'U1',status:'published'};
 assert.equal(browse.matches(row,{query:'اساسيات',type:'pdf',group:'A',unit:'U1',status:'published'}),true);
 assert.equal(browse.matches(row,{group:'B'}),false);
 assert.equal(browse.matches({...row,archived:true},{status:'all'}),false);
 assert.equal(browse.matches({...row,archived:true},{status:'archived'}),true);
 assert.equal(browse.matches({...row,filePath:''},{type:'pdf'}),false);
});
test('explicit fenced code is escaped and preserves indentation; prose remains prose',()=>{
 const app=read('assets/app.js'),ctx={window:{},esc:v=>String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')};
 vm.runInNewContext(app.slice(app.indexOf('window.tmQuestionBankWrittenHtml='),app.indexOf('function homeworkPromptHtml')),ctx);
 const fence=String.fromCharCode(96).repeat(3),out=ctx.window.tmQuestionBankWrittenHtml('سؤال\n'+fence+'python\nif True:\n    print("<x>")\n'+fence);
 assert.match(out,/dir="ltr"/);assert.match(out,/    print\("&lt;x&gt;"\)/);assert.match(out,/data-code-language="python"/);
 assert.doesNotMatch(ctx.window.tmQuestionBankWrittenHtml('print(1)'),/data-assessment-code-prompt/);
});
function fixture(service){
 const dom=new JSDOM('<main id="root"></main>',{url:'https://example.test/teacher-login.html',runScripts:'outside-only'}),w=dom.window;
 w.GRADES=['أساسيات برمجة'];w.adminData={materials:[],groups:[],settings:{}};w.aToast=()=>{};w.hydrateIcons=()=>{};
 w.content=html=>{w.document.querySelector('main').innerHTML=html;};w.confirm=()=>false;
 w.MFCloud={listCurriculumAdmin:async()=>({rows:[],scannedCount:30,hasMore:true,nextCursor:{order:30,id:'x'}}),...service};
 const workflow=read('assets/v60-admin-workflow.js');
 w.eval('(function(){'+workflow.slice(workflow.indexOf('  const draftTimers='),workflow.indexOf('  const ADMIN_BUILDER_DRAFT_PREFIX'))+'})();');
 w.eval(read('assets/curriculum-admin.js'));w.renderQuestionBanksAdmin();return {dom,w,d:w.document};
}
test('bank modal guards cancel and navigation, preserves failed saves and prevents duplicate submissions',async()=>{
 let reject,resolve,calls=0;
 const {dom,w,d}=fixture({upsertCurriculumEntity:()=>{calls++;return new Promise((a,b)=>{resolve=a;reject=b;});}});
 try{
  await tick();d.querySelector('#addQuestionBankButton').click();
  const form=d.querySelector('#questionBankEditorForm');assert.ok(form);
  form.elements.title.value='Draft title';form.elements.grade.value='أساسيات برمجة';form.elements.content.value='Written question';
  d.querySelector('[data-close-question-bank]').click();assert.equal(form.isConnected,true);
  assert.equal(w.TMAssessmentEditorGuard.request(),false);assert.equal(form.elements.title.value,'Draft title');
  const submit=()=>form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
  submit();submit();assert.equal(calls,1);assert.equal(w.TMAssessmentEditorGuard.request(),false);
  reject(Error('offline'));await tick();assert.equal(form.elements.content.value,'Written question');assert.equal(form.inert,false);
  submit();assert.equal(calls,2);resolve({ok:true});await tick();assert.equal(form.isConnected,false);
 }finally{dom.window.close();}
});
test('bank pagination keeps cursor after empty filtered pages and ignores stale responses',async()=>{
 let release;const calls=[];
 const {dom,w,d}=fixture({listCurriculumAdmin:payload=>{calls.push(payload);if(calls.length===1)return new Promise(r=>release=r);return Promise.resolve({rows:[{id:'new',title:'New'}],scannedCount:30,hasMore:false});}});
 try{
  const search=d.querySelector('[data-bank-filter="query"]');search.value='new';search.dispatchEvent(new w.Event('input'));
  await new Promise(r=>setTimeout(r,400));release({rows:[{id:'old',title:'Old'}],scannedCount:30,hasMore:true,nextCursor:{order:3,id:'old'}});await tick();
  assert.match(d.querySelector('#questionBanksAdminList').textContent,/New/);assert.doesNotMatch(d.querySelector('#questionBanksAdminList').textContent,/Old/);
  assert.equal(calls[1].bankFilters.query,'new');assert.equal(calls[1].pageSize,30);
 }finally{dom.window.close();}
});

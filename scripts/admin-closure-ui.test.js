'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {JSDOM}=require('jsdom');
const source=fs.readFileSync(path.join(__dirname,'../assets/lesson-summary-ui.js'),'utf8');
const tick=()=>new Promise(resolve=>setTimeout(resolve,15));
function fixture(){
  const dom=new JSDOM('<button id="manage" data-summary-manage data-summary-collection="lectures" data-summary-id="lesson1">manage</button><button id="student" data-summary-collection="lectures" data-summary-id="lesson1" data-student-code="123456">student</button>',{url:'http://localhost',runScripts:'outside-only'});
  const w=dom.window,d=w.document,calls=[];w.confirm=()=>true;let stored='',fail=false,conflict=false,studentFail=false;
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};
  w.URL.createObjectURL=()=> 'blob:preview';w.URL.revokeObjectURL=()=>{};
  w.MFCloud={
    getLessonSummaryImage:async()=>({summaryImagePath:stored,url:stored?'https://example.test/'+stored:''}),
    getStudentLessonSummaryImage:async()=>{if(studentFail){studentFail=false;throw Error('expired');}return {url:'https://example.test/image'};},
    setLessonSummaryImage:async payload=>{
      calls.push(payload);if(fail){fail=false;throw Error('offline');}
      if(conflict){conflict=false;stored='other';throw Object.assign(Error('conflict'),{code:'functions/aborted'});}
      assert.equal(payload.expectedPath,stored);stored=payload.remove?'':'image'+calls.length;
      return {summaryImagePath:stored};
    }
  };
  w.eval(source);
  const click=text=>[...d.querySelectorAll('dialog button')].find(b=>b.textContent===text).click();
  const choose=()=>{const input=d.querySelector('dialog input');Object.defineProperty(input,'files',{configurable:true,value:[new w.File(['image'],'test.png',{type:'image/png'})]});input.dispatchEvent(new w.Event('change'));return input;};
  return {w,d,calls,click,choose,fail:()=>fail=true,conflict:()=>conflict=true,studentFail:()=>studentFail=true,close:()=>w.close()};
}
test('summary controls support first upload, preview, failure retry, conflict and removal',async()=>{
  const f=fixture();try{
    f.d.querySelector('#manage').click();await tick();
    assert.equal(f.d.querySelector('dialog input').disabled,false);
    f.choose();assert.equal(f.d.querySelector('dialog img').getAttribute('src'),'blob:preview');
    f.fail();f.click('رفع واستبدال');await tick();
    assert.match(f.d.querySelector('[role=status]').textContent,/offline/);
    f.click('رفع واستبدال');await tick();assert.equal(f.calls.length,2);
    f.choose();f.conflict();f.click('رفع واستبدال');await tick();
    assert.match(f.d.querySelector('[role=status]').textContent,/تغيّرت/);
    assert.equal(f.d.querySelector('dialog img').getAttribute('src'),'https://example.test/other');
    const save=[...f.d.querySelectorAll('dialog button')].find(b=>b.textContent==='رفع واستبدال');
    assert.equal(save.disabled,true);f.click('رفع واستبدال');await tick();assert.equal(f.calls.length,3);
    f.d.querySelector('dialog img').dispatchEvent(new f.w.Event('load'));
    f.click('تأكيد مراجعة الصورة الحالية');f.click('رفع واستبدال');await tick();
    assert.equal(f.calls.at(-1).expectedPath,'other');
    f.click('إزالة الصورة');await tick();assert.equal(f.calls.at(-1).remove,true);
    f.click('إغلاق');assert.equal(f.d.activeElement.id,'manage');
  }finally{f.close();}
});
test('summary selection cancellation and student image retry',async()=>{
  const f=fixture();try{
    f.d.querySelector('#manage').click();await tick();f.choose();f.click('إلغاء الاختيار');await tick();assert.equal(f.calls.length,0);
    f.click('إغلاق');f.studentFail();f.d.querySelector('#student').click();await tick();
    f.click('إعادة تحميل الصورة');await tick();
    f.d.querySelector('dialog img').dispatchEvent(new f.w.Event('error'));
    assert.equal([...f.d.querySelectorAll('dialog button')].find(b=>b.textContent==='إعادة تحميل الصورة').hidden,false);
    f.click('إعادة تحميل الصورة');await tick();assert.equal(f.d.querySelector('dialog img').hidden,false);
  }finally{f.close();}
});

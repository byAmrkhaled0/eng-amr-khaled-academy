const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');
const source=fs.readFileSync(path.join(__dirname,'../assets/v53-upgrades.js'),'utf8');
function createAssistant(){
  const start=source.indexOf('  const studentHelpItems=[');
  const end=source.indexOf('  function usePaymentWording',start);
  assert.ok(start>=0&&end>start);
  const dom=new JSDOM('<!doctype html><body></body>',{runScripts:'outside-only',pretendToBeVisual:true,url:'http://localhost/'});
  const {window}=dom;
  window.HTMLElement.prototype.scrollTo=function(options){this.dataset.scrolled=String(options.top);};
  window.eval(`function safeText(v){return String(v).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));}\n`+source.slice(start,end)+'\ninitStudentHelp();');
  return dom;
}
test('suggested questions expand in place and replace the previous answer',()=>{
  const dom=createAssistant(),doc=dom.window.document;
  const [first,second]=doc.querySelectorAll('[data-help-index]');
  first.click();
  assert.equal(first.getAttribute('aria-expanded'),'true');
  assert.equal(first.nextElementSibling.id,'student-help-inline-0');
  second.click();
  assert.equal(first.getAttribute('aria-expanded'),'false');
  assert.equal(second.nextElementSibling.id,'student-help-inline-1');
  assert.equal(doc.querySelectorAll('.student-help-inline').length,1);
  second.click();
  assert.equal(doc.querySelector('.student-help-inline'),null);
  dom.window.close();
});
test('search clears inline answers and close and Escape restore state',()=>{
  const dom=createAssistant(),doc=dom.window.document;
  const trigger=doc.getElementById('studentHelpButton'),panel=doc.getElementById('studentHelpPanel');
  trigger.click();doc.querySelector('[data-help-index]').click();
  const form=doc.getElementById('studentHelpSearch');
  form.elements.question.value='Python';
  form.dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));
  assert.equal(doc.querySelector('.student-help-inline'),null);
  assert.ok(doc.querySelector('#studentHelpAnswer .student-help-answer'));
  panel.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  assert.equal(panel.hidden,true);
  assert.equal(trigger.getAttribute('aria-expanded'),'false');
  dom.window.close();
});

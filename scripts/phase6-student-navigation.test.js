'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{JSDOM}=require('jsdom');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const app=read('assets/app.js'),account=read('assets/account-platform.js');
function tabs(){
 const dom=new JSDOM('<div class="student-app-dashboard"><nav class="student-tabbar">'+['overview','homework','grades'].map(k=>'<button data-student-tab="'+k+'" class="'+(k==='overview'?'active':'')+'">'+k+'</button>').join('')+'</nav>'+['overview','homework','grades'].map(k=>'<section class="student-tab-panel" data-student-panel="'+k+'"></section>').join('')+'</div>',{url:'https://local.test/student.html',runScripts:'outside-only'});
 const w=dom.window,scrolls=[];w.Element.prototype.scrollIntoView=function(){scrolls.push(this.dataset.studentPanel);};w.eval('var lastPortalStudent=null,studentPanelFactories=new Map(); function hydrateIcons(){};'+app.slice(app.indexOf('function bindStudentDashboard(){'),app.indexOf('function renderStudentPortal('))+';bindStudentDashboard();');
 return {w,dom,scrolls};
}
test('student tabs support keyboard navigation and label their panels',()=>{
 const {w,dom}=tabs();try{
  const buttons=[...w.document.querySelectorAll('[data-student-tab]')];assert.deepEqual(buttons.map(b=>b.tabIndex),[0,-1,-1]);
  buttons[0].focus();buttons[0].dispatchEvent(new w.KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}));
  assert.equal(w.document.activeElement,buttons[1]);assert.equal(buttons[1].getAttribute('aria-selected'),'true');
  const panel=w.document.getElementById(buttons[1].getAttribute('aria-controls'));assert.equal(panel.getAttribute('aria-labelledby'),buttons[1].id);
  buttons[1].dispatchEvent(new w.KeyboardEvent('keydown',{key:'End',bubbles:true,cancelable:true}));assert.equal(w.document.activeElement,buttons[2]);
  buttons[2].dispatchEvent(new w.KeyboardEvent('keydown',{key:'Home',bubbles:true,cancelable:true}));assert.equal(w.document.activeElement,buttons[0]);
 }finally{dom.window.close();}
});
test('account owns scroll on mobile and repeated section activation does not scroll twice',()=>{
 const {w,dom,scrolls}=tabs();try{
  w.TMAccount={onTab:()=>{}};Object.defineProperty(w,'innerWidth',{value:390});w.document.querySelector('[data-student-tab=homework]').click();assert.equal(scrolls.length,0);
  const d=w.document.createElement('div');d.id='studentResult';const dash=w.document.querySelector('.student-app-dashboard');dash.before(d);d.append(dash);dash.dataset.studentView='overview';
  const frames=new Map();let count=0,id=0;w.requestAnimationFrame=f=>{frames.set(++id,f);return id;};w.cancelAnimationFrame=n=>frames.delete(n);w.scrollTo=()=>count++;
  const flush=()=>{const queued=[...frames.values()];frames.clear();queued.forEach(f=>f());};
  w.eval('var state={restoringPage:false,role:"student"};'+account.slice(account.indexOf('const studentNavigation='),account.indexOf('function openAccess()'))+';window.testStudentPage=studentPage;window.testRestore=restoreStudentPage;');
  w.testStudentPage('homework');w.testStudentPage('homework');flush();assert.equal(count,1);
  w.testStudentPage('grades');w.testStudentPage('overview');w.testStudentPage('grades');assert.equal(frames.size,1);flush();assert.equal(count,2);
  w.history.replaceState({tmStudentScroll:240},'',w.location.href);w.state.restoringPage=true;let restored;w.scrollTo=o=>restored=o.top;w.testStudentPage('grades',{history:false,restore:true});flush();assert.equal(restored,240);
 }finally{dom.window.close();}
});

test('summary viewer loads on demand, retries failures and opens once',async()=>{
 const dom=new JSDOM('<form id="studentSearchForm"></form><template id="portalFirebaseAssets"></template><button data-summary-collection="lectures" data-summary-id="a">ملخص المحاضرة</button>',{url:'https://local.test/student.html',runScripts:'outside-only'});
 const w=dom.window;let attempts=0,opened=0;
 try{
  w.loadLazyScript=async()=>{attempts++;if(attempts===1)throw Error('offline');w.TMLessonSummaryViewerReady=true;w.document.addEventListener('click',()=>opened++);};
  w.Element.prototype.getClientRects=()=>[{width:1,height:1}];
  w.eval(read('assets/portal-entry.js'));const button=w.document.querySelector('button');
  button.click();await new Promise(r=>setTimeout(r,0));assert.match(w.document.querySelector('[role=status]').textContent,/تعذر/);assert.equal(opened,0);
  button.click();await new Promise(r=>setTimeout(r,0));assert.equal(attempts,2);assert.equal(opened,1);assert.equal(w.document.querySelector('[role=status]'),null);
  button.click();assert.equal(opened,2);assert.equal(attempts,2);
 }finally{w.close();}
});
const source=fs.readFileSync(path.join(__dirname,'../assets/account-platform.js'),'utf8');
function harness(){
 const dom=new JSDOM('<div id="studentResult"><div class="student-app-dashboard" data-student-view="homework"><button data-student-tab="homework">Homework</button></div></div>',{url:'https://local.test/student.html',runScripts:'outside-only'});
 const w=dom.window,frames=new Map(),calls=[];let id=0,observer;
 w.requestAnimationFrame=fn=>{frames.set(++id,fn);return id;};
 w.cancelAnimationFrame=n=>frames.delete(n);
 Object.defineProperty(w,'scrollY',{value:130,writable:true});
 Object.defineProperty(w.document.documentElement,'scrollHeight',{value:500,writable:true});
 w.scrollTo=({top})=>{calls.push(top);w.scrollY=Math.min(top,w.document.documentElement.scrollHeight-w.innerHeight);};
 w.ResizeObserver=class{constructor(fn){this.fn=fn;observer=this;}observe(){}disconnect(){this.disconnected=true;}};
 const start=source.indexOf('const studentNavigation='),end=source.indexOf('function openAccess()');
 const listeners=source.slice(source.indexOf("for(const event of ['wheel','touchstart','pointerdown','keydown'])"),source.indexOf("window.addEventListener('pagehide'"));
 w.eval('var state={role:"student"};'+source.slice(start,end)+listeners+';window.qa={scheduleStudentScroll,stopStudentScrollRestore,studentNavigation};');
 const dashboard=w.document.querySelector('.student-app-dashboard');
 const flush=()=>{const f=[...frames.values()];frames.clear();f.forEach(fn=>fn());};
 return {w,dom,frames,calls,flush,dashboard,get observer(){return observer;}};
}
for(const event of ['wheel','touchstart','pointerdown','keydown']){
 test(event+' interrupts an already queued lazy scroll restoration',()=>{
  const h=harness();try{
   h.w.qa.scheduleStudentScroll(h.dashboard,'homework',454);h.flush();
   assert.equal(h.w.qa.studentNavigation.restoring,true);
   h.observer.fn();const queued=[...h.frames.values()][0];assert(queued);
   h.w.dispatchEvent(new h.w.Event(event));h.w.scrollY=130;
   Object.defineProperty(h.w.document.documentElement,'scrollHeight',{value:2000,writable:true});
   assert.equal(h.frames.size,0,'queued restoration is cancelled');
   queued();assert.equal(h.w.scrollY,130,'even an already dispatched callback cannot restore');
   assert.deepEqual(h.calls,[454]);
  }finally{h.dom.window.close();}
 });
}
test('input does not cancel a normal navigation frame; lazy content can restore',()=>{
 const h=harness();try{
  h.w.qa.scheduleStudentScroll(h.dashboard,'homework',454);
  h.w.dispatchEvent(new h.w.Event('wheel'));assert.equal(h.frames.size,1);h.flush();
  assert.equal(h.w.qa.studentNavigation.restoring,true);
  Object.defineProperty(h.w.document.documentElement,'scrollHeight',{value:2000,writable:true});
  h.observer.fn();h.flush();assert.equal(h.w.scrollY,454);assert.equal(h.w.qa.studentNavigation.restoring,false);
 }finally{h.dom.window.close();}
});


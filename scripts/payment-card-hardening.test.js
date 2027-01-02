'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {JSDOM}=require('jsdom');
const {buildPaymentDashboard}=require('../functions/lib/payment-dashboard');
const {canonicalAcademicLabel}=require('../functions/lib/academic-targeting');
const root=path.resolve(__dirname,'..');
const fixture=[
  "const GRADES=['تانية ثانوي بكالوريا'],MONTHS=['سبتمبر'];",
  "const adminData={settings:{coursePrices:{'تانية ثانوي بكالوريا':500}},students:[]};",
  "const esc=s=>String(s??'').replace(/[&<>\x22']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','\\x22':'&quot;',\"'\":'&#39;'}[c]));",
  "const safe=esc,adminSameAcademic=(a,b)=>a===b,stCode=s=>s.studentCode||'',phoneDigits=s=>String(s).replace(/\\D/g,'');",
  "const normalizeText=s=>String(s||'').trim().toLowerCase();",
  "function content(html){document.querySelector('#root').innerHTML=html;} function aToast(){} function fresh(){} function hydrateIcons(){}",
  "function adminActionErrorMessage(e,f){return e.message||f;}",
  "function renderActionAttrs(name,args){return 'onclick=\"'+esc(name+'('+args.map(x=>JSON.stringify(x)).join(',')+')')+'\"';}",
  "window.adminWorkspaceContext=()=>({month:'سبتمبر',academicYear:'2026/2027'});",
  "async function api(path,data){const r=await fetch('/api/'+path,{method:'POST',body:JSON.stringify(data||{})});const v=await r.json();if(!r.ok)throw Error(v.error||'failed');return v;}",
  "window.MFCloud={getPaymentDashboard:d=>api('dashboard',d),createPaymentTransaction:d=>api('payment',d)};"
].join('\n');
const source=fs.readFileSync(path.join(root,'assets/v60-payments.js'),'utf8');
const html='<!doctype html><html lang="ar" dir="rtl"><body><main id="root"></main><div id="toast"></div></body></html>';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function settle(){for(let i=0;i<8;i++)await tick();}
function setup({paginated=false,exposeLoader=false,changedCursor=false}={}){
  const dom=new JSDOM(html,{url:'http://localhost/',runScripts:'dangerously',pretendToBeVisual:true});
  const w=dom.window,grade='تانية ثانوي بكالوريا',month='سبتمبر',academicYear='2026/2027';
  const students=['ST123456','ST123457','ST123458'].map(studentCode=>({studentCode,name:studentCode,studentName:studentCode,grade,active:true}));
  const summaries=[],requests=[],dashboardPayloads=[],committed=new Map(),waiting=[];
  let dashboardRequests=0,failNext=false;
  w.fetch=async(url,options)=>{
    const payload=JSON.parse(options.body);
    if(url==='/api/dashboard'){
      dashboardRequests++;
      dashboardPayloads.push(payload);
      const result=buildPaymentDashboard({students,summaries,todayTransactions:[],prices:{[grade]:500},modes:{},canonical:canonicalAcademicLabel,filters:{month,academicYear,grade:'all',status:'all'}});
      if(paginated){
        result.rows=payload.cursor?result.rows.slice(2):result.rows.slice(0,2);
        result.nextCursor=payload.cursor?null:changedCursor&&dashboardRequests>1&&payload.force?'new-page-two':'page-two';
      }
      return {ok:true,json:async()=>({...result,generatedAt:new Date().toISOString()})};
    }
    if(url==='/api/payment'){
      requests.push(payload);
      await new Promise(resolve=>waiting.push(resolve));
      const duplicate=committed.has(payload.requestId);
      if(!duplicate){
        committed.set(payload.requestId,payload);
        summaries.push({...payload,paidAmount:payload.amount,status:'paid',transactionCount:1});
      }
      if(failNext){failNext=false;throw Error('network unavailable');}
      return {ok:true,json:async()=>({transactionStatus:'active',duplicate,expectedAmount:500,paidAmount:500,remainingAmount:0,status:'paid'})};
    }
    if(url==='/api/history')return {ok:true,json:async()=>({rows:[],nextCursor:null})};
    throw Error('Unexpected request '+url);
  };
  const script=exposeLoader?source.replace('window.refreshPaymentDashboard=()=>','window.__testLoadDashboard=loadDashboard;window.refreshPaymentDashboard=()=>'):source;
  w.eval(fixture+'\nwindow.MFCloud.getPaymentHistory=d=>api("history",d);\n'+script+'\nrenderPayments();');
  return {dom,w,requests,dashboardPayloads,committed,waiting,get dashboardRequests(){return dashboardRequests;},fail(){failNext=true;}};
}
test('payment updates one card, preserves other cards and expanded history, and defers requested refresh',async()=>{
  const t=setup();try{
    await settle();const d=t.w.document,cards=[...d.querySelectorAll('.monthly-payment-card')];assert.equal(cards.length,3);
    const historyButton=cards[0].querySelector('[onclick="togglePaymentHistory(this)"]');
    await t.w.togglePaymentHistory(historyButton);assert.equal(historyButton.getAttribute('aria-expanded'),'true');
    const history=cards[0].querySelector('.payment-history-shell'),button=cards[0].querySelector('.quick-paid-button');
    button.focus();button.click();await settle();
    assert.equal(cards[1].isConnected,true);assert.equal(cards[2].isConnected,true);
    assert.equal(history.isConnected,true);assert.equal(history.hidden,false);
    assert.equal(d.activeElement.getAttribute('role'),'status');
    assert.equal(d.activeElement.closest('.monthly-payment-card').querySelector('.quick-paid-button').disabled,true);
    t.w.refreshPaymentDashboard();assert.equal(t.dashboardRequests,1);
    t.waiting.shift()();await settle();
    assert.equal(t.committed.size,1);assert.equal(history.hidden,false);assert.equal(history.isConnected,true);
    assert.equal(t.dashboardRequests,2);
  }finally{t.dom.window.close();}
});
test('lost acknowledgement retries the same request ID and never duplicates a receipt',async()=>{
  const t=setup();try{
    await settle();t.fail();
    const first=t.w.markStudentPaid('ST123456','سبتمبر','2026/2027','تانية ثانوي بكالوريا');
    await settle();t.waiting.shift()();await first;
    const retry=t.w.markStudentPaid('ST123456','سبتمبر','2026/2027','تانية ثانوي بكالوريا');
    await settle();t.waiting.shift()();await retry;
    assert.equal(t.requests.length,2);assert.equal(t.requests[0].requestId,t.requests[1].requestId);assert.equal(t.committed.size,1);
  }finally{t.dom.window.close();}
});
test('concurrent different cards work and repeated clicks on one card are blocked',async()=>{
  const t=setup();try{
    await settle();const args=['سبتمبر','2026/2027','تانية ثانوي بكالوريا'];
    const a=t.w.markStudentPaid('ST123456',...args),duplicate=t.w.markStudentPaid('ST123456',...args),b=t.w.markStudentPaid('ST123457',...args);
    await settle();assert.equal(t.requests.length,2);
    t.waiting.shift()();t.waiting.shift()();await Promise.all([a,duplicate,b]);
    assert.equal(t.committed.size,2);assert.equal(t.dashboardRequests,1);
  }finally{t.dom.window.close();}
});

test('a deferred explicit refresh retains force after the payment settles',async()=>{
  const t=setup();try{
    await settle();
    const payment=t.w.markStudentPaid('ST123456','سبتمبر','2026/2027','تانية ثانوي بكالوريا');
    await settle();t.w.refreshPaymentDashboard();
    assert.equal(t.dashboardRequests,1);
    t.waiting.shift()();await payment;await settle();
    assert.equal(t.dashboardRequests,2);
    assert.equal(t.dashboardPayloads[1].force,true);
  }finally{t.dom.window.close();}
});

test('a deferred load-more retains the requested cursor and appends instead of replacing',async()=>{
  const t=setup({paginated:true});try{
    await settle();const d=t.w.document,first=d.querySelectorAll('.monthly-payment-card')[1];
    const payment=t.w.markStudentPaid('ST123456','سبتمبر','2026/2027','تانية ثانوي بكالوريا');
    await settle();t.w.loadMorePayments();assert.equal(t.dashboardRequests,1);
    t.waiting.shift()();await payment;await settle();
    assert.equal(t.dashboardRequests,2);
    assert.equal(t.dashboardPayloads[1].cursor,'page-two');
    assert.equal(d.querySelectorAll('.monthly-payment-card').length,3);
    assert.equal(first.isConnected,true);
  }finally{t.dom.window.close();}
});

test('a changed filter discards the old deferred cursor and uses the new filter',async()=>{
  const t=setup({paginated:true});try{
    await settle();
    const payment=t.w.markStudentPaid('ST123456','سبتمبر','2026/2027','تانية ثانوي بكالوريا');
    await settle();t.w.loadMorePayments();
    const grade=t.w.document.getElementById('paymentGrade');grade.value='all';
    const option=t.w.document.createElement('option');option.value='grade-two';grade.append(option);grade.value='grade-two';
    t.w.refreshPaymentRows();assert.equal(t.dashboardRequests,1);
    t.waiting.shift()();await payment;await settle();
    assert.equal(t.dashboardRequests,2);
    assert.equal(t.dashboardPayloads[1].grade,'grade-two');
    assert.equal(t.dashboardPayloads[1].cursor,null);
  }finally{t.dom.window.close();}
});

test('deferred forced refresh retains its token and coalesces weaker requests',async()=>{
  const t=setup({exposeLoader:true});try{
    await settle();
    const payment=t.w.markStudentPaid('ST123456','سبتمبر','2026/2027','تانية ثانوي بكالوريا');
    await settle();t.w.__testLoadDashboard({force:true,refreshToken:'explicit-token'});
    t.w.__testLoadDashboard({background:true});
    t.waiting.shift()();await payment;await settle();
    assert.equal(t.dashboardRequests,2);
    assert.equal(t.dashboardPayloads[1].force,true);
    assert.equal(t.dashboardPayloads[1].refreshToken,'explicit-token');
  }finally{t.dom.window.close();}
});

test('a deferred page follows a forced refresh only when its cursor is still valid',async()=>{
  const t=setup({paginated:true});try{
    await settle();
    const payment=t.w.markStudentPaid('ST123456','سبتمبر','2026/2027','تانية ثانوي بكالوريا');
    await settle();t.w.loadMorePayments();t.w.refreshPaymentDashboard();
    t.waiting.shift()();await payment;await settle();
    assert.equal(t.dashboardRequests,3);
    assert.equal(t.dashboardPayloads[1].force,true);
    assert.equal(t.dashboardPayloads[2].cursor,'page-two');
    assert.equal(t.w.document.querySelectorAll('.monthly-payment-card').length,3);
  }finally{t.dom.window.close();}
});

test('a refreshed cursor invalidates a deferred old page without an extra request',async()=>{
  const t=setup({paginated:true,changedCursor:true});try{
    await settle();
    const payment=t.w.markStudentPaid('ST123456','سبتمبر','2026/2027','تانية ثانوي بكالوريا');
    await settle();t.w.loadMorePayments();t.w.refreshPaymentDashboard();
    t.waiting.shift()();await payment;await settle();
    assert.equal(t.dashboardRequests,2);
    t.w.loadMorePayments();await settle();
    assert.equal(t.dashboardPayloads[2].cursor,'new-page-two');
  }finally{t.dom.window.close();}
});

test('pagination retains keyboard focus or moves it to a visible card at the end',async()=>{
  const t=setup({paginated:true});try{
    await settle();
    const d=t.w.document,more=d.querySelector('[data-payment-more]');assert.ok(more);
    const payment=t.w.markStudentPaid('ST123456','سبتمبر','2026/2027','تانية ثانوي بكالوريا');
    await settle();more.focus();t.w.loadMorePayments();
    t.waiting.shift()();await payment;await settle();
    assert.ok(d.activeElement.closest('.monthly-payment-card'));
  }finally{t.dom.window.close();}
});

test('refresh preserves already loaded pages and expanded history',async()=>{
  const t=setup({paginated:true});try{
    await settle();t.w.loadMorePayments();await settle();
    const d=t.w.document,card=d.querySelectorAll('.monthly-payment-card')[2];
    const button=card.querySelector('[onclick="togglePaymentHistory(this)"]');
    await t.w.togglePaymentHistory(button);button.focus();
    const history=card.querySelector('.payment-history-shell');
    const payment=t.w.markStudentPaid('ST123456','سبتمبر','2026/2027','تانية ثانوي بكالوريا');
    await settle();t.w.refreshPaymentDashboard();t.waiting.shift()();await payment;await settle();
    assert.equal(t.dashboardRequests,4);
    assert.equal(t.dashboardPayloads[2].force,true);
    assert.equal(t.dashboardPayloads[3].cursor,'page-two');
    assert.equal(card.isConnected,true);assert.equal(history.hidden,false);
    assert.equal(d.activeElement,button);assert.equal(d.querySelectorAll('.monthly-payment-card').length,3);
  }finally{t.dom.window.close();}
});

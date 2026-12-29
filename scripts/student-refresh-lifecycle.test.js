'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8').replace(/\r\n/g,'\n');
const app=read('assets/app.js'),sync=read('assets/firebase-sync.js');
function part(s,a,b){const i=s.indexOf(a),j=s.indexOf(b,i+1);assert(i>=0&&j>i,a);return s.slice(i,j);}
function deferred(){let resolve,reject;const promise=new Promise((r,j)=>{resolve=r;reject=j;});return {promise,resolve,reject};}
function harness(){
 const listeners={},requests=[],renders=[],scrolls=[];let now=20000,tab='overview',protectedWork=false;
 const dashboard={isConnected:true,querySelector:()=>({dataset:{studentTab:tab}})};
 const box={isConnected:true,contains:()=>false,querySelector:()=>dashboard};
 const form={isConnected:true,querySelector:()=>null,addEventListener:()=>{},dataset:{}};
 const document={hidden:false,activeElement:null,getElementById:id=>id==='studentSearchForm'?form:box,querySelector:()=>null,addEventListener:(k,f)=>listeners[k]=f};
 const window={scrollX:0,scrollY:454,scrollTo:v=>scrolls.push(v),addEventListener:(k,f)=>listeners[k]=f};
 const ctx={window,document,URLSearchParams,location:{search:''},Date:{now:()=>now},Map,JSON,
  toEnglishDigits:x=>x,portalSessionGet:()=>'',LAST_STUDENT_CODE_KEY:'x',
  protectedStudentWorkOpen:()=>protectedWork,
  loadStudentForPortal:(code,opts)=>{const d=deferred();requests.push({code,opts,...d});return d.promise;},
  renderStudentPortal:(b,s,o)=>renders.push({student:s,options:o}),
 };
 vm.createContext(ctx);
 vm.runInContext('var lastPortalStudent={studentCode:"A",name:"old"},portalStudentCache=new Map(),portalStudentRequests=new Map();'+
  part(app,'var studentPortalEpoch=0','async function loadStudentForPortal')+
  part(app,'async function setupStudent(){','var parentQrScanner')+';setupStudent();',ctx);
 return {ctx,window,document,box,dashboard,requests,renders,scrolls,focus:()=>listeners.focus(),setTab:v=>tab=v,
  protect:v=>protectedWork=v,tick:()=>now+=16000,
  resolve:(i,extra={})=>requests[i].resolve({studentCode:'A',name:'new',...extra})};
}
test('refresh uses the current section and exact scroll after delayed navigation',async()=>{
 const h=harness(),p=h.focus();h.setTab('lectures');h.resolve(0);await p;
 assert.equal(h.renders[0].options.activeTab,'lectures');assert.equal(h.renders[0].options.backgroundRefresh,true);
 assert.equal(h.scrolls[0].top,454);assert.equal(h.requests[0].opts.resumeOnly,true);
});
for(const event of ['account switch','same-account re-login','logout']){
 test(event+' discards pending refresh',async()=>{const h=harness(),p=h.focus();h.ctx.invalidateStudentPortalLifecycle();
  if(event!=='logout')h.ctx.lastPortalStudent={studentCode:event==='account switch'?'B':'A',name:'new session'};
  assert.equal(h.requests[0].opts.isCurrent(),false);h.resolve(0);await p;assert.equal(h.renders.length,0);
  assert.notEqual(h.ctx.lastPortalStudent?.name,'new');
 });
}
test('dashboard replacement invalidates ownership',async()=>{const h=harness(),p=h.focus();h.dashboard.isConnected=false;h.resolve(0);await p;assert.equal(h.renders.length,0);});
test('newer overlapping refresh wins',async()=>{const h=harness(),a=h.focus();h.tick();const b=h.focus();h.resolve(1,{name:'latest'});await b;h.resolve(0);await a;assert.equal(h.renders.length,1);assert.equal(h.ctx.lastPortalStudent.name,'latest');});
for(const work of ['exam','dirty homework','pending submission']){
 test(work+' opened during request prevents render',async()=>{const h=harness(),p=h.focus();h.protect(true);h.resolve(0);await p;assert.equal(h.renders.length,0);});
}
test('token rotation alone is not an account switch or a rerender',async()=>{const h=harness(),p=h.focus();h.resolve(0,{name:'old',portalSessionToken:'rotated'});await p;assert.equal(h.renders.length,0);});
test('throttle prevents duplicate background requests',async()=>{const h=harness(),p=h.focus();await h.focus();assert.equal(h.requests.length,1);h.resolve(0);await p;});
function sessionHarness(){
 const store=new Map(),pending=[];
 const storage={getItem:k=>store.get(k)||null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
 const ctx={sessionStorage:storage,localStorage:{getItem:()=>null},normalizeCode:String,Date,Map,JSON,Error,
  requireCompatibleBackend:x=>x,fetchPortalStudent:()=>{const d=deferred();pending.push(d);return d.promise;},window:{MFCloud:{}}};
 vm.createContext(ctx);
 const helpers=part(sync,'    const portalSessionKey=','    async function fetchPortalStudent')+part(sync,'    const portalSessionEpochs=','    async function ensurePortalSession');
 const getter=part(sync,'      getStudentByCode:async','      getStudentResources:').trim().replace(/,$/,'');
 ctx.calls={getPortalStudent:()=>{}};
 vm.runInContext(helpers+part(sync,'    async function ensurePortalSession','    async function portalPayload')+';var getStudentByCode=({'+getter+'}).getStudentByCode;',ctx);
 return {ctx,store,pending};
}
test('cleared session cannot be resurrected by a late response',async()=>{
 const h=sessionHarness();h.ctx.savePortalSession('A','student',{portalSessionToken:'old',portalSessionExpiresAt:Date.now()+60000});
 const p=h.ctx.getStudentByCode('A',{background:true,resumeOnly:true});h.ctx.invalidatePortalSession('A','student');
 h.pending[0].resolve({portalSessionToken:'late',portalSessionExpiresAt:Date.now()+60000});
 await assert.rejects(p,e=>e.code==='portal-request-stale');assert.equal(h.store.size,0);
});
test('late failed request cannot erase a newer rotated token',async()=>{
 const h=sessionHarness();h.ctx.savePortalSession('A','student',{portalSessionToken:'old',portalSessionExpiresAt:Date.now()+60000});
 const p=h.ctx.getStudentByCode('A',{background:true,resumeOnly:true});
 h.ctx.savePortalSession('A','student',{portalSessionToken:'new',portalSessionExpiresAt:Date.now()+60000});
 h.pending[0].reject(Object.assign(new Error('expired'),{code:'unauthenticated'}));await assert.rejects(p);
 assert.equal(h.ctx.readPortalSession('A','student').token,'new');
});
test('current token rotation persists without invalidating account ownership',async()=>{
 const h=sessionHarness();h.ctx.savePortalSession('A','student',{portalSessionToken:'old',portalSessionExpiresAt:Date.now()+60000});
 const p=h.ctx.getStudentByCode('A',{background:true,resumeOnly:true});
 h.pending[0].resolve({portalSessionToken:'new',portalSessionExpiresAt:Date.now()+60000});await p;
 assert.equal(h.ctx.readPortalSession('A','student').token,'new');
});


test('a pending session bootstrap cannot restore a cleared session',async()=>{
 const h=sessionHarness(),p=h.ctx.ensurePortalSession('A','student');h.ctx.invalidatePortalSession('A','student');
 h.pending[0].resolve({portalSessionToken:'late',portalSessionExpiresAt:Date.now()+60000});
 await assert.rejects(p,e=>e.code==='portal-request-stale');assert.equal(h.store.size,0);
});

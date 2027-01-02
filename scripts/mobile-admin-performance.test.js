'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {JSDOM}=require('jsdom');
const source=name=>fs.readFileSync(require('node:path').join(__dirname,'..',name),'utf8');
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};

test('initial attention waits for idle and cannot run for a replaced staff session',()=>{
  const code=source('assets/admin.js'),start=code.indexOf('let initialAttentionOwner=null;'),end=code.indexOf('function queueOverviewPaymentLoad()',start);
  assert.ok(start>=0&&end>start);
  const callbacks=[];let calls=0;
  const context={window:{requestIdleCallback:fn=>callbacks.push(fn),MFCloud:{auth:{currentUser:{uid:'A'}}},refreshAdminAttentionAlerts:()=>calls++},currentStaff:{uid:'A'},navigator:{onLine:true}};
  vm.runInNewContext(code.slice(start,end)+';globalThis.schedule=scheduleInitialAdminAttention;',context);
  context.schedule('A');context.schedule('A');assert.equal(callbacks.length,1);assert.equal(calls,0);
  context.window.MFCloud.auth.currentUser.uid='B';callbacks.shift()();assert.equal(calls,0);
  context.currentStaff.uid='B';context.schedule('B');callbacks.shift()();assert.equal(calls,1);
});

test('reopening a class while attendance is pending reads after the save settles',async()=>{
  const f=sessionFixture();try{
    let saved=null,reads=0;
    f.w.MFCloud.getClassSessionWorkspace=async()=>{reads++;return {session:{...f.owner.session},students:f.owner.students.map(row=>({...row,attendance:saved}))};};
    const pending=deferred();
    f.w.MFCloud.upsertAttendance=async()=>{await pending.promise;saved={id:'a',status:'present'};return saved;};
    await f.w.openClassSession('session');
    const button=f.w.document.querySelector('[data-session-student="S1"] button');
    const write=f.w.setSessionAttendance('S1','present',button);
    const reopen=f.w.openClassSession('session');
    assert.equal(reads,1,'do not read a stale workspace while its write is pending');
    pending.resolve();await write;await reopen;
    assert.equal(reads,2);
    assert.ok(f.w.document.querySelector('[data-session-student="S1"] .small-btn.good'));
  }finally{f.dom.window.close();}
});

function sessionFixture(){
  const dom=new JSDOM('<div id="classSessionWorkspace"></div>',{runScripts:'outside-only',url:'https://local.test/'});
  const w=dom.window,errors=[],calls=[];
  const rows=[{studentCode:'S1',studentName:'Student 1',grade:'A'},{studentCode:'S2',studentName:'Student 2',grade:'A'}];
  const owner={session:{id:'session',date:'2026-12-29',title:'Class',group:'A'},students:rows};
  w.esc=s=>String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;');
  w.renderActionAttrs=()=>'';w.hydrateIcons=()=>{};w.loading=()=>'';w.empty=()=>'';w.aToast=m=>errors.push(m);w.adminActionErrorMessage=e=>e.message;
  w.MFCloud={getClassSessionWorkspace:async()=>owner,upsertAttendance:p=>{calls.push(p);return Promise.resolve({id:'attendance',status:p.status});},recordClassProgress:async p=>({id:'progress',completed:p.completed})};
  const code=source('assets/v64-admin-operations.js');
  const start=code.indexOf('  let sessionLoadVersion=0'),end=code.indexOf('  function downloadCsv',start);
  assert.ok(start>=0&&end>start);
  w.eval('let activeSession=null;'+code.slice(start,end)+';window.setOwner=x=>activeSession=x;');
  w.setOwner(owner);
  return {dom,w,owner,errors,calls};
}

test('class attendance updates only its card, retains focus and deduplicates pending clicks',async()=>{
  const f=sessionFixture();try{
    await f.w.openClassSession('session');
    const cards=f.w.document.querySelectorAll('[data-session-student]'),other=cards[1],button=cards[0].querySelector('button');
    button.focus();
    const pending=deferred();let calls=0;
    f.w.MFCloud.upsertAttendance=()=>{calls++;return pending.promise;};
    const first=f.w.setSessionAttendance('S1','present',button);
    await f.w.setSessionAttendance('S1','absent',button);
    assert.equal(calls,1);
    pending.resolve({id:'a',status:'present'});await first;
    assert.equal(f.w.document.querySelectorAll('[data-session-student]')[1],other);
    assert.equal(f.w.document.activeElement.closest('[data-session-student]').dataset.sessionStudent,'S1');
    assert.equal(f.owner.students[0].attendance.status,'present');
    assert.ok(f.w.document.activeElement.classList.contains('good'));
  }finally{f.dom.window.close();}
});

test('failed attendance preserves the card and permits retry',async()=>{
  const f=sessionFixture();try{
    await f.w.openClassSession('session');const card=f.w.document.querySelector('[data-session-student]'),button=card.querySelector('button');
    f.w.MFCloud.upsertAttendance=async()=>{throw Error('offline');};
    await f.w.setSessionAttendance('S1','present',button);
    assert.equal(f.w.document.querySelector('[data-session-student]'),card);
    assert.equal(f.owner.students[0].attendance,undefined);assert.equal(f.errors[0],'offline');
    f.w.MFCloud.upsertAttendance=async()=>({id:'a',status:'present'});
    await f.w.setSessionAttendance('S1','present',button);
    assert.equal(f.owner.students[0].attendance.status,'present');
  }finally{f.dom.window.close();}
});

test('a late save cannot repaint a different session',async()=>{
  const f=sessionFixture();try{
    await f.w.openClassSession('session');const button=f.w.document.querySelector('button'),pending=deferred();
    f.w.MFCloud.upsertAttendance=()=>pending.promise;
    const saving=f.w.setSessionAttendance('S1','present',button);
    f.w.setOwner({session:{id:'other'},students:[]});
    pending.resolve({id:'a',status:'present'});await saving;
    assert.equal(f.w.document.querySelector('[data-session-student] button').classList.contains('good'),false);
  }finally{f.dom.window.close();}
});

test('practical progress updates in place without fetching the workspace again',async()=>{
  const f=sessionFixture();try{
    await f.w.openClassSession('session');const cards=f.w.document.querySelectorAll('[data-session-student]'),other=cards[1];
    f.w.MFCloud.getClassSessionWorkspace=()=>{throw Error('unexpected reload');};
    await f.w.setSessionPractical('S1',true,cards[0].querySelector('button'));
    assert.ok(f.owner.students[0].recitation);
    assert.equal(f.w.document.querySelectorAll('[data-session-student]')[1],other);
  }finally{f.dom.window.close();}
});

test('staff profile coalesces only concurrent checks and rejects replaced sessions',async()=>{
  const code=source('assets/firebase-sync.js'),start=code.indexOf('    let staffProfileInFlight=null'),end=code.indexOf('    function pushStudentOps',start);
  const pending=deferred();let reads=0;
  const user={uid:'admin',email:'admin@example.test',getIdTokenResult:async()=>({claims:{admin:true,email_verified:true}})};
  const auth={currentUser:user},ctx={auth,db:{collection:()=>({doc:()=>({get:()=>{reads++;return pending.promise;}})})}};
  vm.runInNewContext(code.slice(start,end)+';this.profile=getCurrentStaffProfile;',ctx);
  const first=ctx.profile(),second=ctx.profile();assert.equal(reads,1);
  auth.currentUser={...user};pending.resolve({exists:true,data:()=>({role:'admin',active:true})});
  assert.equal(await first,null);assert.equal(await second,null);
  assert.equal((await ctx.profile()).allowed,true);assert.equal(reads,2);
});

test('booking and pending transfer triggers target active authorized staff and route correctly',async()=>{
  const code=source('functions/index.js'),start=code.indexOf('async function notifyStaffAboutBooking'),end=code.indexOf('function validPaymentDate',start);
  const sent=[],disabled=[],exports={};
  const tokens=[
    {id:'a',data:()=>({uid:'admin',token:'valid-token'}),ref:'a'},
    {id:'b',data:()=>({uid:'revoked',token:'revoked-token'}),ref:'b'}
  ];
  const db={collection:()=>({where:()=>({limit:()=>({get:async()=>({docs:tokens})})}),doc:uid=>({uid})}),
    getAll:async()=>[{id:'admin',exists:true,data:()=>({role:'admin',active:true})},{id:'revoked',exists:true,data:()=>({role:'admin',active:false})}],
    batch:()=>({set:(ref)=>disabled.push(ref),commit:async()=>{}})};
  const ctx={exports,db,text:(v,n)=>String(v||'').slice(0,n),FieldValue:{serverTimestamp:()=>0},onCall:(options,handler)=>handler,CALLABLE_OPTIONS:{},
    onDocumentCreated:(options,handler)=>handler,
    admin:{messaging:()=>({sendEachForMulticast:async message=>{sent.push(message);return {responses:message.tokens.map(()=>({success:true}))};}})}};
  vm.runInNewContext(code.slice(start,end),ctx);
  await exports.notifyStaffOnBookingCreated({params:{bookingCode:'B1'},data:{data:()=>({code:'B1',name:'Test'})}});
  await ctx.notifyStaffAboutTransferRequest({params:{id:'R1'},data:{before:{exists:false},after:{data:()=>({status:'pending'})}}});
  await ctx.notifyStaffAboutTransferRequest({params:{id:'R2'},data:{before:{exists:true},after:{data:()=>({status:'pending'})}}});
  assert.equal(sent.length,2);
  assert.deepEqual([...sent[0].tokens],['valid-token']);
  assert.equal(sent[0].data.url,'/teacher-login.html?section=bookings');
  assert.equal(sent[1].data.url,'/teacher-login.html?section=studentRequests');
  assert.equal(disabled.length,0);
});

test('classroom view authorizes first and reads only the selected day of sessions',async()=>{
  const code=source('functions/index.js'),start=code.indexOf('exports.getAdminOperationsDashboard ='),end=code.indexOf('  const monthStart=',start);
  const reads=[],exports={},ctx={exports,CALLABLE_OPTIONS:{},onCall:(opts,fn)=>fn,
    requireStaff:async()=>({uid:'admin'}),rateLimit:async()=>{},text:v=>String(v||''),HttpsError:Error,
    fetchAllCollectionDocuments:async(name,query)=>{const conditions=[];query({where:(...args)=>{conditions.push(args);return {};}});reads.push({name,conditions});return {docs:[{id:'s',data:()=>({date:'2026-12-29'})}]};}};
  vm.runInNewContext(code.slice(start,end)+'throw Error("unexpected full dashboard");});',ctx);
  const result=await exports.getAdminOperationsDashboard({data:{date:'2026-12-29',view:'classroom'}});
  assert.equal(result.sessions[0].id,'s');
  assert.equal(reads.length,1);assert.equal(reads[0].name,'class_sessions');
  assert.deepEqual(Array.from(reads[0].conditions[0]),['date','==','2026-12-29']);
  ctx.requireStaff=async()=>{throw Error('denied');};
  await assert.rejects(exports.getAdminOperationsDashboard({data:{view:'classroom'}}),/denied/);
  assert.equal(reads.length,1);
});

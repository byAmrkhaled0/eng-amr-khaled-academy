'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),admin=require('../functions/node_modules/firebase-admin');
const {emulatorPort}=require('./testing/emulator-ports');
for(const name of ['FIRESTORE_EMULATOR_HOST','FIREBASE_AUTH_EMULATOR_HOST','FUNCTIONS_EMULATOR_HOST'])emulatorPort(name);
const project='demo-technominds';admin.initializeApp({projectId:project});
const db=admin.firestore(),auth=admin.auth(),grade='تانية ثانوي بكالوريا',alias='تانيه ثانوي عام';
const months=['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'];
const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(p=>[p.type,p.value]));
const month=months[Number(parts.month)-1],year=Number(parts.year),academicYear=Number(parts.month)>=7?year+'/'+(year+1):(year-1)+'/'+year;
const endpoint='http://127.0.0.1:'+emulatorPort('FUNCTIONS_EMULATOR_HOST')+'/'+project+'/europe-west1/';
async function call(name,data,token){
  const r=await fetch(endpoint+name,{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify({data})});
  return {status:r.status,...await r.json()};
}
let token;
const codes=['STPER0001','STPER0002','STPER0003'];
const base={course:alias,month,academicYear,expectedAmount:500,paidAmount:200,remainingAmount:300,status:'partial',transactionCount:1};
function payment(studentCode,requestId){return {studentCode,requestId,course:grade,month,academicYear,expectedAmount:500,amount:300,paymentDate:parts.year+'-'+parts.month+'-'+parts.day,paymentMethod:'cash'};}
test.before(async()=>{
  const email='period-admin@example.test',password='Synthetic-period-123!';
  const user=await auth.createUser({email,password,emailVerified:true});
  await auth.setCustomUserClaims(user.uid,{admin:true});await db.collection('users').doc(user.uid).set({role:'admin',active:true});
  const r=await fetch('http://'+process.env.FIREBASE_AUTH_EMULATOR_HOST+'/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true})});
  token=(await r.json()).idToken;assert.ok(token);
  await db.collection('settings').doc('platform').set({coursePrices:{[grade]:500},coursePriceModes:{},academicYear});
  for(const code of codes)await db.collection('students').doc(code).set({studentCode:code,parentCode:code,code,studentName:'طالب اصطناعي',grade,academicYear,active:true,accessUnifiedAt:'2026-01-01'});
  for(const code of codes)await db.collection('monthly_payments').doc('legacy-'+code).set({...base,studentCode:code});
  await db.collection('monthly_payments').doc('duplicate-STPER0002').set({...base,studentCode:codes[1],course:grade});
  await db.collection('monthly_payments').doc('legacy-STPER0003').update({remainingAmount:50});
});
test.after(async()=>{await admin.app().delete();});
async function checkViews(code,status,remaining){
  const roster=await call('getStudentPaymentStatusesAdmin',{academicYear,month,students:[{studentCode:code}]},token);
  assert.equal(roster.status,200,JSON.stringify(roster));assert.equal(roster.result.rows[0].status,status);assert.equal(roster.result.rows[0].remaining,remaining);
  for(const mode of ['student','parent']){
    const portal=await call('getPortalStudent',{code,mode});assert.equal(portal.status,200,JSON.stringify(portal));
    assert.equal(portal.result.paymentAccountState.status,status);assert.equal(portal.result.paymentAccountState.remainingAmount,remaining);
    if(mode==='parent'){
      const report=await call('getParentMonthlyReport',{studentCode:code,monthKey:parts.year+'-'+parts.month,portalSessionToken:portal.result.portalSessionToken});
      assert.equal(report.status,200,JSON.stringify(report));assert.equal(report.result.payment.status,status);assert.equal(report.result.payment.remainingAmount,remaining);
    }
  }
  const dashboard=await call('getPaymentDashboard',{academicYear,month,grade:'all',status:'all',query:code,force:true},token);
  assert.equal(dashboard.status,200,JSON.stringify(dashboard));
  const row=dashboard.result.rows.find(r=>r.student.studentCode===code);assert.ok(row,JSON.stringify(dashboard));assert.equal(row.status,status);assert.equal(row.remaining,remaining);
}
test('legacy alias and ID are shared by all views and concurrent collection cannot double collect',async()=>{
  await checkViews(codes[0],'partial',300);
  const payloads=['period-concurrent-a','period-concurrent-b'].map(id=>payment(codes[0],id));
  const results=await Promise.all(payloads.map(p=>call('createPaymentTransaction',p,token)));
  assert.equal(results.filter(r=>r.status===200).length,1,JSON.stringify(results));
  const winner=results.findIndex(r=>r.status===200);assert.equal(results[winner].result.periodId,'legacy-'+codes[0]);
  const replay=await call('createPaymentTransaction',payloads[winner],token);assert.equal(replay.result.duplicate,true);
  const docs=await db.collection('monthly_payments').where('studentCode','==',codes[0]).get();
  assert.equal(docs.size,1);assert.equal(docs.docs[0].data().course,alias);assert.equal(docs.docs[0].data().paidAmount,500);
  const tx=await db.collection('payment_transactions').where('studentCode','==',codes[0]).get();assert.equal(tx.size,1);
  await checkViews(codes[0],'paid',0);
});
test('ambiguous equivalent records are visible for review and never merged or collected',async()=>{
  await checkViews(codes[1],'review',null);
  const r=await call('createPaymentTransaction',payment(codes[1],'period-duplicate'),token);assert.equal(r.error.status,'FAILED_PRECONDITION');
  const docs=await db.collection('monthly_payments').where('studentCode','==',codes[1]).get();assert.equal(docs.size,2);
  assert.ok(docs.docs.every(d=>d.data().paidAmount===200));
  const tx=await db.collection('payment_transactions').where('studentCode','==',codes[1]).get();assert.equal(tx.size,0);
});
test('inconsistent stored balance is not recalculated or collected',async()=>{
  await checkViews(codes[2],'review',null);
  const ref=db.collection('monthly_payments').doc('legacy-'+codes[2]),before=(await ref.get()).data();
  const r=await call('createPaymentTransaction',payment(codes[2],'period-inconsistent'),token);assert.equal(r.error.status,'FAILED_PRECONDITION');
  assert.deepEqual((await ref.get()).data(),before);
  const tx=await db.collection('payment_transactions').where('studentCode','==',codes[2]).get();assert.equal(tx.size,0);
});
test('a canonical document with conflicting stored identity cannot be overwritten',async()=>{
  const code='STPER0004';
  await db.collection('students').doc(code).set({studentCode:code,code,studentName:'طالب اصطناعي',grade,academicYear,active:true});
  const id=require('node:crypto').createHash('sha256').update([code,academicYear,month,grade].join('|')).digest('hex').slice(0,48);
  const ref=db.collection('monthly_payments').doc(id),other={...base,studentCode:code,course:'أساسيات برمجة'};
  await ref.set(other);
  const r=await call('createPaymentTransaction',payment(code,'period-conflicting-id'),token);
  assert.equal(r.error.status,'FAILED_PRECONDITION');assert.deepEqual((await ref.get()).data(),other);
});
test('historical review blocks edit and cancellation while preserving verified receipts',async()=>{
 const code='STPER0005';
 await db.collection('students').doc(code).set({studentCode:code,code,studentName:'طالب اصطناعي',grade,academicYear,active:true});
 const created=await call('createPaymentTransaction',{...payment(code,'period-final-review'),amount:200},token);
 assert.equal(created.status,200,JSON.stringify(created));
 const id=created.result.id,periodId=created.result.periodId;
 const summary=db.collection('monthly_payments').doc(periodId),transaction=db.collection('payment_transactions').doc(id);
 await summary.update({remainingAmount:50});
 const beforeSummary=(await summary.get()).data(),beforeTransaction=(await transaction.get()).data();
 for(const [name,data] of [['editPaymentTransaction',{transactionId:id,amount:100}],['cancelPaymentTransaction',{transactionId:id,reason:'synthetic'}]]){
   const r=await call(name,data,token);assert.equal(r.error?.status,'FAILED_PRECONDITION',JSON.stringify(r));
 }
 assert.deepEqual((await summary.get()).data(),beforeSummary);
 assert.deepEqual((await transaction.get()).data(),beforeTransaction);
 const dashboard=await call('getPaymentDashboard',{academicYear,month,grade:'all',status:'all',query:code,force:true},token);
 assert.equal(dashboard.status,200,JSON.stringify(dashboard));
 assert.equal(dashboard.result.totals.incomplete,true);assert.equal(dashboard.result.totals.reviewCount,1);
 assert.equal(dashboard.result.totals.knownCollected,200);assert.equal(dashboard.result.totals.remaining,null);
});
test('ambiguous aliases block mutations; valid edits and repeated cancellation remain audited',async()=>{
 const code='STPER0006';
 await db.collection('students').doc(code).set({studentCode:code,code,studentName:'طالب اصطناعي',grade,academicYear,active:true});
 const created=await call('createPaymentTransaction',{...payment(code,'period-final-mutation'),amount:200},token);
 assert.equal(created.status,200,JSON.stringify(created));
 const id=created.result.id,periodId=created.result.periodId;
 await db.collection('monthly_payments').doc('duplicate-final-'+code).set({...base,studentCode:code,course:alias});
 for(const [name,data] of [['editPaymentTransaction',{transactionId:id,amount:100}],['cancelPaymentTransaction',{transactionId:id}]]){
   const r=await call(name,data,token);assert.equal(r.error?.status,'FAILED_PRECONDITION',JSON.stringify(r));
 }
 await db.collection('monthly_payments').doc('duplicate-final-'+code).delete();
 const ledger=db.collection('monthly_payments').doc(periodId);
 await ledger.update({status:'paid'});
 for(const [name,data] of [['editPaymentTransaction',{transactionId:id,amount:100}],['cancelPaymentTransaction',{transactionId:id}]]){
   const r=await call(name,data,token);assert.equal(r.error?.status,'FAILED_PRECONDITION',JSON.stringify(r));
 }
 await ledger.update({status:'partial'});
 const edited=await call('editPaymentTransaction',{transactionId:id,amount:100},token);
 assert.equal(edited.status,200,JSON.stringify(edited));assert.equal(edited.result.paidAmount,100);
 const cancelled=await call('cancelPaymentTransaction',{transactionId:id,reason:'synthetic'},token);
 assert.equal(cancelled.status,200,JSON.stringify(cancelled));assert.equal(cancelled.result.paidAmount,0);
 const replay=await call('cancelPaymentTransaction',{transactionId:id},token);
 assert.equal(replay.status,200,JSON.stringify(replay));assert.equal(replay.result.alreadyCancelled,true);
 const denied=await call('editPaymentTransaction',{transactionId:id,amount:100});
 assert.ok(denied.status===401||denied.status===403,JSON.stringify(denied));
});

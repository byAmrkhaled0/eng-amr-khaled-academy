'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),admin=require('../functions/node_modules/firebase-admin'),fs=require('node:fs'),path=require('node:path');
const {coursePriceSnapshot}=require('../functions/lib/course-pricing');
const {sameAcademicValue}=require('../functions/lib/academic-targeting');
const {emulatorPort}=require('./testing/emulator-ports');
const project='demo-technominds',grade='تانية ثانوي بكالوريا';
for(const name of ['FIRESTORE_EMULATOR_HOST','FIREBASE_AUTH_EMULATOR_HOST','FUNCTIONS_EMULATOR_HOST'])emulatorPort(name);
admin.initializeApp({projectId:project});
const db=admin.firestore(),auth=admin.auth();
const endpoint='http://127.0.0.1:'+emulatorPort('FUNCTIONS_EMULATOR_HOST')+'/'+project+'/europe-west1/';
async function call(name,data,token){
  const response=await fetch(endpoint+name,{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify({data})});
  return {status:response.status,...await response.json()};
}
const months=['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'];
const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Cairo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(p=>[p.type,p.value]));
const month=months[Number(parts.month)-1],year=Number(parts.year),academicYear=Number(parts.month)>=7?year+'/'+(year+1):(year-1)+'/'+year;
let token,env;
test.before(async()=>{
  const email='integrity-admin@example.test',password='Synthetic-test-123!';
  const user=await auth.createUser({email,password,emailVerified:true});
  await auth.setCustomUserClaims(user.uid,{admin:true});await db.collection('users').doc(user.uid).set({role:'admin',active:true});
  const login=await fetch('http://'+process.env.FIREBASE_AUTH_EMULATOR_HOST+'/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true})});
  token=(await login.json()).idToken;assert.ok(token);
  const {initializeTestEnvironment}=require('@firebase/rules-unit-testing');
  env=await initializeTestEnvironment({projectId:project,firestore:{host:'127.0.0.1',port:emulatorPort('FIRESTORE_EMULATOR_HOST'),rules:fs.readFileSync(path.join(__dirname,'../firestore.rules'),'utf8')}});
  await db.collection('settings').doc('platform').set({coursePrices:{[grade]:0},coursePriceModes:{},academicYear});
  for(const studentCode of ['STINT0001','STINT0002','STINT0003']){
    await db.collection('students').doc(studentCode).set({studentCode,parentCode:studentCode,code:studentCode,studentName:'طالب اصطناعي',grade,academicYear,active:true,accessUnifiedAt:'2026-01-01'});
  }
});
test.after(async()=>{if(env)await env.cleanup();await admin.app().delete();});
test('authorized pricing CAS, full payment, duplicate and concurrent edits',async()=>{
  const expected=coursePriceSnapshot({[grade]:0},{},grade,sameAcademicValue);
  const changes=[{course:grade,amount:500,free:false,expected}];
  assert.equal((await call('saveCoursePricesAdmin',{changes})).status,401);
  const save=await call('saveCoursePricesAdmin',{changes},token);assert.equal(save.status,200,JSON.stringify(save));
  const snapshot=coursePriceSnapshot({[grade]:500},{},grade,sameAcademicValue);
  assert.equal((await call('saveCoursePricesAdmin',{changes},token)).error.status,'ABORTED');
  const payload={studentCode:'STINT0001',course:grade,month,academicYear,expectedAmount:500,amount:500,paymentDate:parts.year+'-'+parts.month+'-'+parts.day,paymentMethod:'cash',requestId:'integrity-full'};
  const paid=await call('createPaymentTransaction',payload,token);assert.equal(paid.status,200,JSON.stringify(paid));assert.equal(paid.result.paidAmount,500);
  const replay=await call('createPaymentTransaction',payload,token);assert.equal(replay.result.duplicate,true);
  const [a,b]=await Promise.all([600,700].map(amount=>call('saveCoursePricesAdmin',{changes:[{course:grade,amount,free:false,expected:snapshot}]},token)));
  assert.deepEqual([a.status,b.status].sort(),[200,409]);
  const current=(await db.collection('settings').doc('platform').get()).data().coursePrices[grade];
  assert.ok([600,700].includes(current));
  await db.collection('settings').doc('platform').update({testCurrentPrice:current});
});
test('overlapping rules deny stale old clients while ordinary new and unchanged legacy writes work',async()=>{
  const {doc,setDoc,updateDoc,deleteDoc}=require('firebase/firestore');
  const browser=env.authenticatedContext((await auth.getUserByEmail('integrity-admin@example.test')).uid,{admin:true,email_verified:true}).firestore();
  const ref=doc(browser,'settings/platform'),settings=db.collection('settings').doc('platform');
  const current=(await settings.get()).data(),price=current.coursePrices[grade];
  await assert.rejects(setDoc(ref,{coursePrices:{[grade]:0},coursePriceModes:{[grade]:'free'},academicYear:'2025/2026'},{merge:true}));
  await setDoc(ref,{academicYear},{merge:true}); // New client strips both pricing fields.
  await setDoc(ref,{coursePrices:current.coursePrices,coursePriceModes:current.coursePriceModes,academicYear},{merge:true}); // unchanged legacy payload
  await assert.rejects(updateDoc(ref,{coursePriceModes:{[grade]:'free'}}));
  await assert.rejects(deleteDoc(ref));
  await setDoc(doc(browser,'settings/unrelated'),{value:1});
  assert.equal((await settings.get()).data().coursePrices[grade],price);
  const anonymous=env.unauthenticatedContext().firestore();
  await assert.rejects(setDoc(doc(anonymous,'settings/platform'),{academicYear:'bad'},{merge:true}));
});
test('student, parent, admin report and roster agree on locked exemptions and partial balances',async()=>{
  const settings=db.collection('settings').doc('platform');
  const snap=await settings.get(),prices=snap.data().coursePrices;
  const current=prices[grade];
  const periodId=(code)=>require('node:crypto').createHash('sha256').update([code,academicYear,month,grade].join('|')).digest('hex').slice(0,48);
  await db.collection('monthly_payments').doc(periodId('STINT0002')).set({studentCode:'STINT0002',course:grade,month,academicYear,expectedAmount:0,paidAmount:0,financialLocked:true,status:'exempt'});
  await db.collection('monthly_payments').doc(periodId('STINT0003')).set({studentCode:'STINT0003',course:grade,month,academicYear,expectedAmount:500,paidAmount:200,remainingAmount:300,transactionCount:1,status:'partial'});
  for(const [code,expected,status,remaining] of [['STINT0001',500,'paid',0],['STINT0002',0,'exempt',0],['STINT0003',500,'partial',300]]){
    for(const mode of ['student','parent']){
      const response=await call('getPortalStudent',{code,mode});assert.equal(response.status,200,JSON.stringify(response));
      const portal=response.result;assert.equal(portal.paymentAccountState.expectedAmount,expected);assert.equal(portal.paymentAccountState.status,status);
      assert.equal(portal.paymentAccountState.remainingAmount,remaining);
      if(mode==='parent'){
        const report=await call('getParentMonthlyReport',{studentCode:code,monthKey:parts.year+'-'+parts.month,portalSessionToken:portal.portalSessionToken});
        assert.equal(report.status,200,JSON.stringify(report));assert.equal(report.result.payment.status,status);assert.equal(report.result.payment.expectedAmount,expected);
      }
    }
    const roster=await call('getStudentPaymentStatusesAdmin',{academicYear,month,students:[{studentCode:code}]},token);
    assert.equal(roster.result.rows[0].status,status);assert.equal(roster.result.rows[0].expected,expected);assert.equal(roster.result.rows[0].remaining,remaining);
  }
  const blocked=await call('createPaymentTransaction',{studentCode:'STINT0002',course:grade,month,academicYear,expectedAmount:current,amount:1,paymentDate:parts.year+'-'+parts.month+'-'+parts.day,paymentMethod:'cash',requestId:'integrity-exempt'},token);
  assert.equal(blocked.error.status,'FAILED_PRECONDITION');
  assert.equal((await db.collection('monthly_payments').doc(periodId('STINT0002')).get()).data().expectedAmount,0);
});

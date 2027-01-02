'use strict';
// Run only under the isolated demo Auth, Firestore and Functions emulators.
const test=require('node:test'),assert=require('node:assert/strict'),admin=require('../functions/node_modules/firebase-admin');
const {createHash}=require('node:crypto');
const {coursePriceSnapshot}=require('../functions/lib/course-pricing');
const {sameAcademicValue}=require('../functions/lib/academic-targeting');
const project='demo-technominds',grade='تانية ثانوي بكالوريا',alias='تانية ثانوي';
if(process.env.GCLOUD_PROJECT!==project||!['FIRESTORE_EMULATOR_HOST','FIREBASE_AUTH_EMULATOR_HOST'].every(k=>/^127\.0\.0\.1:\d+$/.test(process.env[k]||'')))
  throw Error('Isolated demo emulators required');
admin.initializeApp({projectId:project});
const db=admin.firestore(),auth=admin.auth();
const {emulatorPort}=require('./testing/emulator-ports');
const endpoint='http://127.0.0.1:'+emulatorPort('FUNCTIONS_EMULATOR_HOST')+'/'+project+'/europe-west1/';
async function call(name,data,token){
  const res=await fetch(endpoint+name,{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify({data})});
  const body=await res.json();return {status:res.status,...body};
}
test('actual admin price save, refresh, payment, historical locks and authorization',async()=>{
  const email='price-test@example.test',password='Synthetic-test-123!';
  const user=await auth.createUser({email,password,emailVerified:true});
  await auth.setCustomUserClaims(user.uid,{admin:true});
  await db.collection('users').doc(user.uid).set({role:'admin',active:true});
  const signIn=await fetch('http://'+process.env.FIREBASE_AUTH_EMULATOR_HOST+'/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true})});
  const {idToken}=await signIn.json();assert.ok(idToken);
  const other=await auth.createUser({email:'teacher-price-test@example.test',password,emailVerified:true});
  await auth.setCustomUserClaims(other.uid,{admin:false});
  await db.collection('users').doc(other.uid).set({role:'teacher',active:true});
  const otherSignIn=await fetch('http://'+process.env.FIREBASE_AUTH_EMULATOR_HOST+'/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'teacher-price-test@example.test',password,returnSecureToken:true})});
  const otherToken=(await otherSignIn.json()).idToken;assert.ok(otherToken);
  const settings=db.collection('settings').doc('platform');
  await settings.set({coursePrices:{[alias]:0},otherSetting:'keep'});
  await db.collection('students').doc('ST123456').set({studentCode:'ST123456',studentName:'طالب اصطناعي',grade,active:true,academicYear:'2026/2027'});
  const expected=coursePriceSnapshot({[alias]:0},{},grade,sameAcademicValue);
  const changes=[{course:grade,amount:500,free:false,expected}];
  assert.equal((await call('saveCoursePricesAdmin',{changes})).status,401);
  assert.equal((await call('saveCoursePricesAdmin',{changes},otherToken)).error.status,'PERMISSION_DENIED');
  const saved=await call('saveCoursePricesAdmin',{changes},idToken);assert.equal(saved.status,200,JSON.stringify(saved));
  const persisted=(await settings.get()).data();
  assert.deepEqual(persisted.coursePrices,{[grade]:500});assert.equal(persisted.otherSetting,'keep');
  assert.equal((await call('saveCoursePricesAdmin',{changes},idToken)).error.status,'ABORTED');
  const dashboard=await call('getPaymentDashboard',{month:'سبتمبر',academicYear:'2026/2027',force:true,refreshToken:'post-save'},idToken);
  assert.equal(dashboard.result.rows.find(r=>r.student.studentCode==='ST123456').expected,500);
  const payload={studentCode:'ST123456',course:grade,month:'سبتمبر',academicYear:'2026/2027',expectedAmount:500,amount:200,paymentDate:'2026-09-20',paymentMethod:'cash',requestId:'synthetic-payment-1'};
  const paid=await call('createPaymentTransaction',payload,idToken);assert.equal(paid.status,200,JSON.stringify(paid));assert.equal(paid.result.remainingAmount,300);
  const roster=await call('getStudentPaymentStatusesAdmin',{academicYear:'2026/2027',month:'سبتمبر',students:[{studentCode:'ST123456'}]},idToken);
  assert.equal(roster.result.rows[0].status,'partial');assert.equal(roster.result.rows[0].remaining,300);
  const retry=await call('createPaymentTransaction',payload,idToken);assert.equal(retry.result.duplicate,true);
  const locked=await call('createPaymentTransaction',{...payload,requestId:'synthetic-payment-2',amount:300,expectedAmount:999},idToken);
  assert.equal(locked.error.status,'FAILED_PRECONDITION');
  assert.equal((await call('createPaymentTransaction',payload)).status,401);
  assert.equal((await call('createPaymentTransaction',payload,otherToken)).error.status,'PERMISSION_DENIED');
  const historicalId=createHash('sha256').update(['ST123456','2026/2027','أكتوبر',grade].join('|')).digest('hex').slice(0,48);
  await db.collection('monthly_payments').doc(historicalId).set({studentCode:'ST123456',course:grade,academicYear:'2026/2027',month:'أكتوبر',expectedAmount:0,paidAmount:0,transactionCount:1});
  const historical=await call('createPaymentTransaction',{...payload,month:'أكتوبر',requestId:'synthetic-historical'},idToken);
  assert.equal(historical.error.status,'FAILED_PRECONDITION');
  assert.equal((await db.collection('monthly_payments').doc(historicalId).get()).data().expectedAmount,0);
  const txs=await db.collection('payment_transactions').get();assert.equal(txs.size,1);
});

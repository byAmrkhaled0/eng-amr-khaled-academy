'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {parseCoursePrice,resolveCoursePrice,coursePriceSnapshot,hasLockedPayment}=require('../functions/lib/course-pricing');
const {canonicalAcademicLabel,sameAcademicValue}=require('../functions/lib/academic-targeting');
const {resolveExpectedAmount,paymentTotals}=require('../functions/payment-domain');
const {buildPaymentDashboard}=require('../functions/lib/payment-dashboard');
const {searchPaymentStatus}=require('../functions/lib/student-search-payment');
const {createAdminDOM,tick}=require('./testing/admin-dom');
const grade='تانية ثانوي بكالوريا',alias='تانية ثانوي',same=sameAcademicValue;
test('strict price validation handles Arabic digits and rejects absent or malformed inputs',()=>{
  for(const value of [undefined,null,'',' ','abc','-1',-1,NaN,Infinity,'1e3','12.345',false])assert.equal(parseCoursePrice(value),null);
  assert.equal(parseCoursePrice('٥٠٠'),500);assert.equal(parseCoursePrice('۵۰۰٫۲۵'),500.25);assert.equal(parseCoursePrice(0),0);
});
test('legacy aliases conflict without silently selecting the first value',()=>{
  assert.equal(resolveCoursePrice({[alias]:0,[grade]:500},{},grade,same).state,'conflict');
  assert.equal(resolveCoursePrice({[alias]:500,[grade]:500},{},grade,same).amount,500);
  assert.equal(resolveCoursePrice({[alias]:0},{},grade,same).state,'unconfirmed-zero');
  assert.equal(resolveCoursePrice({[alias]:0},{[grade]:'free'},grade,same).state,'free');
  assert.equal(resolveCoursePrice({}, {},grade,same).state,'missing');
  assert.equal(resolveCoursePrice({[grade]:''},{},grade,same).state,'invalid');
  assert.deepEqual(coursePriceSnapshot({[alias]:0},{},grade,same).prices,[[alias,0]]);
});
test('positive pricing updates only unlocked periods and preserves historical balances',()=>{
  assert.equal(resolveExpectedAmount({expectedAmount:0,paidAmount:0},500),500);
  for(const summary of [{expectedAmount:0,transactionCount:1},{expectedAmount:0,status:'exempt'},{expectedAmount:0,financialLocked:true},{expectedAmount:-10},{expectedAmount:'invalid'},{expectedAmount:0,status:'paid'}]){
    assert.equal(hasLockedPayment(summary),true);assert.equal(resolveExpectedAmount(summary,500),0);
  }
  assert.equal(resolveExpectedAmount({expectedAmount:300,paidAmount:100},500),300);
  assert.deepEqual(paymentTotals({expectedAmount:300,paidAmount:100},50,300),{expectedAmount:300,paidAmount:150,remainingAmount:150,status:'partial'});
});
test('dashboard and roster status use the same price and locked summary',()=>{
  const student={studentCode:'123456',grade,active:true},summary={studentCode:'123456',course:grade,month:'سبتمبر',academicYear:'2026/2027',expectedAmount:300,paidAmount:100};
  const prices={[alias]:0,[grade]:500};
  const dashboard=buildPaymentDashboard({students:[student],summaries:[summary],todayTransactions:[],prices,filters:{month:summary.month,academicYear:summary.academicYear,grade:'all',status:'all'},canonical:canonicalAcademicLabel});
  assert.equal(dashboard.rows[0].expected,300);assert.equal(dashboard.rows[0].remaining,200);
  assert.equal(searchPaymentStatus(student,summary,prices,canonicalAcademicLabel),'partial');
  const empty=buildPaymentDashboard({students:[student],summaries:[],todayTransactions:[],prices,filters:{month:summary.month,academicYear:summary.academicYear,grade:'all',status:'all'},canonical:canonicalAcademicLabel}).rows[0];
  assert.equal(empty.priceState,'conflict');assert.equal(empty.priceConfigured,false);
});
test('admin price editor waits for acknowledgment and discards stale dashboard responses',async()=>{
  const ui=await createAdminDOM();let oldResolve,saveResolve;const calls=[];
  try{
    ui.run("adminData.settings.coursePrices={[GRADES[0]]:0};window.adminWorkspaceContext=()=>({month:MONTHS[8],academicYear:'2026/2027'});");
    const student=ui.run('adminData.students[0]'),course=ui.run('GRADES[0]');
    const result=amount=>({rows:[{key:'test',student,month:ui.run('MONTHS[8]'),academicYear:'2026/2027',expected:amount,paid:0,remaining:amount,status:'unpaid',priceConfigured:amount>0}],totals:{},courses:{}});
    ui.window.MFCloud.getPaymentDashboard=payload=>{calls.push(payload);return calls.length===1?new Promise(r=>oldResolve=r):Promise.resolve(result(500));};
    let changes;ui.window.MFCloud.saveCoursePricesAdmin=payload=>{changes=payload.changes;return new Promise(r=>saveResolve=r);};
    ui.window.renderPayments();await tick(10);
    ui.document.querySelector('[data-course-price]').value='500';
    const saving=ui.window.saveCoursePrices();await tick(10);
    assert.equal(changes.length,1);assert.equal(changes[0].amount,500);
    assert.equal(ui.run('Object.values(adminData.settings.coursePrices)[0]'),0);
    saveResolve({coursePrices:{[course]:500},coursePriceModes:{}});await saving;
    oldResolve(result(0));await tick(20);
    assert.equal(calls.length,2);assert.ok(calls[1].refreshToken);
    assert.match(ui.document.querySelector('.payment-row-amounts').textContent,/٥٠٠/);
    assert.equal(ui.document.querySelector('[data-course-price-reason]').textContent,'');
    assert.equal(ui.run('Object.values(adminData.settings.coursePrices)[0]'),500);
  }finally{ui.close();}
});
test('invalid price cannot be saved as free, and failed saves retain input',async()=>{
  const ui=await createAdminDOM();let calls=0;
  try{
    ui.run("adminData.settings.coursePrices={[GRADES[0]]:0};");
    ui.window.MFCloud.getPaymentDashboard=async()=>({rows:[],totals:{},courses:{}});
    ui.window.MFCloud.saveCoursePricesAdmin=async()=>{calls++;throw Error('offline');};
    ui.window.renderPayments();await tick(10);
    const input=ui.document.querySelector('[data-course-price]');
    input.value='-5';await ui.window.saveCoursePrices();assert.equal(calls,0);
    input.value='0';ui.document.querySelector('[data-course-free]').checked=true;
    await ui.window.saveCoursePrices();assert.equal(calls,1);assert.equal(input.value,'0');
    assert.match(ui.document.getElementById('coursePriceSavedState').textContent,/تعذر/);
  }finally{ui.close();}
});

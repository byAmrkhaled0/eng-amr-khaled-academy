'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {resolvePaymentPeriod}=require('../functions/lib/payment-period');
const {resolvePaymentState,canCollectPayment}=require('../functions/payment-domain');
const {canonicalAcademicLabel,sameAcademicValue}=require('../functions/lib/academic-targeting');
const {buildPaymentDashboard}=require('../functions/lib/payment-dashboard');
const grade='تانية ثانوي بكالوريا',alias='تانيه ثانوي عام',price={state:'priced',amount:500};
const row={id:'legacy-random-id',studentCode:'ST123456',course:alias,academicYear:'2026/2027',month:'ديسمبر',expectedAmount:500,paidAmount:200,remainingAmount:300,status:'partial',transactionCount:1};
const resolve=rows=>resolvePaymentPeriod(rows,grade,sameAcademicValue,price);
function dashboard(rows){return buildPaymentDashboard({students:[{studentCode:row.studentCode,grade}],summaries:rows,todayTransactions:[],prices:{[grade]:500},canonical:canonicalAcademicLabel,filters:{month:row.month,academicYear:row.academicYear,grade:'all',status:'all'}});}
test('equivalent Arabic course resolves the original noncanonical document',()=>{
  const result=resolve([row]);assert.equal(result.record.id,row.id);
  assert.deepEqual(result.state,{expectedAmount:500,paidAmount:200,remainingAmount:300,status:'partial'});
  assert.equal(dashboard([row]).rows.length,1);assert.equal(dashboard([row]).rows[0].remaining,300);
});
test('duplicate aliases and unknown or truncated identity block collection without merging',()=>{
  for(const rows of [[row,{...row,id:'canonical',course:grade}],[row,{...row,id:'unknown',course:''}],[row,{__periodTruncated:true}]]){
    const before=JSON.stringify(rows),result=resolve(rows);
    assert.equal(result.state.status,'review');assert.equal(result.record,null);
    assert.equal(canCollectPayment(result.state),false);assert.equal(JSON.stringify(rows),before);
    assert.equal(dashboard(rows.filter(r=>!r.__periodTruncated).concat(rows.some(r=>r.__periodTruncated)?[{...row,__periodTruncated:true}]:[])).rows[0].status,'review');
  }
});
test('inconsistent historical balances fail closed and are never recalculated',()=>{
  for(const changes of [{remainingAmount:50},{remainingAmount:-1},{paidAmount:600},{remainingAmount:'bad'}]){
    const input={...row,...changes},before=JSON.stringify(input);
    const state=resolve([input]).state;
    assert.equal(state.status,'review');assert.equal(state.remainingAmount,null);
    assert.equal(canCollectPayment(state),false);assert.equal(JSON.stringify(input),before);
    assert.equal(dashboard([input]).totals.remaining,null);
  }
});
test('a nonzero historical balance without an expected amount requires review',()=>{
  const state=resolvePaymentState({expectedAmount:0,paidAmount:0,remainingAmount:50,status:'unpaid'},500);
  assert.equal(state.status,'review');assert.equal(canCollectPayment(state),false);
});
test('valid historical exemptions, partials and unlocked zero placeholders remain distinct',()=>{
  assert.equal(resolve([{...row,expectedAmount:0,paidAmount:0,remainingAmount:0,status:'exempt'}]).state.status,'exempt');
  assert.equal(resolve([row]).state.remainingAmount,300);
  assert.equal(resolvePaymentState({expectedAmount:0,paidAmount:0,status:'unpaid'},500).remainingAmount,500);
  assert.equal(resolvePaymentState({expectedAmount:500,paidAmount:500,remainingAmount:0,status:'paid'},500).status,'paid');
});
test('different courses do not collide within the same month',()=>{
  assert.equal(resolve([row,{...row,id:'other',course:'أساسيات برمجة'}]).record.id,row.id);
});

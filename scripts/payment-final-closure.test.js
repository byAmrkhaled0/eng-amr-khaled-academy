'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {buildPaymentDashboard}=require('../functions/lib/payment-dashboard');
const {canonicalAcademicLabel}=require('../functions/lib/academic-targeting');
const grade='تانية ثانوي بكالوريا',alias='تانيه ثانوي عام';
const base={id:'ledger',studentCode:'ST1',course:alias,academicYear:'2026/2027',month:'ديسمبر',expectedAmount:500,paidAmount:200,remainingAmount:50,status:'partial',transactionCount:1};
const receipt={id:'receipt',studentCode:'ST1',course:grade,academicYear:base.academicYear,month:base.month,status:'active',amount:200};
function dashboard(summaries,periodTransactions=[],todayTransactions=[]){
 return buildPaymentDashboard({students:[{studentCode:'ST1',grade}],summaries,periodTransactions,todayTransactions,prices:{[grade]:500},canonical:canonicalAcademicLabel,filters:{month:base.month,academicYear:base.academicYear,grade:'all',status:'all'}});
}
test('review preserves verified receipts without inventing totals or balances',()=>{
 const r=dashboard([base],[receipt,receipt],[receipt,receipt]);
 assert.equal(r.rows[0].status,'review');assert.equal(r.rows[0].remaining,null);
 assert.equal(r.totals.incomplete,true);assert.equal(r.totals.reviewCount,1);
 for(const k of ['expected','collected','remaining'])assert.equal(r.totals[k],null);
 assert.equal(r.totals.knownCollected,200);assert.equal(r.totals.today,200);
 assert.equal(Object.values(r.courses)[0].knownPaid,200);
});
test('cancelled, unrelated and invalid receipts cannot inflate a known subtotal',()=>{
 const r=dashboard([base],[receipt,{...receipt,id:'cancelled',status:'cancelled',amount:90},{...receipt,id:'other',studentCode:'ST2',amount:80},{...receipt,id:'bad',amount:-1}],[{...receipt,id:'bad',amount:-1}]);
 assert.equal(r.totals.knownCollected,200);assert.equal(r.totals.today,null);
 assert.equal(r.totals.receiptReviewCount,1);
});
test('valid ledger totals remain backward compatible and do not double count receipts',()=>{
 const r=dashboard([{...base,remainingAmount:300}],[receipt],[receipt]);
 assert.equal(r.totals.collected,200);assert.equal(r.totals.remaining,300);assert.equal(r.totals.today,200);
 assert.equal(r.totals.incomplete,undefined);
});
test('ambiguous aliases preserve independent receipts without merging ledgers',()=>{
 const r=dashboard([base,{...base,id:'other',course:grade}],[receipt]);
 assert.equal(r.totals.reviewCount,1);assert.equal(r.totals.knownCollected,200);
 assert.equal(r.totals.remaining,null);
});

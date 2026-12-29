'use strict';
const {resolvePricedPaymentState}=require('../payment-domain');
const {resolveCoursePrice}=require('./course-pricing');

// Match the same current-course monthly summary and configured price as the
// payment dashboard. A student record's legacy "paid" flag is not a ledger.
function searchPaymentStatus(student,summary,prices,canonical=value=>value,modes={}){
  const price=resolveCoursePrice(prices,modes,student.grade,(a,b)=>canonical(a)===canonical(b));
  return resolvePricedPaymentState(summary,price).status;
}
function matchesPaymentFilter(status,filter){
  if(filter==='paid')return status==='paid';
  if(filter==='unpaid')return status==='unpaid'||status==='partial';
  if(filter==='partial')return status==='partial';
  return true;
}
module.exports={searchPaymentStatus,matchesPaymentFilter};

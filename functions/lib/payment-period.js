'use strict';
// Resolve a logical month without changing any legacy document or its ID.
const {resolvePricedPaymentState}=require('../payment-domain');
function review(reason){return {status:'review',reason,expectedAmount:null,paidAmount:null,remainingAmount:null};}
function resolvePaymentPeriod(rows,course,same,price){
  if(rows.some(r=>r.__periodTruncated))return {state:review('incomplete-period'),record:null};
  const unknown=rows.filter(r=>!String(r.course||'').trim());
  const matches=rows.filter(r=>r.course&&same(r.course,course));
  if(unknown.length||matches.length>1)return {state:review('ambiguous-period'),record:null};
  const record=matches[0]||null;
  return {state:resolvePricedPaymentState(record,price),record};
}
function periodQuery(db,studentCode,year,month){
  return db.collection('monthly_payments').where('studentCode','==',studentCode)
    .where('academicYear','==',year).where('month','==',month).limit(101);
}
function periodDocuments(snapshot){
  const rows=snapshot.docs.map(d=>({...d.data(),id:d.id}));
  if(snapshot.size>=101)rows.push({__periodTruncated:true});
  return rows;
}
module.exports={resolvePaymentPeriod,periodQuery,periodDocuments,review};

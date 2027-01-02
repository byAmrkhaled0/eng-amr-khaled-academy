'use strict';
const {resolveCoursePrice,hasLockedPayment}=require('./course-pricing');
const {resolvePaymentPeriod,periodQuery,periodDocuments}=require('./payment-period');
async function paymentRows({db,students,year,month,periodId,canonical}){
  if(!students.length)return [];
  const settings=await db.collection('settings').doc('platform').get();
  const prices=settings.data()?.coursePrices||{},modes=settings.data()?.coursePriceModes;
  const same=(a,b)=>canonical(a)===canonical(b),rows=[];
  // Bound parallel queries while retaining all legacy document IDs.
  for(let i=0;i<students.length;i+=12){
    const batch=await Promise.all(students.slice(i,i+12).map(async student=>{
      const code=String(student.studentCode||student.code||student.id);
      const docs=periodDocuments(await periodQuery(db,code,year,month).get());
      const price=resolveCoursePrice(prices,modes,student.grade,same);
      const {state,record}=resolvePaymentPeriod(docs,student.grade,same,price);
      return {studentCode:code,status:state.status,expected:state.expectedAmount,paid:state.paidAmount,
        remaining:state.remainingAmount,priceConfigured:state.status!=='review'&&(state.expectedAmount>0||price.state==='free'),
        priceState:state.status==='review'?state.reason:hasLockedPayment(record)?'historical-locked':price.state};
    }));
    rows.push(...batch);
  }
  return rows;
}
module.exports={paymentRows};

'use strict';
const {money}=require('../payment-domain');
const {resolveCoursePrice,hasLockedPayment}=require('./course-pricing');
const {resolvePaymentPeriod}=require('./payment-period');
function buildPaymentDashboard({students,summaries,todayTransactions,periodTransactions=[],prices,modes={},filters,canonical=value=>value}){
  const code=row=>String(row.studentCode||row.code||row.id||'');
  const same=(a,b)=>Boolean(a&&b&&canonical(a)===canonical(b));
  const query=String(filters.query||'').trim().toLocaleLowerCase('ar');
  const eligible=students.filter(s=>s.active!==false&&(filters.grade==='all'||same(s.grade,filters.grade))&&
    (!query||`${s.studentName||s.name} ${code(s)}`.toLocaleLowerCase('ar').includes(query)));
  function makeRow(student,periodRows,course,month,academicYear){
    const price=resolveCoursePrice(prices,modes,course,same);
    const {state,record}=resolvePaymentPeriod(periodRows,course,same,price);
    const priceState=state.status==='review'?state.reason:hasLockedPayment(record)?'historical-locked':price.state;
    return {key:`${code(student)}|${academicYear}|${month}|${canonical(course)}`,
      student:{studentCode:code(student),name:student.studentName||student.name||'',grade:student.grade,group:student.group||''},
      summary:record,course,month,academicYear,expected:state.expectedAmount,paid:state.paidAmount,
      remaining:state.remainingAmount,status:state.status,priceState,
      priceConfigured:state.status!=='review'&&(state.expectedAmount>0||priceState==='free'||['exempt','free'].includes(state.status))};
  }
  const rows=[],byStudent=new Map();
  for(const row of summaries){
    const key=String(row.studentCode);
    if(!byStudent.has(key))byStudent.set(key,[]);
    byStudent.get(key).push(row);
  }
  for(const student of eligible){
    const own=byStudent.get(code(student))||[];
    const periods=new Map();
    for(const row of own){
      if(filters.month!=='all'&&row.month!==filters.month||filters.academicYear!=='all'&&row.academicYear!==filters.academicYear)continue;
      const key=JSON.stringify([row.academicYear,row.month]);
      if(!periods.has(key))periods.set(key,[]);
      periods.get(key).push(row);
    }
    if(filters.month!=='all'&&filters.academicYear!=='all'){
      const key=JSON.stringify([filters.academicYear,filters.month]);
      if(!periods.has(key))periods.set(key,[]);
    }
    for(const [key,items] of periods){
      const [year,month]=JSON.parse(key),courses=new Map();
      if(filters.month!=='all'&&filters.academicYear!=='all')courses.set(canonical(student.grade),student.grade);
      for(const row of items){const course=row.course||student.grade;courses.set(canonical(course),course);}
      for(const course of courses.values())rows.push(makeRow(student,items,course,month,year));
    }
  }
  const visible=rows.filter(r=>filters.status==='all'||r.status===filters.status).sort((a,b)=>a.key.localeCompare(b.key,'en'));
  // Receipts are independent evidence of cash received, even if a ledger
  // summary needs review. Never infer an unknown balance from a receipt.
  const rowKey=(code,year,month,course)=>JSON.stringify([String(code),year,month,canonical(course)]);
  const byKey=new Map(visible.map(r=>[rowKey(r.student.studentCode,r.academicYear,r.month,r.course||r.summary?.course||r.student.grade),r]));
  const receiptAmount=t=>typeof t.amount==='number'&&Number.isFinite(t.amount)&&t.amount>0?money(t.amount):null;
  const receiptKey=t=>rowKey(t.studentCode,t.academicYear,t.month,t.course);
  const totals={expected:0,collected:0,remaining:0,paid:0,partial:0,unpaid:0,today:0,
    reviewCount:0,unknownCount:0,receiptReviewCount:0,incomplete:false,knownExpected:0,knownRemaining:0,knownCollected:0};
  const courses={};
  for(const row of visible){
    totals[row.status]=(totals[row.status]||0)+1;
    const course=canonical(row.course||row.summary?.course||row.student.grade);
    const group=courses[course]||(courses[course]={expected:0,paid:0,students:0,reviewCount:0,knownPaid:0,knownExpected:0});
    group.students++;
    const unknown=row.status==='review'||!row.priceConfigured;
    if(unknown){
      totals.incomplete=true;totals.unknownCount++;
      if(row.status==='review'){totals.reviewCount++;group.reviewCount++;}
      group.incomplete=true;
      continue;
    }
    totals.knownExpected+=row.expected;totals.knownRemaining+=row.remaining;totals.knownCollected+=row.paid;
    group.knownExpected+=row.expected;group.knownPaid+=row.paid;
  }
  const seen=new Set(),invalidReceipts=new Set();
  const invalidReceipt=t=>{const key=t.id||JSON.stringify([t.studentCode,t.academicYear,t.month,t.course,t.amount,t.paymentDate]);if(!invalidReceipts.has(key)){invalidReceipts.add(key);totals.receiptReviewCount++;}};
  for(const receipt of periodTransactions){
    if(receipt.status!=='active')continue;
    const row=byKey.get(receiptKey(receipt));if(!row||row.status!=='review')continue;
    if(receipt.id&&seen.has(receipt.id))continue;
    if(receipt.id)seen.add(receipt.id);
    const amount=receiptAmount(receipt);
    if(amount===null){invalidReceipt(receipt);continue;}
    totals.knownCollected+=amount;
    const group=courses[canonical(row.course||row.summary?.course||row.student.grade)];if(group)group.knownPaid+=amount;
  }
  const todaySeen=new Set();
  for(const receipt of todayTransactions){
    if(receipt.status!=='active'||!byKey.has(receiptKey(receipt)))continue;
    if(receipt.id&&todaySeen.has(receipt.id))continue;
    if(receipt.id)todaySeen.add(receipt.id);
    const amount=receiptAmount(receipt);
    if(amount===null){invalidReceipt(receipt);totals.today=null;continue;}
    if(totals.today!==null)totals.today+=amount;
  }
  if(totals.receiptReviewCount)totals.incomplete=true;
  for(const field of ['knownExpected','knownRemaining','knownCollected'])totals[field]=money(totals[field]);
  if(totals.today!==null)totals.today=money(totals.today);
  totals.expected=totals.incomplete?null:totals.knownExpected;
  totals.remaining=totals.incomplete?null:totals.knownRemaining;
  totals.collected=totals.incomplete?null:totals.knownCollected;
  for(const group of Object.values(courses)){
    group.knownPaid=money(group.knownPaid);group.knownExpected=money(group.knownExpected);
    group.expected=group.incomplete?null:group.knownExpected;
    group.paid=group.incomplete?null:group.knownPaid;
  }
  if(!totals.incomplete){
    for(const field of ['reviewCount','unknownCount','receiptReviewCount','incomplete','knownExpected','knownRemaining','knownCollected'])delete totals[field];
    for(const group of Object.values(courses))for(const field of ['reviewCount','knownPaid','knownExpected','incomplete'])delete group[field];
  }
  return {rows:visible,totals,courses,totalRows:visible.length};
}
module.exports={buildPaymentDashboard};

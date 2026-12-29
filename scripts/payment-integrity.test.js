'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const path=require('node:path'),root=path.resolve(__dirname,'..');
const {resolvePaymentPeriod}=require('../functions/lib/payment-period');
const domain=require('../functions/payment-domain');
const {resolveCoursePrice,hasLockedPayment}=require('../functions/lib/course-pricing');
const {canonicalAcademicLabel,sameAcademicValue}=require('../functions/lib/academic-targeting');
function extract(file,start,end){
  const source=fs.readFileSync(path.join(root,file),'utf8'),a=source.indexOf(start),b=source.indexOf(end,a+start.length);
  assert.ok(a>=0&&b>a,'function boundaries');return source.slice(a,b);
}
function portal(data,records){
  const context={resolvePaymentPeriod,...domain,resolveCoursePrice,hasLockedPayment,canonicalAcademicLabel,sameAcademicValue,
    cairoDateKey:()=> '2026-12-28',periodFromMonthKey:()=>({academicYear:'2026/2027',monthName:'ديسمبر'}),
    normalizeUnifiedResults:()=>({}),homeworkMetrics:()=>({}),configurableOverallAverage:()=>({}),
    apiMetadata:()=>({}),text:v=>String(v??''),publicHomeworkProjection:r=>r,
    publicAssignmentPayload:r=>r,publicMotivationTransaction:(_,r)=>r};
  return vm.runInNewContext(extract('functions/index.js','function portalResponse(','function requireApprovedStudent(')+';portalResponse',context)(data,[],records);
}
test('ordinary settings writes never carry pricing fields, including full sync',()=>{
  const fn=vm.runInNewContext(extract('assets/firebase-sync.js','function generalSettingsForWrite(','async function syncPayloadToCollections(')+';generalSettingsForWrite');
  const input={coursePrices:{course:0},coursePriceModes:{course:'free'},academicYear:'2026/2027'};
  const result=fn(input);
  assert.equal('coursePrices' in result,false);assert.equal('coursePriceModes' in result,false);
  assert.equal(result.academicYear,input.academicYear);assert.equal(input.coursePrices.course,0);
});
test('portal preserves locked zero and explicit historical exemptions',()=>{
  const grade='تانية ثانوي بكالوريا',base={studentCode:'ST123456',grade};
  const row={academicYear:'2026/2027',month:'ديسمبر',course:grade,expectedAmount:0,paidAmount:0,financialLocked:true};
  const records={platformSettings:{coursePrices:{[grade]:500}},monthlyPayments:[row]};
  const locked=portal(base,records).paymentAccountState;
  assert.equal(locked.expectedAmount,0);
  const exempt=portal(base,{...records,monthlyPayments:[{...row,status:'exempt'}]});
  assert.equal(exempt.paymentAccountState.status,'exempt');assert.equal(exempt.monthlyPayments[0].status,'exempt');
});
test('portal and dashboard agree on unlocked zero, partial and settled amounts',()=>{
  const grade='تانية ثانوي بكالوريا',base={studentCode:'ST123456',grade};
  const {buildPaymentDashboard}=require('../functions/lib/payment-dashboard');
  for(const [paid,expected,status] of [[0,500,'unpaid'],[200,300,'partial'],[500,500,'paid']]){
    const row={studentCode:base.studentCode,academicYear:'2026/2027',month:'ديسمبر',course:grade,expectedAmount:expected,paidAmount:paid};
    const prices={[grade]:500},records={platformSettings:{coursePrices:prices},monthlyPayments:[row]};
    const account=portal(base,records).paymentAccountState;
    const dashboard=buildPaymentDashboard({students:[base],summaries:[row],todayTransactions:[],prices,canonical:canonicalAcademicLabel,filters:{month:'ديسمبر',academicYear:'2026/2027',grade:'all',status:'all'}}).rows[0];
    assert.equal(account.expectedAmount,dashboard.expected);assert.equal(account.status,status);
    assert.equal(account.remainingAmount,dashboard.remaining);
  }
});
test('new price editor fails closed against a rollback backend without the callable',async()=>{
  const {createAdminDOM,tick}=require('./testing/admin-dom'),ui=await createAdminDOM();
  let ordinaryWrites=0;
  try{
    ui.run("adminData.settings.coursePrices={[GRADES[0]]:0};");
    ui.window.MFCloud.getPaymentDashboard=async()=>({rows:[],totals:{},courses:{}});
    ui.window.MFCloud.saveSettings=ui.window.MFCloud.saveSiteData=async()=>{ordinaryWrites++;};
    delete ui.window.MFCloud.saveCoursePricesAdmin;
    ui.window.renderPayments();await tick(10);
    const input=ui.document.querySelector('[data-course-price]');input.value='500';
    await ui.window.saveCoursePrices();
    assert.equal(ordinaryWrites,0);assert.equal(input.value,'500');
    assert.match(ui.document.getElementById('coursePriceSavedState').textContent,/تعذر/);
  }finally{ui.close();}
});
test('explicit free, exempt, settled and ambiguous partial records cannot be collected',()=>{
  for(const row of [{status:'exempt',expectedAmount:0},{status:'free',expectedAmount:0},
    {status:'paid',expectedAmount:500,paidAmount:0},{status:'partial',expectedAmount:500,paidAmount:0},
    {financialLocked:true,expectedAmount:0}]){
    const state=domain.resolvePaymentState(row,500);
    assert.equal(domain.canCollectPayment(state),false);
  }
  assert.equal(domain.resolvePricedPaymentState(null,{state:'free',amount:0}).status,'free');
  assert.equal(domain.resolvePricedPaymentState({financialLocked:true,expectedAmount:0},{state:'free',amount:0}).status,'unpaid');
});

test('portal refuses to infer pricing when the legacy payment read fails',async()=>{
  const empty={docs:[],exists:false,data:()=>({})};
  const db={collection(name){
    const query={where(){return this;},orderBy(){return {limit(){return {get:async()=>empty};}};},
      limit(){return {get:async()=>{if(name==='monthly_payments')throw Error('ledger unavailable');return empty;}};},
      doc(){return {get:async()=>empty};},get:async()=>empty};
    return query;
  }};
  const load=vm.runInNewContext(extract('functions/index.js','async function studentRecords(','function publicSchedule(')+';studentRecords',{
    db,normalizeCode:v=>v,assignmentsForStudent:async()=>[],materialsForStudent:async()=>[]
  });
  await assert.rejects(load('ST123456',{}),/ledger unavailable/);
});

test('a bounded history uses the exact current period without hiding a conflict',()=>{
  const grade='تانية ثانوي بكالوريا',base={studentCode:'ST123456',grade};
  const row={academicYear:'2026/2027',month:'ديسمبر',course:grade,expectedAmount:500,paidAmount:200,remainingAmount:300,status:'partial'};
  const records={platformSettings:{coursePrices:{[grade]:500}},monthlyPayments:[row,{__periodTruncated:true}],currentPaymentPeriod:[row]};
  assert.equal(portal(base,records).paymentAccountState.remainingAmount,300);
  const conflict=portal(base,{...records,currentPaymentPeriod:[row,{...row,course:'تانيه ثانوي عام'}]});
  assert.equal(conflict.paymentAccountState.status,'review');
});

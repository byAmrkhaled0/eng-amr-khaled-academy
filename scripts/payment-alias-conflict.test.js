'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const academic=require('../functions/lib/academic-targeting');
const {coursePriceSnapshot,parseCoursePrice}=require('../functions/lib/course-pricing');
const app=fs.readFileSync(path.join(root,'assets/app.js'),'utf8');
const client=vm.runInNewContext(app.slice(app.indexOf('function toEnglishDigits('),app.indexOf('function phoneDigits('))+
  '\n;({canonicalAcademicKey,canonicalAcademicLabel,sameAcademicValueClient})',{GRADES:academic.ACADEMIC_GRADES});
const aliases=[
 'أولى ثانوي بكالوريا','أولى ثانوي برمجة','اولى ثانوي برمجه','أولى ثانوي',
 'تانية ثانوي بكالوريا','تانيه ثانوي بكالوريا','ثانية ثانوي بكالوريا','ثانيه ثانوي بكالوريا',
 'تانية ثانوي عام','تانيه ثانوي عام','ثانية ثانوي عام','ثانيه ثانوي عام',
 'تانية ثانوي','تانيه ثانوي','ثانية ثانوي','ثانيه ثانوي',
 'أساسيات برمجة','اساسيات برمجه','أساسيات Python','اساسيات بايثون',
 'تطبيقات ومراجعة','تطبيقات و مراجعة','مبتدئين برمجة','مبتدئين برمجه','مبتدئين',
 '  مُبتدئين برمجة  ','أساسيات برمجة  ','غير معروف',''
];
for(const alias of aliases)test('academic parity: '+alias,()=>{
 assert.equal(client.canonicalAcademicKey(alias),academic.normalizeAcademicValue(alias));
 assert.equal(client.canonicalAcademicKey(client.canonicalAcademicKey(alias)),academic.normalizeAcademicValue(alias));
 if(academic.isSupportedAcademicGrade(alias))assert.equal(client.canonicalAcademicLabel(alias),academic.canonicalAcademicLabel(alias));
});
function makeCallable(initial){
 let settings=structuredClone(initial),audits=0,chain=Promise.resolve();
 const source=fs.readFileSync(path.join(root,'functions/index.js'),'utf8');
 const handler=source.slice(source.indexOf('exports.saveCoursePricesAdmin ='),source.indexOf('exports.getPaymentDashboard ='));
 class HttpsError extends Error{constructor(code,message){super(message);this.code=code;}}
 const db={collection:n=>({doc:id=>({n,id})}),doc:id=>({n:'system',id}),runTransaction:fn=>{
   const run=chain.then(async()=>{const draft=structuredClone(settings);let count=0;
     const tx={get:async()=>({exists:true,data:()=>draft}),update:(ref,v)=>Object.assign(draft,v),set:(ref,v)=>{if(ref.n==='activityLog')count++;}};
     await fn(tx);settings=draft;audits+=count;
   });chain=run.catch(()=>{});return run;
 }};
 const context={exports:{},onCall:(_,fn)=>fn,CALLABLE_OPTIONS:{},HttpsError,db,FieldValue:{serverTimestamp:()=>0,increment:()=>1},
   requireStaff:async r=>{if(!r.auth?.admin)throw new HttpsError('permission-denied','denied');return {uid:'synthetic'};},
   ...academic,parseCoursePrice,coursePriceSnapshot,paymentAudit:()=>({}),invalidatePaymentDashboardCache:()=>{}};
 vm.runInNewContext(handler,context);
 return {call:(changes,admin=true)=>context.exports.saveCoursePricesAdmin({data:{changes},auth:{admin}}),
   state:()=>structuredClone(settings),audits:()=>audits};
}
function snapshot(prices,modes,course){return coursePriceSnapshot(prices,modes,course,client.sameAcademicValueClient);}
const course='أساسيات برمجة',legacy='مبتدئين برمجة';
test('legacy zero to 500 uses the actual callable snapshot contract',async()=>{
 const prices={[legacy]:0},modes={},service=makeCallable({coursePrices:prices,coursePriceModes:modes,ledger:[{expectedAmount:0,exempt:true}]});
 const expected=snapshot(prices,modes,course);
 await service.call([{course,amount:500,free:false,expected}]);
 assert.equal(service.state().coursePrices[course],500);assert.equal(service.audits(),1);
 assert.deepEqual(service.state().ledger,[{expectedAmount:0,exempt:true}]);
});
test('stale and concurrent edits, unauthorized calls and lost acknowledgements cannot overwrite',async()=>{
 const prices={[legacy]:0},modes={},service=makeCallable({coursePrices:prices,coursePriceModes:modes});
 const expected=snapshot(prices,modes,course);
 await assert.rejects(service.call([{course,amount:500,free:false,expected}],false),e=>e.code==='permission-denied');
 const both=await Promise.allSettled([500,700].map(amount=>service.call([{course,amount,free:false,expected}])));
 assert.equal(both.filter(x=>x.status==='fulfilled').length,1);
 assert.equal(both.find(x=>x.status==='rejected').reason.code,'aborted');
 await assert.rejects(service.call([{course,amount:500,free:false,expected}]),e=>e.code==='aborted');
 assert.equal(service.audits(),1);
});
const {createAdminDOM,tick}=require('./testing/admin-dom');
async function priceUi(){
 const ui=await createAdminDOM();
 ui.run(`adminData.settings.coursePrices={${JSON.stringify(legacy)}:0};adminData.settings.coursePriceModes={};`);
 ui.window.MFCloud.getPaymentDashboard=async()=>({rows:[],totals:{},courses:{}});
 ui.window.renderPayments();await tick(20);
 const input=[...ui.document.querySelectorAll('[data-course-price]')].find(x=>x.dataset.coursePrice===course);
 assert.ok(input);input.value='500';return {ui,input};
}
test('conflict refreshes server prices and requires explicit review before rebasing the retained input',async()=>{
 const {ui,input}=await priceUi();let calls=[],reads=0;
 try{
  ui.window.MFCloud.saveCoursePricesAdmin=async payload=>{calls.push(payload.changes);if(calls.length===1)throw Object.assign(Error('conflict'),{code:'functions/aborted'});return {coursePrices:{[course]:500},coursePriceModes:{}};};
  ui.window.MFCloud.getCoursePricesSnapshot=async()=>{reads++;return {coursePrices:{[legacy]:250},coursePriceModes:{}};};
  await ui.window.saveCoursePrices();assert.equal(reads,1);assert.equal(input.value,'500');
  await ui.window.saveCoursePrices();assert.equal(calls.length,1);
  const review=ui.document.getElementById('coursePriceReviewButton');assert.ok(review&&!review.hidden);
  const other=[...ui.document.querySelectorAll('[data-course-price]')].find(x=>x!==input);
  const original=other.value;other.value='123';
  review.click();await tick(10);assert.equal(input.value,'500');assert.equal(other.value,'123');other.value=original;
  await ui.window.saveCoursePrices();assert.equal(calls.length,2);
  assert.equal(calls[1][0].expected.prices[0][1],250);
 }finally{ui.close();}
});
test('explicit free and historical exemptions remain distinct from unconfirmed zero',async()=>{
 const prices={[legacy]:0},modes={},ledger=[{expectedAmount:0,paidAmount:0,status:'exempt',financialLocked:true}];
 const service=makeCallable({coursePrices:prices,coursePriceModes:modes,ledger});
 await assert.rejects(service.call([{course,amount:0,free:false,expected:snapshot(prices,modes,course)}]),e=>e.code==='invalid-argument');
 await service.call([{course,amount:0,free:true,expected:snapshot(prices,modes,course)}]);
 assert.equal(service.state().coursePriceModes[course],'free');assert.deepEqual(service.state().ledger,ledger);
});
test('lost acknowledgement and failed refresh do not silently rebase or repeat a write',async()=>{
 const {ui,input}=await priceUi();let writes=0,reads=0;
 try{
  ui.window.MFCloud.saveCoursePricesAdmin=async()=>{writes++;throw Object.assign(Error('timeout'),{code:'functions/deadline-exceeded'});};
  ui.window.MFCloud.getCoursePricesSnapshot=async()=>{reads++;if(reads===1)throw Error('offline');return {coursePrices:{[course]:500},coursePriceModes:{}};};
  await ui.window.saveCoursePrices();assert.equal(input.value,'500');assert.equal(writes,1);
  const review=ui.document.getElementById('coursePriceReviewButton');assert.ok(review);
  await ui.window.saveCoursePrices();assert.equal(writes,1);
  review.click();await tick(10);assert.equal(reads,2);
  review.click();await tick(10);await ui.window.saveCoursePrices();assert.equal(writes,1);
 }finally{ui.close();}
});

test('review displays every changed server price before any course can be rebased',async()=>{
 const {ui,input}=await priceUi(),otherCourse=ui.run('GRADES[0]');
 try{
  // Start with B=100 in the editor, then simulate a concurrent server update to 700.
  ui.run(`adminData.settings.coursePrices[${JSON.stringify(otherCourse)}]=100; renderPayments();`);
  const field=course=>[...ui.document.querySelectorAll('[data-course-price]')].find(x=>x.dataset.coursePrice===course);
  field(course).value='500';
  let calls=[];
  ui.window.MFCloud.saveCoursePricesAdmin=async payload=>{
   calls.push(JSON.parse(JSON.stringify(payload.changes)));
   if(calls.length===1)throw Object.assign(Error('conflict'),{code:'functions/aborted'});
   return {coursePrices:{[course]:500,[otherCourse]:123},coursePriceModes:{}};
  };
  ui.window.MFCloud.getCoursePricesSnapshot=async()=>({coursePrices:{[legacy]:250,[otherCourse]:700},coursePriceModes:{}});
  await ui.window.saveCoursePrices();
  const review=ui.document.getElementById('coursePriceReviewButton');
  const displayed=ui.document.getElementById('coursePriceReviewDetails')?.textContent||ui.document.getElementById('coursePriceSavedState').textContent;
  field(otherCourse).value='123';
  review.click();await tick(10);
  await ui.window.saveCoursePrices();
  assert.ok(displayed.includes(otherCourse)&&displayed.includes('700'),'B=700 must be shown before confirmation');
  assert.equal(field(otherCourse).value,'123');
  assert.equal(calls[1].find(x=>x.course===otherCourse).expected.prices[0][1],700);
 }finally{ui.close();}
});

test('confirmation uses the displayed snapshot even if settings change during review',async()=>{
 const {ui}=await priceUi(),otherCourse=ui.run('GRADES[0]');
 try{
  let calls=[];
  ui.window.MFCloud.saveCoursePricesAdmin=async payload=>{
   calls.push(JSON.parse(JSON.stringify(payload.changes)));
   if(calls.length===1)throw Object.assign(Error('conflict'),{code:'functions/aborted'});
   return {coursePrices:{[course]:500},coursePriceModes:{}};
  };
  ui.window.MFCloud.getCoursePricesSnapshot=async()=>({coursePrices:{[legacy]:250,[otherCourse]:700},coursePriceModes:{}});
  await ui.window.saveCoursePrices();
  ui.run(`adminData.settings.coursePrices[${JSON.stringify(otherCourse)}]=900;`);
  const field=[...ui.document.querySelectorAll('[data-course-price]')].find(x=>x.dataset.coursePrice===otherCourse);
  field.value='123';
  ui.document.getElementById('coursePriceReviewButton').click();await tick(10);
  await ui.window.saveCoursePrices();
  assert.equal(calls[1].find(x=>x.course===otherCourse).expected.prices[0][1],700);
 }finally{ui.close();}
});

test('an unreviewed course keeps its original CAS snapshot even if live settings change',async()=>{
 const {ui}=await priceUi(),otherCourse=ui.run('GRADES[0]');
 try{
  ui.run(`adminData.settings.coursePrices[${JSON.stringify(otherCourse)}]=100; renderPayments();`);
  const field=course=>[...ui.document.querySelectorAll('[data-course-price]')].find(x=>x.dataset.coursePrice===course);
  field(course).value='500';
  const calls=[];
  ui.window.MFCloud.saveCoursePricesAdmin=async payload=>{
   calls.push(JSON.parse(JSON.stringify(payload.changes)));
   if(calls.length===1)throw Object.assign(Error('conflict'),{code:'functions/aborted'});
   throw Object.assign(Error('stale'),{code:'functions/aborted'});
  };
  ui.window.MFCloud.getCoursePricesSnapshot=async()=>({coursePrices:{[legacy]:250,[otherCourse]:100},coursePriceModes:{}});
  await ui.window.saveCoursePrices();
  const details=ui.document.getElementById('coursePriceReviewDetails');
  assert.ok(!details.textContent.includes(otherCourse));
  ui.run(`adminData.settings.coursePrices[${JSON.stringify(otherCourse)}]=700;`);
  field(otherCourse).value='123';
  ui.window.confirm=()=>false;
  ui.document.getElementById('coursePriceReviewButton').click();await tick(10);
  await ui.window.saveCoursePrices();assert.equal(calls.length,1);
  ui.window.confirm=()=>true;
  ui.document.getElementById('coursePriceReviewButton').click();await tick(10);
  await ui.window.saveCoursePrices();
  assert.equal(field(otherCourse).value,'123');
  assert.equal(calls[1].find(x=>x.course===otherCourse).expected.prices[0][1],100);
 }finally{ui.close();}
});

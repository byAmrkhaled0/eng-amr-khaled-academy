'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const image=require('../functions/lib/lesson-summary-image');
const roster=require('../assets/admin-roster-state');
const records=require('../assets/student-grade-records');
const {createAdminDOM}=require('./testing/admin-dom');

test('only lecture records can use summary images, including legacy lecture materials',()=>{
  assert.equal(image.isSummaryTarget('lectures',{}),true);
  for(const data of [{lectureCategory:'theory'},{materialType:'practical'},{resourceType:'practical-lecture'}])
    assert.equal(image.isSummaryTarget('materials',data),true);
  for(const collection of ['assignments','exams','question_banks'])
    assert.equal(image.isSummaryTarget(collection,{summaryImagePath:'legacy'}),false);
  assert.equal(image.isSummaryTarget('materials',{resourceType:'question-bank'}),false);
});

test('late student projections preserve loaded academic records and reconcile in-flight changes',()=>{
  const previous={studentCode:'123456',gradeRecordsLoaded:true,attendance:[{id:'a'}],grades:[{id:'g'}],
    homeworks:[{id:'h'}],recitations:[{id:'r'}],examAttempts:[{id:'e'}]};
  const merged=roster.mergeStudentRecord(previous,{studentCode:'123456',name:'updated',attendance:[],grades:[],homeworks:[],gradeRecordsLoaded:false});
  for(const field of roster.academicFields)assert.deepEqual(merged[field],previous[field]);
  assert.equal(merged.gradeRecordsLoaded,true);assert.equal(merged.name,'updated');
  assert.deepEqual(roster.reconcileAcademic([{id:'a',score:9},{id:'new'}],[{id:'a',score:1},{id:'deleted'}],[{id:'a',score:1},{id:'deleted'}]),
    [{id:'a',score:9},{id:'new'}]);
  assert.deepEqual(roster.reconcileAcademic([{id:'a',score:1},{id:'b',score:9}],
    [{id:'a',score:5},{id:'b',score:2}],[{id:'a',score:1},{id:'b',score:2}]),
    [{id:'a',score:5},{id:'b',score:9}]);
});

test('activity reads are scoped, paginated and deduplicated across legacy fields',async()=>{
  const calls=[];
  const result=await records.loadActivity(['A','B'],async job=>{
    calls.push(job);if(job.collection==='recitations')return {rows:[],nextCursor:null};
    return job.cursor?{rows:[{id:'b'}]}:{rows:[{id:'a'}],nextCursor:'a'};
  });
  assert.deepEqual(result.attendance.map(r=>r.id).sort(),['a','b']);
  assert.ok(calls.every(job=>job.codes.join(',')==='A,B'));assert.equal(calls.length,5);
});

test('an older page arriving after a payment filter cannot replace filtered results',async()=>{
  const ui=await createAdminDOM();try{
    ui.window.MFCloud.getAdminCollectionPage=()=>new Promise(resolve=>{ui.window.finishPage=resolve;});
    ui.window.MFCloud.searchStudentsAdmin=async()=>({rows:[{studentCode:'111111',name:'مدفوع',paymentStatus:'paid',_paymentPeriod:ui.run('adminPaymentPeriodKey()')}],nextCursor:null});
    ui.window.goAdminSection('students');await ui.tick(100);
    const more=ui.document.getElementById('loadMoreStudentsV637'),pay=ui.document.getElementById('studentPayAdmin');
    assert.ok(more&&pay);more.click();await ui.tick(50);
    assert.equal(typeof ui.window.finishPage,'function',JSON.stringify(['studentSearchAdmin','studentGradeAdmin','studentPayAdmin','studentYearAdmin','studentTermAdmin'].map(id=>[id,ui.document.getElementById(id)?.value])));
    pay.value='paid';pay.dispatchEvent(new ui.window.Event('change',{bubbles:true}));await ui.tick(400);
    assert.equal(more.closest('.student-pagination-v637').hidden,true);
    ui.window.finishPage({rows:[{studentCode:'222222',name:'غير مدفوع'}],nextCursor:'next'});await ui.tick(50);
    assert.match(ui.document.getElementById('studentsTableBox').textContent,/مدفوع/);
    assert.doesNotMatch(ui.document.getElementById('studentsTableBox').textContent,/غير مدفوع/);
  }finally{ui.close();}
});

test('a live roster snapshot does not erase loaded student history',async()=>{
  const ui=await createAdminDOM();try{
    ui.run(`stopAdminLiveData();window.__tmAdminHydrating=false;currentSection='students';
      adminData.students=[{studentCode:'111111',gradeRecordsLoaded:true,attendance:[{id:'a'}],grades:[{id:'g'}],homeworks:[{id:'h'}],examAttempts:[{id:'e'}]}];
      window.MFCloud.subscribeToStudents=cb=>{window.snapshot=cb;return ()=>{}};`);
    ui.startLive('students');
    ui.window.snapshot([{studentCode:'111111',attendance:[],grades:[],homeworks:[],examAttempts:[],gradeRecordsLoaded:false}],[]);
    assert.equal(ui.run("['attendance','grades','homeworks','examAttempts'].every(f=>adminData.students[0][f].length===1)"),true);
  }finally{ui.close();}
});

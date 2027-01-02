'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const {JSDOM}=require('jsdom');
const root=process.env.TM_BASELINE_ROOT||path.join(__dirname,'..');
const {calculateMonthlyReport,dateKey,rowMatchesMonth,homeworkRowsForPeriod}=require(path.join(root,'functions/lib/monthly-report'));
const source=file=>fs.readFileSync(path.join(root,file),'utf8');
function reportFixture(monthKey,homeworks){
  const code=source('functions/index.js');
  const slice=(a,b)=>{const i=code.indexOf(a),j=code.indexOf(b,i);assert.ok(i>=0&&j>i);return code.slice(i,j);};
  const context={text:(v,n)=>String(v??'').slice(0,n),reportIso:v=>v?String(v):'',cairoDateKey:dateKey,rowMatchesMonth,homeworkRowsForPeriod,
    periodFromMonthKey:key=>({academicYear:'2026/2027',monthName:key}),leaderboardPeriod:()=>({monthKey:'2026-12'}),
    resolveCoursePrice:()=>({}),resolvePaymentPeriod:()=>({}),combinePaymentStates:()=>null,hasLockedPayment:()=>false,sameAcademicValue:()=>true};
  vm.runInNewContext(slice('function reportMonthForRow(','async function reportRowsByStudent(')+
    slice('function reportPublicRows(','async function loadStudentMonthlyReportSource(')+
    slice('function monthlyReportInput(','function reportAvailableMonths(')+';globalThis.run=monthlyReportInput;',context);
  const assignments=[{id:'hw',totalScore:20,publishAt:'2026-11-15',dueDate:'2026-11-30'}];
  const empty={sessions:[],transfers:[],attendance:[],grades:[],examAttempts:[],recitations:[],progress:[],materials:[],payments:[],motivation:[],exams:[]};
  const input=context.run({studentCode:'S1'},{...empty,assignments,homeworks},monthKey);
  return calculateMonthlyReport(input);
}
const submission={id:'sub',assignmentId:'hw',submittedAt:'2026-11-29T12:00:00Z',reviewedAt:'2026-12-02T12:00:00Z',score:15,maxScore:20,approved:true};

test('cross-month review credits the grade in December and completion in November exactly once',()=>{
  const november=reportFixture('2026-11',[submission]),december=reportFixture('2026-12',[submission]);
  assert.equal(november.homework.submittedRequired,1);
  assert.equal(november.homework.averageGrade,null);
  assert.equal(december.homework.submittedRequired,0);
  assert.equal(december.homework.averageGrade,75);
  assert.equal(december.homework.graded,1);
});
test('repeated review and duplicate query results cannot double-credit an assignment',()=>{
  const result=reportFixture('2026-12',[submission,{...submission},{...submission,id:'sub2',attemptNumber:2,score:18}]);
  assert.equal(result.homework.averageGrade,90);
  assert.equal(result.homework.graded,1);
});
test('forced classroom refresh reconciles the open roster and preserves other cards and focus',async()=>{
  const dom=new JSDOM('<div id="classroomRoot"><div id="classSessionWorkspace"></div></div>',{runScripts:'outside-only',url:'https://local.test/'});
  try{
    const w=dom.window,code=source('assets/v64-admin-operations.js');
    const cut=(a,b)=>{const i=code.indexOf(a),j=code.indexOf(b,i);assert.ok(i>=0&&j>i);return code.slice(i,j);};
    w.esc=v=>String(v??'');w.loading=()=>'';w.empty=()=>'';w.hydrateIcons=()=>{};w.aToast=()=>{};w.adminActionErrorMessage=e=>e.message;
    w.renderActionAttrs=()=>'';
    w.eval('let activeSession=null;const today=()=>"2026-12-29";const dailyPanel=()=>"";'+
      cut('  let classroomData=','  window.refreshOperations=')+
      cut('  let sessionLoadVersion=','  function downloadCsv'));
    let rows=[{studentCode:'S1',studentName:'One'},{studentCode:'S2',studentName:'Two'}],reads=0;
    w.MFCloud={getAdminOperationsDashboard:async()=>({date:'2026-12-29'}),
      getClassSessionWorkspace:async()=>{reads++;return {session:{id:'session',date:'2026-12-29'},students:rows.map(r=>({...r}))};}};
    await w.openClassSession('session');
    const second=w.document.querySelector('[data-session-student="S2"]');
    second.querySelector('button').focus();
    rows=[{...rows[0],attendance:{id:'a',status:'present'}},rows[1]];
    await w.refreshClassroom(true);
    assert.equal(reads,2);
    assert.ok(w.document.querySelector('[data-session-student="S1"] .good'));
    assert.equal(w.document.querySelector('[data-session-student="S2"]'),second);
    assert.equal(w.document.activeElement.closest('[data-session-student]').dataset.sessionStudent,'S2');
  }finally{dom.window.close();}
});

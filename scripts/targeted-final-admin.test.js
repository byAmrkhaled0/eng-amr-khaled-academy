'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createAdminDOM}=require('./testing/admin-dom');

test('remote Edit Student keeps the complete loaded roster and academic records',async()=>{
  const ui=await createAdminDOM();
  try{
    ui.run(`stopAdminLiveData();window.__tmAdminHydrating=false;
      adminData.students=['111111','222222'].map(code=>({studentCode:code,name:'طالب '+code,gradeRecordsLoaded:true,
        attendance:[{id:'a'+code}],grades:[{id:'g'+code}],homeworks:[{id:'h'+code}],
        recitations:[{id:'r'+code}],examAttempts:[{id:'e'+code}]}));
      window.MFCloud.searchStudentsAdmin=async()=>({rows:[{studentCode:'999999',name:'طالب بعيد'}],nextCursor:null});
      window.MFCloud.getStudentAdminProfile=async()=>({student:{studentCode:'999999',name:'طالب بعيد',parentPhone:'01012345678'},monthlyReport:{schemaVersion:11,policyVersion:MONTHLY_REPORT_POLICY,student:{studentCode:'999999'},monthKey:adminReportMonthKey(),monthlyTitle:'test',level:'test',overallScore:null,attendance:{},homework:{},results:{}}});
      window.MFCloud.getStudentMotivationAdmin=async()=>({summaries:[],transactions:[]});
      goAdminSection('students');`);
    await ui.tick(100);
    const search=ui.document.getElementById('studentSearchAdmin');
    search.value='999999';search.dispatchEvent(new ui.window.Event('input',{bubbles:true}));
    await ui.tick(450);
    const edit=ui.document.querySelector('#studentsTableBox [data-tm-action="editStudent"]');
    assert.ok(edit,'remote result has the real edit button');
    edit.click();await ui.tick(100);
    assert.ok(ui.document.querySelector('#unifiedStudentProfile [data-tm-action=editStudentBasics]'),'loaded student profile exposes edit details');
    assert.equal(ui.run('adminData.students.length'),3);
    for(const code of ['111111','222222'])for(const field of ['attendance','grades','homeworks','recitations','examAttempts']){
      assert.equal(ui.run(`adminData.students.find(s=>stCode(s)==='${code}').${field}[0].id`),field==='attendance'?'a'+code:({grades:'g',homeworks:'h',recitations:'r',examAttempts:'e'})[field]+code);
    }
    assert.equal(ui.errors.length,0);
  }finally{ui.close();}
});

test('practical materials render summary management without replacing existing actions',async()=>{
  const ui=await createAdminDOM();
  try{
    ui.run(`stopAdminLiveData();window.__tmAdminHydrating=false;
      adminData.materials=[{id:'practical-123',title:'محاضرة عملي',lectureCategory:'practical',materialType:'practical',
        resourceType:'practical-lecture',linkUrl:'https://drive.google.com/file/d/test/view',fileUrl:'https://example.com/test.pdf'},{id:'generic-123',title:'Other material',materialType:'resource'}];
      goAdminSection('materials');`);
    await ui.tick(150);
    const button=ui.document.querySelector('[data-summary-manage][data-summary-id="practical-123"]');
    assert.ok(button,'practical lecture has a summary control');
    assert.equal(button.dataset.summaryCollection,'materials');
    assert.equal(ui.document.querySelector('[data-summary-id=generic-123]'),null);
    const row=button.parentElement;
    assert.ok(row.querySelector('a[href*="drive.google.com"]'));
    assert.ok(row.querySelector('a[href*="test.pdf"]'));
    assert.ok(row.querySelector('[data-tm-action="editPracticalLecture"]'));
    ui.window.MFCloud.getLessonSummaryImage=async()=>({summaryImagePath:'',url:''});
    // jsdom does not implement native dialog presentation.
    ui.window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
    ui.window.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new ui.window.Event('close'));};
    button.click();await ui.tick(50);
    assert.ok(ui.document.querySelector('dialog input[type=file]'));
    assert.equal(ui.errors.length,0);
  }finally{ui.close();}
});

test('direct materials route loads the summary module; assessments do not',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../teacher-login.html'),'utf8');
  const {JSDOM}=require('jsdom'),dom=new JSDOM(html);
  try{
    const script=dom.window.document.querySelector('template#adminBundles').content.querySelector('script[src*="lesson-summary-ui.js"]');
    const sections=script.dataset.adminSections.split(/\s+/);
    assert.ok(sections.includes('materials')&&sections.includes('theoryLectures')&&sections.includes('curriculum'));
    assert.ok(!sections.includes('assignments')&&!sections.includes('exams'));
  }finally{dom.window.close();}
});






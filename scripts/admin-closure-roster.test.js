'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createAdminDOM}=require('./testing/admin-dom');
test('confirmed deletion and edits survive later live snapshots in the admin workspace',async()=>{
  const ui=await createAdminDOM();
  try{
    ui.run(`stopAdminLiveData();window.__tmAdminHydrating=false;window.confirm=()=>true;window.__snap=null;
      window.MFCloud.subscribeToStudents=cb=>{window.__snap=cb;cb([{studentCode:'111111',name:'قديم',updatedAt:1},{studentCode:'222222',name:'محذوف',updatedAt:1}],[]);return ()=>{}};
      window.MFCloud.deleteStudentSafely=async()=>({ok:true});
      currentSection='students';`);
    ui.startLive('students');
    assert.equal(ui.run("typeof window.__snap"),'function',JSON.stringify(ui.run("({hydrating:window.__tmAdminHydrating,unsub:typeof adminStudentsUnsubscribe,subscribe:typeof window.MFCloud.subscribeToStudents,section:currentSection})")));
    await ui.run("window.deleteStudent('222222')");
    assert.equal(ui.run("adminRosterState.hasRemoved('222222')"),true,JSON.stringify(ui.errors));
    ui.run(`adminRosterState.upsert({studentCode:'111111',name:'تعديل أحدث'});window.__snap([{studentCode:'111111',name:'قديم',updatedAt:1},{studentCode:'222222',name:'محذوف',updatedAt:1}],[]);`);
    assert.equal(ui.run("adminData.students.some(s=>stCode(s)==='222222')"),false);
    assert.equal(ui.run("adminData.students.find(s=>stCode(s)==='111111').name"),'تعديل أحدث');
    ui.run("adminRosterState.session('another-staff')");
    assert.equal(ui.run("adminRosterState.retainedIds().length"),0);
    assert.equal(ui.errors.length,0);
  }finally{ui.close();}
});
test('retained pages, search projections and pending responses are isolated and bounded',()=>{
  const state=require('../assets/admin-roster-state').createRoster();
  state.session('staff-a');const ticket=state.ticket();
  state.remember(Array.from({length:800},(_,i)=>({studentCode:String(i),updatedAt:10})));
  assert.equal(state.retainedIds().length,500);
  state.rememberSearch([{studentCode:'search-only',name:'projection'}]);
  assert.equal(state.view().some(r=>r.studentCode==='search-only'),false);
  state.invalidate('799');state.remember([{studentCode:'799'}],ticket);
  assert.equal(state.view().some(r=>r.studentCode==='799'),false);
  state.session('staff-b');assert.equal(state.view().length,0);assert.equal(state.searchRow('search-only'),undefined);
});
test('paid search remains authoritative after clearing the query in the real workspace',async()=>{
  const ui=await createAdminDOM(),calls=[];
  try{
    ui.window.MFCloud.searchStudentsAdmin=async query=>{
      calls.push(query);
      return {rows:[{studentCode:'123456',studentName:'طالب مدفوع',name:'طالب مدفوع',grade:'أساسيات برمجة',
        paymentStatus:'paid',_paymentPeriod:query.academicYear+'|'+query.month}],nextCursor:null};
    };
    ui.window.goAdminSection('students');await ui.tick(100);
    const pay=ui.document.getElementById('studentPayAdmin'),search=ui.document.getElementById('studentSearchAdmin');
    assert.ok(pay&&search);
    const input=el=>el.dispatchEvent(new ui.window.Event('input',{bubbles:true}));
    pay.value='paid';input(pay);await ui.tick(400);
    search.value='مدفوع';input(search);await ui.tick(400);
    search.value='';input(search);await ui.tick(400);
    assert.equal(calls.at(-1).paymentStatus,'paid');assert.equal(calls.at(-1).query,'');
    const table=ui.document.getElementById('studentsTableBox');
    assert.match(table.textContent,/طالب مدفوع/);assert.match(table.textContent,/تم الدفع/);
    assert.equal(ui.errors.length,0);
  }finally{ui.close();}
});

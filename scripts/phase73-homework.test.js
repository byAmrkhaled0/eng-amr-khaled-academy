'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {JSDOM}=require('jsdom'),picker=require('../assets/admin-assessment-picker');

test('filtering preserves the selected homework and does not trigger a remote load',()=>{
  const dom=new JSDOM('<label><select><option value=""></option><option value="a">A</option><option value="b">B</option></select></label>');
  try{
    const d=dom.window.document,select=d.querySelector('select'),rows=[
      {id:'a',title:'Alpha',grade:'G',dueDate:'2026-12-30',totalScore:10},
      {id:'b',title:'Beta',grade:'G',archived:true},
      {id:'c',title:'Deleted',deleted:true}
    ];
    select.value='a';let changes=0;select.addEventListener('change',()=>changes++);
    picker.mount(select,rows);
    const search=d.querySelector('input[type=search]');search.value='Beta';
    search.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
    assert.equal(select.value,'a');assert.equal(changes,0);
    assert.match(d.querySelector('.assessment-picker-selection').textContent,/Alpha/);
    const status=d.querySelector('.assessment-picker-filters select');status.value='archived';
    status.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
    d.querySelector('.assessment-picker-item').click();
    assert.equal(select.value,'b');assert.equal(changes,1);
    assert.equal(picker.stateOf(rows[2]),'deleted');
  }finally{dom.window.close();}
});
test('status and lesson filters distinguish archived and deleted records',()=>{
  const rows=[{id:'1',lessonTitle:'Loops'},{id:'2',archived:true,lessonTitle:'Loops'},{id:'3',deletedAt:'2026-01-01',lessonTitle:'Loops'}];
  assert.deepEqual(picker.filterRows(rows,{state:'active',lesson:'Loops'}).map(r=>r.id),['1']);
  assert.deepEqual(picker.filterRows(rows,{state:'archived'}).map(r=>r.id),['2']);
  assert.deepEqual(picker.filterRows(rows,{state:'deleted'}).map(r=>r.id),['3']);
});

'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {readPrivateImage,MAX_BYTES}=require('../functions/lib/lesson-summary-image');
const {studentIsEnrolled,studentCanOpenPortal}=require('../functions/lib/student-access');
const {createRoster,enrolled}=require('../assets/admin-roster-state');
const png=Buffer.from([137,80,78,71,13,10,26,10,1,2,3]);
function file(metadata,bytes=png){return {getMetadata:async()=>[metadata],download:async()=>[bytes]};}
test('authorized image delivery does not require a signing key',async()=>{
  const url=await readPrivateImage(file({contentType:'image/png',size:String(png.length)}));
  assert.equal(url,'data:image/png;base64,'+png.toString('base64'));
});
test('private image delivery rejects oversized, mismatched and invalid objects',async()=>{
  for(const metadata of [{contentType:'image/png',size:MAX_BYTES+1},{contentType:'text/html',size:png.length},
    {contentType:'image/jpeg',size:png.length},{contentType:'image/png',size:1}]){
    await assert.rejects(readPrivateImage(file(metadata)));
  }
});
test('pending and rejected registrations stay out of enrolled rosters',()=>{
  for(const row of [{active:false,approvalStatus:'قيد التسجيل'},{active:false,approvalStatus:'تم رفض الحجز'},
    {active:true,approvalStatus:'تم رفض الحجز'},{approvalStatus:'pending'}]){
    assert.equal(studentIsEnrolled(row),false);assert.equal(enrolled(row),false);
  }
  assert.equal(studentCanOpenPortal({active:false,approvalStatus:'قيد التسجيل'}),true);
  assert.equal(studentIsEnrolled({active:true,approvalStatus:'تم القبول والتسجيل كطالب'}),true);
  assert.equal(studentIsEnrolled({name:'Legacy'}),true);
});
test('a live rejection evicts retained roster and search rows; later approval can return',()=>{
  const roster=createRoster(),row={studentCode:'12345678',active:true};
  roster.remember([row]);roster.rememberSearch([row]);
  assert.deepEqual(roster.mergeLive([{...row,active:false,approvalStatus:'تم رفض الحجز'}]),[]);
  assert.equal(roster.searchRow(row.studentCode),undefined);
  assert.equal(roster.mergeLive([{...row,updatedAt:Date.now()}]).length,1);
});
test('authoritative rejection blocks stale pages, search and live snapshots',()=>{
  const roster=createRoster(),row={studentCode:'12345678',active:true,updatedAt:100};
  roster.remember([row]);roster.rememberSearch([row]);
  const ticket=roster.ticket();
  assert.equal(roster.verified([{...row,active:false,approvalStatus:'تم رفض الحجز',updatedAt:200}],[],ticket),true);
  roster.remember([row],ticket);roster.remember([row]);roster.rememberSearch([row]);
  assert.deepEqual(roster.view(),[]);assert.equal(roster.searchRow(row.studentCode),undefined);
  assert.deepEqual(roster.mergeLive([row]),[]);
  assert.equal(roster.mergeLive([{...row,updatedAt:300}]).length,1);
});

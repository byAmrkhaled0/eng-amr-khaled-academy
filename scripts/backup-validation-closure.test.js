'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../assets/admin.js'),'utf8');
const start=source.indexOf('function validateBackupData('),end=source.indexOf('window.importFullBackup=',start);
assert.ok(start>=0&&end>start);
const context={mergeData:value=>value};
vm.runInNewContext(source.slice(start,end)+';this.validate=validateBackupData;',context);
const full=()=>Object.fromEntries(['students','bookings','groups','materials','questions','exams','assignments'].map(key=>[key,[]]));
test('rejects empty, malformed, foreign and incomplete full-restore files',()=>{
  for(const value of [{},[],null,{data:null},{data:{}},{students:[]},{...full(),students:{}},{project:'other',data:full()}]){
    assert.throws(()=>context.validate(value));
  }
});
test('accepts complete legacy and versioned backups',()=>{
  assert.doesNotThrow(()=>context.validate(full()));
  assert.doesNotThrow(()=>context.validate({project:'eng-amr-khaled-academy',schemaVersion:2,data:full()}));
});

'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../assets/offline-attendance.js'),'utf8');
const start=source.indexOf('  function finalizedAbsenceTimestamp('),end=source.indexOf('  async function finalizeSession(',start);
assert(start>=0&&end>start);
const timestamp=vm.runInNewContext('('+source.slice(start,end).trim()+')',{Intl,Date,Error});
test('today before noon uses the current instant',()=>{
 assert.equal(timestamp('2026-12-31',new Date('2026-12-30T23:26:00Z')),'2026-12-30T23:26:00.000Z');
});
test('today after noon uses the current instant',()=>{
 assert.equal(timestamp('2026-12-31',new Date('2026-12-31T15:00:00Z')),'2026-12-31T15:00:00.000Z');
});
test('past sessions retain a timestamp on their Cairo date',()=>{
 assert.equal(timestamp('2026-07-01',new Date('2026-07-02T01:00:00Z')),'2026-07-01T12:00:00.000Z');
});
test('future and malformed dates are rejected',()=>{
 const now=new Date('2026-12-30T23:26:00Z');
 assert.throws(()=>timestamp('2027-01-01',now));
 assert.throws(()=>timestamp('invalid',now));
});

'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../assets/offline-attendance.js'),'utf8');
const start=source.indexOf('  const legacyTimestampError='),end=source.indexOf('  async function legacyRecoverable(',start);
assert(start>=0&&end>start);
const {legacyRecoveryTimestamp,validLegacyPreparation}=vm.runInNewContext(source.slice(start,end)+';({legacyRecoveryTimestamp,validLegacyPreparation})',{Intl,Date,normalize:v=>String(v||'').trim().toUpperCase()});
const now=Date.parse('2026-12-31T09:00:00Z');
const row={status:'failed',finalizedOffline:true,attendanceStatus:'absent',lastError:'وقت المسح خارج فترة المزامنة.',requestId:'req-1',ownerUid:'staff-1',preparationId:'prep-1',classSessionId:'group_2026-12-31',studentCode:'STU001',attendanceCode:'ATT-1',studentSession:'STU001|group_2026-12-31',date:'2026-12-31',scannedAt:'2026-12-31T12:00:00Z',queuedAt:'2026-12-31T08:00:00.000Z'};
const prep={ownerUid:'staff-1',preparationId:'prep-1',sessionId:row.classSessionId,scheduleId:'group',date:row.date,expiresAt:'2027-01-10T00:00:00Z',studentCodes:['STU001']};
const roster={ownerUid:'staff-1',scheduleId:'group',attendanceCode:'ATT-1'};
test('only legacy finalized absence uses original local queue time',()=>assert.equal(legacyRecoveryTimestamp(row,now),row.queuedAt));
test('synced, present, unrelated failures, stale or malformed records are never recovered',()=>{
 for(const patch of [{status:'synced'},{attendanceStatus:'present'},{lastError:'permission denied'},{queuedAt:'invalid'},{queuedAt:'2026-11-01T08:00:00Z'},{scannedAt:'2026-12-31T11:00:00Z'},{queuedAt:'2026-12-31T12:00:00Z'},{finalizedOffline:false},{requestId:''}])
  assert.equal(legacyRecoveryTimestamp({...row,...patch},now),null);
});
test('preparation, roster, identity and ownership are required',()=>{
 assert(validLegacyPreparation(row,prep,roster,'staff-1',now));
 assert(!validLegacyPreparation(row,prep,roster,'staff-2',now));
 for(const patch of [{preparationId:'other'},{sessionId:'other'},{date:'2026-12-30'},{expiresAt:'2026-12-30T00:00:00Z'},{studentCodes:[]}])
  assert(!validLegacyPreparation(row,{...prep,...patch},roster,'staff-1',now));
 assert(!validLegacyPreparation(row,prep,{...roster,attendanceCode:'wrong'},'staff-1',now));
 assert(!validLegacyPreparation({...row,studentSession:'other'},prep,roster,'staff-1',now));
});

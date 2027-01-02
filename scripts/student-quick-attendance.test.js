'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'../assets/admin.js'),'utf8');
const line=source.split('\n').find(s=>s.startsWith('window.quickPresent='));
test('student shortcut uses the student identity for the authenticated manual attendance path',async()=>{
 const calls=[],ctx={window:{setAttendanceStatus:(...args)=>{calls.push(args);return Promise.resolve('saved');}},isoDateAdmin:()=> '2026-12-31',attendanceDate:''};
 vm.runInNewContext(line,ctx);
 assert.equal(await ctx.window.quickPresent('200003'),'saved');
 assert.equal(ctx.attendanceDate,'2026-12-31');assert.deepEqual(calls,[['200003','present']]);
});

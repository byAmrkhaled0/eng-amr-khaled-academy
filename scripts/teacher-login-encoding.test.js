'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {assertTeacherLoginEncoding}=require('./testing/teacher-login-encoding');
const source=fs.readFileSync(path.join(__dirname,'../teacher-login.html'));
test('teacher login Arabic copy and metadata match the clean checkpoint',()=>{
  assertTeacherLoginEncoding(source,'source/teacher-login.html');
});
test('teacher login copy check rejects mojibake and invalid UTF-8',()=>{
  assert.throws(()=>assertTeacherLoginEncoding(Buffer.from(source.toString('utf8').replace('تسجيل دخول المدرس','\u0637\u00b5')),'corrupt'));
  assert.throws(()=>assertTeacherLoginEncoding(Buffer.from([0xff]),'invalid UTF-8'));
});

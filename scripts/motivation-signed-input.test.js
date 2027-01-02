'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createAdminDOM}=require('./testing/admin-dom');
test('signed motivation input preserves raw text and validates without changing amounts',async()=>{
 const dom=await createAdminDOM();try{
  dom.run('bindLocalizedDigits()');
  const {document,window}=dom,field=document.createElement('input');
  field.type='text';field.dataset.signedInteger='';document.body.append(field);
  const valid=[['-12',-12],['\u221212',-12],['\u0661\u0662',12],['-\u0661\u0662',-12],['\u06f1\u06f2',12],['1000',1000],['-1000',-1000]];
  for(const [raw,expected] of valid){
   field.value=raw;field.dispatchEvent(new window.Event('input',{bubbles:true}));
   assert.equal(field.value,raw);assert.equal(dom.run('parseMotivationPoints('+JSON.stringify(raw)+')'),expected);
  }
  for(const raw of ['-1.5','12-3','0','-0','1001','-1001','1e2','+12',' 12','12 ','','--12','\u0661\u066b\u0665','12345678901234567890']){
   field.value=raw;field.dispatchEvent(new window.Event('input',{bubbles:true}));
   assert.equal(field.value,raw);assert.equal(dom.run('parseMotivationPoints('+JSON.stringify(raw)+')'),null,raw);
  }
  const code=document.createElement('input');code.type='number';document.body.append(code);
  code.value='-12';code.dispatchEvent(new window.Event('input',{bubbles:true}));assert.equal(code.value,'12');
 }finally{dom.close();}
});

test('student profile motivation uses the signed parser',()=>{
 const fs=require('node:fs'),src=fs.readFileSync(require.resolve('../assets/v63-admin-experience.js'),'utf8');
 assert.match(src,/name="points" type="text" inputmode="text" data-signed-integer required/);
 assert.match(src,/points=parseMotivationPoints\(motivationForm\.elements\.points\.value\);if\(points===null\)/);
});

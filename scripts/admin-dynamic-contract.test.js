'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {dynamicReferences,missingDynamicFunctions}=require('./admin-dynamic-contract');
test('generated and explicit staff actions are checked against retained declarations',()=>{
  const source=`renderActionAttrs("saveRow");window.openRow();globalThis['closeRow'];<button onclick="removeRow()">`;
  assert.deepEqual([...dynamicReferences(source)].sort(),['closeRow','openRow','removeRow','saveRow']);
  assert.deepEqual(missingDynamicFunctions(source,new Set(['saveRow','openRow','removeRow']),new Set(['openRow'])),['removeRow','saveRow']);
});

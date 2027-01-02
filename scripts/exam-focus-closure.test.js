'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../assets/v60-admin-workflow.js'),'utf8');
const start=source.indexOf('  let examCreatorReturnFocus='),end=source.indexOf('  async function saveExamV6061',start);
assert.ok(start>=0&&end>start);
function fixture(){
  const panel={hidden:true,scrollIntoView(){}},opener={isConnected:true,matches:()=>true,focus(){ctx.document.activeElement=opener;}};
  const ctx={window:{},document:{activeElement:opener,getElementById:()=>panel,querySelector:()=>opener},
    canReplaceExamBuilder:()=>ctx.allowed,allowed:true,guard:{begin(){}},resetExamCreatorMode(){},requestAnimationFrame:fn=>fn()};
  vm.runInNewContext(source.slice(start,end),ctx);
  return {ctx,panel,opener};
}
test('closing an exam editor restores focus to its opener',()=>{
  const {ctx,panel,opener}=fixture();ctx.window.toggleExamCreator();assert.equal(panel.hidden,false);
  ctx.document.activeElement={};ctx.window.toggleExamCreator(false);
  assert.equal(panel.hidden,true);assert.equal(ctx.document.activeElement,opener);
});
test('cancelled dirty-editor confirmation keeps the editor open',()=>{
  const {ctx,panel}=fixture();ctx.window.toggleExamCreator();ctx.allowed=false;
  ctx.window.toggleExamCreator(false);assert.equal(panel.hidden,false);
});

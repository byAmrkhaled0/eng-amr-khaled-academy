'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const roster=require('../assets/admin-roster-state');
const picker=require('../assets/admin-assessment-picker');
const payment=require('../functions/lib/student-search-payment');
const image=require('../functions/lib/lesson-summary-image');
const {JSDOM}=require('jsdom');

test('live snapshots retain paginated students and update overlapping records',()=>{
  const state=roster.createRoster();state.remember([{studentCode:'111111',name:'old'},{studentCode:'222222',name:'page'}]);
  const rows=state.mergeLive([{studentCode:'111111',name:'new'}],[{studentCode:'111111',notes:'keep'}]);
  assert.equal(rows.length,2);assert.equal(rows.find(r=>r.studentCode==='111111').name,'new');
  assert.equal(rows.find(r=>r.studentCode==='111111').notes,'keep');
  state.clear();assert.equal(state.mergeLive([]).length,0);
});
test('older search completion cannot supersede a newer search or cleared query',()=>{
  const generation=roster.latestRequest(),first=generation.next(),second=generation.next();
  assert.equal(generation.isCurrent(first),false);assert.equal(generation.isCurrent(second),true);
  generation.next();assert.equal(generation.isCurrent(second),false);
});
test('admin routes accept aliases and reject unknown sections',()=>{
  const sections=[['overview'],['classroom'],['students']];
  assert.equal(roster.routeSection('/teacher-login.html?section=students',sections),'students');
  assert.equal(roster.routeSection('/teacher-login.html#operations',sections,{operations:'classroom'}),'classroom');
  assert.equal(roster.routeSection('/teacher-login.html?section=bad',sections),'overview');
});
test('payment search uses ledger and configured prices instead of legacy flags',()=>{
  const student={grade:'Python',paid:true},prices={Python:100};
  assert.equal(payment.searchPaymentStatus(student,null,prices),'unpaid');
  assert.equal(payment.searchPaymentStatus(student,{expectedAmount:100,paidAmount:40},prices),'partial');
  assert.equal(payment.searchPaymentStatus(student,{expectedAmount:100,paidAmount:100},prices),'paid');
  assert.equal(payment.matchesPaymentFilter('partial','unpaid'),true);
  assert.equal(payment.matchesPaymentFilter('partial','paid'),false);
});
test('image validation requires a complete decodable image and bounded dimensions',async()=>{
  const sharp=require('../functions/node_modules/sharp');
  const png=await sharp({create:{width:2,height:3,channels:3,background:'red'}}).png().toBuffer();
  const result=await image.decodeImage(png.toString('base64'),'image/png');
  assert.equal(result.extension,'png');assert.equal(result.width,2);assert.equal(result.height,3);
  await assert.rejects(image.decodeImage(png.subarray(0,8).toString('base64'),'image/png'));
  await assert.rejects(image.decodeImage(png.toString('base64'),'image/jpeg'));
  await assert.rejects(image.decodeImage('not-base64!','image/png'));
  await assert.rejects(image.decodeImage(Buffer.alloc(image.MAX_BYTES+1).toString('base64'),'image/png'));
  const wide=await sharp({create:{width:6001,height:1,channels:3,background:'red'}}).png().toBuffer();
  await assert.rejects(image.decodeImage(wide.toString('base64'),'image/png'));
  assert.equal(image.imageType(Buffer.from('RIFF0000WEBP')),'image/webp');
});

test('patched decoder accepts supported formats and rejects malformed or disguised uploads',async()=>{
  const sharp=require('../functions/node_modules/sharp');
  for(const [format,type] of [['png','image/png'],['jpeg','image/jpeg'],['webp','image/webp']]){
    const bytes=await sharp({create:{width:24,height:16,channels:3,background:'blue'}})[format]().toBuffer();
    const decoded=await image.decodeImage(bytes.toString('base64'),type);
    assert.equal(decoded.width,24);assert.equal(decoded.height,16);
    await assert.rejects(image.decodeImage(bytes.subarray(0,Math.floor(bytes.length/2)).toString('base64'),type));
    await assert.rejects(image.decodeImage(bytes.toString('base64'),type==='image/png'?'image/jpeg':'image/png'));
  }
  const svg=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>');
  await assert.rejects(image.decodeImage(svg.toString('base64'),'image/png'));
});
test('summary paths cannot escape the owning lesson or target arbitrary storage',()=>{
  const path='lesson-summaries/lectures/lesson-123/12345678-1234-1234-1234-123456789abc.png';
  assert.equal(image.ownPath(path,'lectures','lesson-123'),true);
  assert.equal(image.ownPath(path,'materials','lesson-123'),false);
  assert.equal(image.ownPath(path,'lectures','other'),false);
  assert.equal(image.ownPath(path.replace('.png','/../x.png'),'lectures','lesson-123'),false);
  assert.equal(image.isLesson('materials',{resourceType:'class-link'}),true);
  assert.equal(image.isLesson('materials',{resourceType:'question-bank'}),false);
});
test('homework picker filters and pages while preserving the native selection contract',()=>{
  const dom=new JSDOM('<label><select id="pick"></select></label>');
  const select=dom.window.document.querySelector('select');
  const rows=Array.from({length:25},(_,i)=>({id:String(i),title:'واجب '+i,grade:'A',group:'G',archived:i===0}));
  rows.forEach(r=>{const opt=dom.window.document.createElement('option');opt.value=r.id;select.append(opt);});
  picker.mount(select,rows);
  assert.equal(dom.window.document.querySelectorAll('.assessment-picker-item').length,20);
  const status=dom.window.document.querySelector('[aria-label="حالة الواجب"]');status.value='archived';status.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
  assert.equal(dom.window.document.querySelectorAll('.assessment-picker-item').length,1);
  dom.window.document.querySelector('.assessment-picker-item').click();assert.equal(select.value,'0');dom.window.close();
});

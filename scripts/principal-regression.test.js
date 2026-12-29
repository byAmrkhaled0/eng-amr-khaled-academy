'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const {JSDOM}=require('jsdom');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const app=read('assets/app.js'),help=read('assets/v53-upgrades.js');
test('mixed assessment prompts retain prose, code indentation and inert text without an editor',()=>{
  const source=app.slice(app.indexOf('function homeworkPromptHtml('),app.indexOf('function homeworkCorrectionHtml('));
  const render=vm.runInNewContext(source+';homeworkPromptHtml',{esc:s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')});
  const dom=new JSDOM('<main></main>'),box=dom.window.document.querySelector('main');
  try{
    const fence=String.fromCharCode(96).repeat(3);
    box.innerHTML=render('اختر الناتج\n'+fence+'python\ndef add(a, b):\n    return a + b\n'+fence);
    assert.equal(box.querySelector('[data-assessment-code-prompt]').textContent,'def add(a, b):\n    return a + b');
    assert.equal(box.querySelector('[data-assessment-code-prompt]').dir,'ltr');
    box.innerHTML=render('اختر الناتج\nconst x = 1;\n<script>alert(1)</script>');
    assert.equal(box.querySelector('[data-assessment-code-prompt]').textContent,'const x = 1;');
    assert.equal(box.querySelector('script'),null);
    box.innerHTML=render('اختر الناتج\nvalue = 2\nprint(value)');
    assert.equal(box.querySelector('[data-assessment-code-prompt]').textContent,'value = 2\nprint(value)');
    assert.match(app,/textarea\[data-assessment-code-editor\],\[data-assessment-code-prompt\]/);
    assert.match(app,/homeworkPromptHtml\(q\.question,q\.type==='code'\)/);
  }finally{dom.window.close();}
});
test('Egyptian intents reject generic queries and resolve distinct destinations',()=>{
  const source=help.slice(help.indexOf('  const studentHelpItems='),help.indexOf('  function helpAnswerCard'));
  const match=vm.runInNewContext(source+';query=>studentHelpItems[matchHelpIntent(query)]?.q||null');
  for(const query of ['عايز إزاي','ممكن اعرف فين','مش فاهم حاجة غير معروفة'])assert.equal(match(query),null);
  for(const [query,expected] of [['الواجبات فين','الواجب'],['عايز المحاضرات','المحاضرات'],['ازاي اسجل خروج','خروج'],['الامتحان فين','الامتحان'],['ازاي اشغل بايثون','الكود'],['ادخل حسابي','حسابي']]){
    assert.ok(match(query)?.includes(expected),query+' => '+match(query));
  }
});
test('asset fingerprints include nested images and CSS dependencies and change on image edits',()=>{
  const {prepareAssetRevisions}=require('./asset-revisions');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tm-assets-'));
  try{
    fs.mkdirSync(path.join(dir,'assets/icons'),{recursive:true});
    const write=(name,data)=>fs.writeFileSync(path.join(dir,name),data);
    write('assets/icons/a.svg','<svg/>');write('assets/site.css','.x{background:url("icons/a.svg")}');
    write('assets/app.js','const MF_ASSET_REVISIONS = {};');
    write('index.html','<img src="assets/icons/a.svg"><link href="assets/site.css">');
    const first=prepareAssetRevisions(dir,'1.0.0');
    assert.match(fs.readFileSync(path.join(dir,'index.html'),'utf8'),new RegExp('rev='+first['/assets/icons/a.svg']));
    assert.match(fs.readFileSync(path.join(dir,'assets/site.css'),'utf8'),new RegExp('rev='+first['/assets/icons/a.svg']));
    write('assets/icons/a.svg','<svg>new</svg>');write('assets/site.css','.x{background:url("icons/a.svg")}');
    write('assets/app.js','const MF_ASSET_REVISIONS = {};');write('index.html','<img src="assets/icons/a.svg">');
    const second=prepareAssetRevisions(dir,'1.0.0');
    assert.notEqual(first['/assets/icons/a.svg'],second['/assets/icons/a.svg']);
    assert.notEqual(first['/assets/site.css'],second['/assets/site.css']);
    assert.match(fs.readFileSync(path.join(dir,'assets/app.js'),'utf8'),new RegExp(second['/assets/icons/a.svg']));
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('worker updates never force reload or activation over open work',()=>{
  const worker=read('service-worker.js');
  assert.doesNotMatch(worker,/self\.skipWaiting\(|clients\.claim\(/);
  const registration=app.slice(app.indexOf('function registerServiceWorker(){'),app.indexOf('function setupPWAInstall()'));
  assert.doesNotMatch(registration,/location\.reload\(/);
});

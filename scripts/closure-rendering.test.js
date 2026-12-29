const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {JSDOM}=require('jsdom');
const source=fs.readFileSync(path.join(__dirname,'../assets/app.js'),'utf8');
const context=vm.createContext({esc:s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))});
vm.runInContext(source.slice(source.indexOf('function homeworkPromptHtml('),source.indexOf('function homeworkCorrectionHtml('))+'\nthis.render=homeworkPromptHtml;',context);
function parse(value,whole=false){return JSDOM.fragment(context.render(value,whole));}
test('fenced code preserves language, indentation and escaped HTML alongside Arabic',()=>{
 const fence=String.fromCharCode(96).repeat(3);
 const doc=parse('ما الناتج؟\n'+fence+'python\ndef f():\n    return "<b>"\n'+fence+'\nاختر الإجابة');
 const code=doc.querySelector('[data-assessment-code-prompt]');
 assert.equal(code.dir,'ltr');assert.equal(code.dataset.codeLanguage,'python');
 assert.equal(code.textContent,'def f():\n    return "<b>"');assert.equal(doc.querySelector('b'),null);
 assert.match(doc.textContent,/ما الناتج/);
});
for(const snippet of ['<div>hello</div>','def f(x):\n    return x + 1','const f = x => x * 2;','x + 1']){
 test('whole code: '+snippet,()=>{const doc=parse(snippet,true);assert.equal(doc.querySelector('[data-assessment-code-prompt]').textContent,snippet);});
}
test('choice questions highlight standalone snippets without treating Arabic prose as code',()=>{
 const doc=parse('ما الناتج؟\nconsole.log(1);');assert.equal(doc.querySelector('[data-assessment-code-prompt]').textContent,'console.log(1);');
 assert.equal(parse('اكتب دالة جمع',true).querySelector('[data-assessment-code-prompt]'),null);
});
test('long code and script markup remain text',()=>{
 const snippet='<script>'+('x'.repeat(5000))+'</script>';const doc=parse(snippet,true);
 assert.equal(doc.querySelector('script'),null);assert.equal(doc.querySelector('[data-assessment-code-prompt]').textContent,snippet);
});
test('choice prompt stays inside the fieldset instead of stretching its legend',()=>{
 const fn=source.slice(source.indexOf('function homeworkQuestionHtml('),source.indexOf('function homeworkPromptHtml('));
 vm.runInContext(fn+';this.question=homeworkQuestionHtml;',context);
 const doc=JSDOM.fragment(context.question({type:'mcq',question:'اختر الناتج\nconst x = 1;',choices:['1','2'],mark:2},0));
 const card=doc.querySelector('fieldset');
 assert.ok(card.querySelector('legend').textContent.includes('2'));
 assert.ok(card.querySelector('[data-assessment-copy="prompt"] [data-assessment-code-prompt]'));
 assert.equal(card.querySelector('legend [data-assessment-code-prompt]'),null);
});

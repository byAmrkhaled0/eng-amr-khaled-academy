const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../assets/v53-upgrades.js'),'utf8');
const context=vm.createContext({});
vm.runInContext(source.slice(source.indexOf('  const studentHelpItems=['),source.indexOf('  function helpAnswerCard'))+'\nthis.match=matchHelpIntent;this.items=studentHelpItems;this.normalize=normalizeHelpText;',context);
const cases=[
 ['إزّاي أدخل على حِسابي؟','login'],['عايز أسجّل خروج، أعمل إيه؟','logout'],
 ['درجاتي ونتائج امتحاناتي فين؟','درجات'],['الواجبات بتاعتي أرفعها إزاي؟','واجبات'],
 ['المحاضرات بتاعتي فين؟','lecture'],['أثبت المنصة على الموبايل إزاي؟','تثبيت'],
 ['فين الامتحانات المتاحة؟','امتحانات'],['الاختبارات فين؟','اختبارات'],
 ['الامتحان مش ظاهر؟','ظاهر'],['How do I logout?','logout'],
 ['أطلع من حسابي إزاي؟','logout'],['عايز أنزل المنصة على الموبايل','تثبيت']
];
for(const [query,key] of cases)test('student intent: '+query,()=>{
 const index=context.match(query);assert.ok(index>=0);assert.ok(context.items[index].keys.split(' ').includes(key));
});
test('punctuation separates words and generic or unknown questions fall back',()=>{
 assert.equal(context.normalize('واجبات، درجات؟'),'واجبات درجات');
 for(const query of ['إزاي؟','عايز، ممكن؟','إزاي أصلح غسالة؟'])assert.equal(context.match(query),-1);
});

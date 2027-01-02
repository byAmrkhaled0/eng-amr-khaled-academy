'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {buildCriticalBundles,adminScripts,adminStyles,studentStyles}=require('./critical-bundles');
test('critical bundles preserve ordered inputs and leave section assets lazy',()=>{
  const root=path.resolve(__dirname,'..'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'tm-critical-'));
  try{
    fs.mkdirSync(path.join(tmp,'assets'));
    for(const name of new Set([...adminScripts,...adminStyles,...studentStyles]))
      fs.copyFileSync(path.join(root,'assets',name),path.join(tmp,'assets',name));
    for(const page of ['teacher-login.html','student.html','parent.html'])
      fs.copyFileSync(path.join(root,page),path.join(tmp,page));
    const before=fs.readFileSync(path.join(tmp,'teacher-login.html'),'utf8');
    buildCriticalBundles(tmp);
    const after=fs.readFileSync(path.join(tmp,'teacher-login.html'),'utf8');
    for(const tag of before.match(/<script\b[^>]*data-admin-sections[^>]*>[\s\S]*?<\/script>/gi)||[])
      assert.ok(after.includes(tag),'section script retained');
    const read=name=>fs.readFileSync(path.join(tmp,'assets',name),'utf8');
    assert.equal(read('admin-core.bundle.js'),adminScripts.map(read).join('\n;\n')+'\n');
    assert.equal(read('admin-core.bundle.css'),adminStyles.map(read).join('\n')+'\n');
    assert.equal(read('student-core.bundle.css'),studentStyles.map(read).join('\n')+'\n');
    assert.equal(read('parent-core.bundle.css'),studentStyles.slice(0,-1).map(read).join('\n')+'\n');
    assert.doesNotThrow(()=>new vm.Script(read('admin-core.bundle.js')));
    assert.match(after,/admin-core\.bundle\.js/);
    assert.match(after,/admin-core\.bundle\.css/);
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});

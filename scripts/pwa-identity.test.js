'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
const read=name=>fs.readFileSync(path.join(root,name));
const identities=[
  ['site-manifest.json','pwa-icon','/','/?source=pwa','index.html'],
  ['teacher-manifest.json','teacher-pwa-icon','/teacher-dashboard','/teacher-login.html?source=teacher-pwa','teacher-login.html']
];
for(const [manifest,prefix,id,start,page] of identities){
  test(manifest+' retains installation identity and references complete PNG assets',()=>{
    const m=JSON.parse(read(manifest));
    assert.equal(m.id,id);assert.equal(m.start_url,start);assert.equal(m.scope,'/');
    for(const [suffix,size,purpose] of [['192',192,'any'],['512',512,'any'],['maskable-512',512,'maskable'],['apple-touch',180,null]]){
      const src='/assets/'+prefix+'-'+suffix+'.png',png=read(src.slice(1));
      assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
      assert.equal(png.readUInt32BE(16),size);assert.equal(png.readUInt32BE(20),size);
      if(purpose)assert.ok(m.icons.some(i=>i.src===src&&i.purpose===purpose&&i.sizes===size+'x'+size));
      else assert.ok(read(page).toString().includes('assets/'+prefix+'-apple-touch.png'));
      assert.ok(read('service-worker.js').toString().includes('"'+src+'"'));
    }
  });
}
test('built worker and manifest revisions match icon bytes',()=>{
  const worker=read('dist/service-worker.js').toString();
  const revisions=JSON.parse(worker.match(/const ASSET_REVISIONS = (\{[^\n]*\});/)[1]);
  assert.ok(Object.keys(revisions).length);
  for(const [manifest] of identities){
    for(const icon of JSON.parse(read('dist/'+manifest)).icons){
      const url=new URL(icon.src,'https://local.test');
      const hash=crypto.createHash('sha256').update(read('dist'+url.pathname)).digest('hex').slice(0,12);
      assert.equal(url.searchParams.get('rev'),hash);
      assert.equal(revisions[url.pathname],hash);
    }
  }
});

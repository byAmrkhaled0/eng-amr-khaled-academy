'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {prepareAssetRevisions}=require('./asset-revisions');
test('staff and shared runtimes receive acyclic content revision maps',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'tm-staff-revisions-'));
 try{
  const assets=path.join(root,'assets');fs.mkdirSync(assets);
  for(const name of ['app.js','admin-app.bundle.js'])fs.writeFileSync(path.join(assets,name),'const MF_ASSET_REVISIONS = {};');
  fs.writeFileSync(path.join(assets,'other.js'),'// synthetic');
  const revisions=prepareAssetRevisions(root,'test');
  const hash=name=>crypto.createHash('sha256').update(fs.readFileSync(path.join(assets,name))).digest('hex').slice(0,12);
  const map=name=>JSON.parse(fs.readFileSync(path.join(assets,name),'utf8').match(/const MF_ASSET_REVISIONS = (\{[^;]*\});/)[1]);
  const staff=map('admin-app.bundle.js'),shared=map('app.js');
  assert.equal(staff['/assets/other.js'],hash('other.js'));
  assert.equal(staff['/assets/admin-app.bundle.js'],undefined);
  assert.equal(staff['/assets/app.js'],undefined);
  assert.equal(shared['/assets/admin-app.bundle.js'],hash('admin-app.bundle.js'));
  assert.equal(revisions['/assets/app.js'],hash('app.js'));
 }finally{
  const resolved=fs.realpathSync(root),parent=fs.realpathSync(os.tmpdir());
  if(path.dirname(resolved)===parent&&path.basename(resolved).startsWith('tm-staff-revisions-'))fs.rmSync(resolved,{recursive:true,force:true});
 }
});

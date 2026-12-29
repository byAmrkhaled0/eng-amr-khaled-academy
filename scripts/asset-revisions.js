'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const digest=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0,12);
function filesUnder(dir){
  if(!fs.existsSync(dir))return [];
  return fs.readdirSync(dir,{withFileTypes:true}).flatMap(entry=>{
    const file=path.join(dir,entry.name);
    return entry.isDirectory()?filesUnder(file):entry.isFile()?[file]:[];
  });
}
function prepareAssetRevisions(dist,version){
  const files=filesUnder(path.join(dist,'assets'));
  const key=file=>'/'+path.relative(dist,file).split(path.sep).join('/');
  const byPath=new Map(files.map(file=>[key(file),file]));
  // CSS references resolve relative to the stylesheet. Fingerprint their
  // underlying images/fonts before hashing the stylesheet itself.
  for(const file of files.filter(file=>file.endsWith('.css'))){
    const base='https://local.test'+key(file);
    const source=fs.readFileSync(file,'utf8');
    const updated=source.replace(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/g,(original,quote,ref)=>{
      if(/^(?:#|data:|https?:|\/\/)/i.test(ref))return original;
      const url=new URL(ref,base),target=byPath.get(url.pathname);
      if(!target||target.endsWith('.css')||target.endsWith('.js'))return original;
      url.searchParams.set('rev',digest(target));
      const relative=ref.split(/[?#]/,1)[0];
      return `url(${quote}${relative}${url.search}${url.hash}${quote})`;
    });
    if(updated!==source)fs.writeFileSync(file,updated);
  }
  const app=byPath.get('/assets/app.js');
  const revisions=Object.fromEntries([...byPath].filter(([,file])=>file!==app).map(([name,file])=>[name,digest(file)]));
  if(app){
    const source=fs.readFileSync(app,'utf8');
    if(source.includes('const MF_ASSET_REVISIONS = {};')){
      fs.writeFileSync(app,source.replace('const MF_ASSET_REVISIONS = {};',`const MF_ASSET_REVISIONS = ${JSON.stringify(revisions)};`));
    }
    revisions['/assets/app.js']=digest(app);
  }
  for(const name of fs.readdirSync(dist).filter(name=>name.endsWith('.html'))){
    const file=path.join(dist,name),source=fs.readFileSync(file,'utf8');
    const updated=source.replace(/((?:src|href)=["'])(\/?assets\/[^"'?#]+)(?:\?[^"'#]*)?(#[^"']*)?(["'])/g,(all,prefix,asset,hash,quote)=>{
      const revision=revisions['/'+asset.replace(/^\//,'')];
      return revision?`${prefix}${asset}?v=${version}&rev=${revision}${hash||''}${quote}`:all;
    });
    fs.writeFileSync(file,updated);
  }
  for(const name of ['site-manifest.json','teacher-manifest.json']){
    const file=path.join(dist,name);if(!fs.existsSync(file))continue;
    const manifest=JSON.parse(fs.readFileSync(file,'utf8'));
    const versionIcon=icon=>{const revision=revisions[icon.src];if(revision)icon.src+=`?v=${version}&rev=${revision}`;};
    (manifest.icons||[]).forEach(versionIcon);
    (manifest.shortcuts||[]).forEach(shortcut=>(shortcut.icons||[]).forEach(versionIcon));
    fs.writeFileSync(file,JSON.stringify(manifest,null,2));
  }
  return revisions;
}
function shellDependencies(dist,worker,revisions){
  const dependencies=new Set();
  for(const [,asset] of worker.matchAll(/["'](\/assets\/[^"']+\.css)["']/g)){
    const file=path.join(dist,asset);if(!fs.existsSync(file))continue;
    const css=fs.readFileSync(file,'utf8');
    for(const [, ,ref] of css.matchAll(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/g)){
      if(/^(?:#|data:|https?:|\/\/)/i.test(ref))continue;
      const name=new URL(ref,'https://local.test'+asset).pathname;
      if(revisions[name])dependencies.add(name);
    }
  }
  return [...dependencies].sort();
}
module.exports={prepareAssetRevisions,shellDependencies};

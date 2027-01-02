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
  // Fingerprint the staff runtime after injecting its dependency map. Exclude
  // itself and app.js to keep the hashes acyclic.
  const staffApp=byPath.get('/assets/admin-app.bundle.js');
  if(staffApp){
    const source=fs.readFileSync(staffApp,'utf8');
    if(!source.includes('const MF_ASSET_REVISIONS = {};'))throw Error('Missing staff asset revision map');
    const staffRevisions={...revisions};
    delete staffRevisions['/assets/admin-app.bundle.js'];
    fs.writeFileSync(staffApp,source.replace('const MF_ASSET_REVISIONS = {};',`const MF_ASSET_REVISIONS = ${JSON.stringify(staffRevisions)};`));
    revisions['/assets/admin-app.bundle.js']=digest(staffApp);
  }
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
  // Bundles exist only in dist. Discover them from the HTML pages actually
  // included in APP_SHELL, keeping the teacher's lazy admin bundle out of
  // first-install traffic.
  const shell=worker.match(/const APP_SHELL = \[([\s\S]*?)\];/)?.[1]||'';
  for(const [,page] of shell.matchAll(/["'](\/[^"'?#]+\.html)["']/g)){
    const file=path.join(dist,page);
    if(!fs.existsSync(file))continue;
    const html=fs.readFileSync(file,'utf8');
    for(const [,ref] of html.matchAll(/(?:src|href)=["'](\/??assets\/[^"'?#]+\.bundle\.(?:css|js))(?:[?#][^"']*)?["']/gi)){
      const name='/'+ref.replace(/^\//,'');
      if(!revisions[name])throw Error('Missing offline shell bundle: '+name);
      dependencies.add(name);
    }
  }
  const styles=new Set([...worker.matchAll(/["'](\/assets\/[^"']+\.css)["']/g)].map(match=>match[1]));
  for(const name of dependencies)if(name.endsWith('.css'))styles.add(name);
  for(const asset of styles){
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

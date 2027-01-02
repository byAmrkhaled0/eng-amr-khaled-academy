'use strict';
const fs=require('node:fs'),path=require('node:path');
function injectAdminPreload(dist,revisions,version){
  const file=path.join(dist,'teacher-login.html');
  if(!fs.existsSync(file))return;
  const html=fs.readFileSync(file,'utf8'),assets=[];
  for(const name of ['admin-core.bundle.css','admin-core.bundle.js','admin-app.bundle.js']){
    const match=[...html.matchAll(/(?:src|href)="([^"]+)"/g)]
      .map(m=>m[1].replace(/&amp;/g,'&')).find(url=>url.split('?')[0].endsWith('/'+name));
    if(!match)throw Error('Missing admin preload asset: '+name);
    assets.push({url:match,as:name.endsWith('.css')?'style':'script'});
  }
  const revision=revisions['/assets/admin-preload.js'];
  if(!revision)throw Error('Missing admin preload revision');
  const data=JSON.stringify(assets).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;');
  const tag='<script src="assets/admin-preload.js?v='+version+'&rev='+revision+'" data-assets="'+data+'"></script>';
  const theme=/<script\b[^>]*src="assets\/theme-init\.js[^"]*"[^>]*><\/script>/i;
  if(!theme.test(html))throw Error('Missing theme initialization');
  fs.writeFileSync(file,html.replace(theme,match=>match+'\n'+tag));
}
module.exports={injectAdminPreload};

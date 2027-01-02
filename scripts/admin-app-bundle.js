'use strict';
// Build a staff-only variant of the shared runtime. Keep declarations reachable
// from staff scripts, inline handlers and top-level initialization. String
// literals and comments are scanned too, deliberately retaining extra names.
const fs=require('node:fs'),path=require('node:path'),acorn=require('acorn');
function buildAdminApp(dist){
  const htmlFile=path.join(dist,'teacher-login.html');
  if(!fs.existsSync(htmlFile))return;
  let html=fs.readFileSync(htmlFile,'utf8');
  const file=path.join(dist,'assets/app.js'),source=fs.readFileSync(file,'utf8');
  const parse=text=>acorn.parse(text,{ecmaVersion:'latest',sourceType:'script',allowHashBang:true});
  const init=parse(source).body.find(node=>node.type==='FunctionDeclaration'&&node.id?.name==='init');
  if(!init)throw Error('Missing shared init');
  const staffInit="function init(){if(window.__tmPageInitialized)return;window.__tmPageInitialized=true;"+
    "setupInteractionPerformance();setupFastNavigationPrefetch();setupValidationFeedback();setupDuplicateSubmitGuard();"+
    "bindLocalizedDigits();registerServiceWorker();setupClientErrorReporting();"+
    "setupTheme();setupImageLazyLoading();setupPWAInstall();setupAccessibleDialogs();hydrateIcons();}";
  const text=source.slice(0,init.start)+staffInit+source.slice(init.end);
  const body=parse(text).body;
  const declarations=new Map(body.filter(n=>n.type==='FunctionDeclaration'&&n.id).map(n=>[n.id.name,n]));
  const names=value=>new Set(value.match(/[A-Za-z_$][\w$]*/g)||[]);
  let roots=html,at=0;
  for(const node of [...declarations.values()].sort((a,b)=>a.start-b.start)){
    roots+=text.slice(at,node.start);at=node.end;
  }
  roots+=text.slice(at);
  const scripts=new Set([...html.matchAll(/<script\b[^>]*\bsrc=["']\/?assets\/([^"'?#]+)[^"']*["']/gi)].map(m=>m[1]));
  for(const name of scripts){
    if(name==='app.js')continue;
    const target=path.join(dist,'assets',name);
    if(fs.existsSync(target)&&target.endsWith('.js'))roots+='\n'+fs.readFileSync(target,'utf8');
  }
  const queue=[...names(roots)].filter(name=>declarations.has(name)),keep=new Set(queue);
  while(queue.length){
    const node=declarations.get(queue.pop());
    for(const name of names(text.slice(node.start,node.end))){
      if(declarations.has(name)&&!keep.has(name)){keep.add(name);queue.push(name);}
    }
  }
  const missing=require('./admin-dynamic-contract').missingDynamicFunctions(roots,declarations,keep);
  if(missing.length)throw Error('Missing dynamic staff actions: '+missing.join(','));
  let result=text;
  for(const [name,node] of [...declarations].sort((a,b)=>b[1].start-a[1].start)){
    if(!keep.has(name))result=result.slice(0,node.start)+result.slice(node.end);
  }
  if(!keep.has('init')||result.length>=source.length)throw Error('Staff runtime specialization failed');
  fs.writeFileSync(path.join(dist,'assets/admin-app.bundle.js'),result);
  const pattern=/(<script\b[^>]*\bsrc=["'])\/?assets\/app\.js(?:\?[^"']*)?(["'])/i;
  if(!pattern.test(html))throw Error('Missing staff shared runtime');
  html=html.replace(pattern,'$1assets/admin-app.bundle.js$2');
  fs.writeFileSync(htmlFile,html);
}
module.exports={buildAdminApp};

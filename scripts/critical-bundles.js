'use strict';
// Build-only bundles. Keep source modules separate for local development and
// section-level loading. All inputs live in assets/, so CSS URLs retain their base.
const fs=require('node:fs'),path=require('node:path');
const adminScripts=['admin.js','v53-upgrades.js','v55-admin.js','v56-fixes.js',
  'v63-admin-experience.js','v64-admin-operations.js','v638-admin-recovery.js'];
const adminStyles=['lesson-summary.css','site.css','v55.css','v56.css','v60-technominds.css',
  'v61-design.css','v65-redesign.css','v67-learning-hub.css','v674-admin.css'];
const studentStyles=['site.css','v55.css','v56.css','v60-technominds.css','v61-design.css',
  'v65-redesign.css','v67-learning-hub.css','portal-experience.css','public-redesign.css','public-experience.css','lesson-summary.css'];
function buildCriticalBundles(dist){
  const assets=path.join(dist,'assets');
  function bundle(page,names,output,kind){
    const file=path.join(dist,page);
    // Small build fixtures may contain only a public page. The release
    // verifier independently requires every production page.
    if(!fs.existsSync(file))return;
    const html=fs.readFileSync(file,'utf8');
    const pattern=kind==='js'?/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>\s*<\/script>/gi:/<link\b[^>]*>/gi;
    const found=[];
    const updated=html.replace(pattern,(tag,src)=>{
      if(kind==='css')src=tag.match(/\bhref=["']([^"']+)["']/i)?.[1];
      const name=src?.split(/[?#]/)[0].replace(/^\/?assets\//,'');
      if(!names.includes(name)||/\bdata-admin-sections\s*=/i.test(tag))return tag;
      found.push(name);
      if(found.length!==1)return '';
      return kind==='js'?'<script defer src="assets/'+output+'"></script>':
        '<link rel="stylesheet" href="assets/'+output+'">';
    });
    if(found.join('|')!==names.join('|'))throw Error('Unexpected bundle order in '+page+': '+found.join(','));
    const sources=names.map(name=>{
      const source=fs.readFileSync(path.join(assets,name),'utf8').replace(/^\uFEFF/,'');
      if(kind==='css'&&/@(?:import|charset|namespace)\b/i.test(source))throw Error('Unsupported CSS directive in '+name);
      return source;
    });
    // Script separators prevent adjacent expressions from being joined.
    fs.writeFileSync(path.join(assets,output),sources.join(kind==='js'?'\n;\n':'\n')+'\n');
    fs.writeFileSync(file,updated);
  }
  bundle('teacher-login.html',adminScripts,'admin-core.bundle.js','js');
  bundle('teacher-login.html',adminStyles,'admin-core.bundle.css','css');
  bundle('student.html',studentStyles,'student-core.bundle.css','css');
  bundle('parent.html',studentStyles.slice(0,-1),'parent-core.bundle.css','css');
}
module.exports={buildCriticalBundles,adminScripts,adminStyles,studentStyles};

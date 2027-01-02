'use strict';
// Regenerate from the original brand artwork. Install the locked functions
// dependencies or make the locked sharp package available through NODE_PATH.
const fs=require('node:fs'),path=require('node:path');
const {createRequire}=require('node:module');
const root=path.resolve(__dirname,'..');
const sharp=createRequire(path.join(root,'functions','package.json'))('sharp');
const assets=path.join(root,'assets');
const shield=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 112"><path d="M50 6 91 23v35c0 22-17 39-41 49C26 97 9 80 9 58V23Z" fill="#071a30" stroke="#00d5f4" stroke-width="9" stroke-linejoin="round"/><path d="m32 55 13 13 25-28" fill="none" stroke="#00d5f4" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/></svg>');
async function render(admin,maskable,size){
  // The lower wordmark starts at y=432 in the 512px original.
  const head=await sharp(path.join(assets,'technominds-logo.png'))
    .extract({left:100,top:6,width:324,height:426})
    .resize({height:maskable?340:448}).png().toBuffer({resolveWithObject:true});
  const bg=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><defs><radialGradient id="n" cx="45%" cy="30%" r="85%"><stop stop-color="#092744"/><stop offset="1" stop-color="#031326"/></radialGradient></defs><path fill="url(#n)" d="M0 0h512v512H0z"/></svg>');
  const layers=[{input:head.data,left:Math.round((512-head.info.width)/2)-(maskable?4:admin?20:0),top:Math.round((512-head.info.height)/2)-(maskable?20:0)}];
  if(admin){
    const badge=await sharp(shield).resize(maskable?60:91,maskable?67:102).png().toBuffer();
    layers.push({input:badge,left:maskable?345:389,top:maskable?313:369});
  }
  return sharp(bg).composite(layers).png().toBuffer().then(b=>sharp(b).resize(size,size).png().toBuffer());
}
(async()=>{
  for(const admin of [false,true]){
    const prefix=admin?'teacher-pwa-icon':'pwa-icon';
    for(const [suffix,size,maskable] of [['192',192,false],['512',512,false],['maskable-512',512,true],['apple-touch',180,true]]){
      fs.writeFileSync(path.join(assets,prefix+'-'+suffix+'.png'),await render(admin,maskable,size));
    }
  }
})().catch(error=>{console.error(error);process.exitCode=1;});

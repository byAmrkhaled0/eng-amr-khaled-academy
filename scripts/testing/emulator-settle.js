'use strict';
// Optional local qualification barrier. The runner owns the loopback monitor.
// A quiet window starts after the caller's write, allowing queued events to start.
async function waitForEmulatorQuiet(){
 const url=process.env.TM_EMULATOR_SETTLE_URL;if(!url)return;
 if(process.env.GCLOUD_PROJECT!=='demo-technominds'||!/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST||'')||!/^http:\/\/127\.0\.0\.1:\d+$/.test(url))throw Error('Local demo monitor required');
 const start=Date.now(),deadline=start+120000;
 while(Date.now()<deadline){
  const response=await fetch(url,{signal:AbortSignal.timeout(3000)});if(!response.ok)throw Error('Emulator monitor unavailable');
  const status=await response.json();
  if(status.errors>0)throw Error("Emulator function dispatch failed; inspect the server log");
  if(status.ready&&status.active===0&&status.quietMs>=2200&&Date.now()-start>=2200)return;
  await new Promise(resolve=>setTimeout(resolve,250));
 }
 throw Error('Background emulator work did not settle');
}
module.exports={waitForEmulatorQuiet};

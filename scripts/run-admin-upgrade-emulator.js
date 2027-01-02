'use strict';
const {spawnSync}=require('node:child_process');
async function main(){
  const hub=process.env.FIREBASE_EMULATOR_HUB;
  if(!/^127\.0\.0\.1:\d+$/.test(hub||''))throw Error('Local emulator hub required.');
  const response=await fetch('http://'+hub+'/emulators');
  if(!response.ok)throw Error('Could not discover local emulators.');
  const {functions}=await response.json();
  if(!functions||!['127.0.0.1','localhost'].includes(functions.host)||!Number.isInteger(functions.port))throw Error('Local Functions emulator required.');
  const result=spawnSync(process.execPath,['--test','scripts/admin-upgrade.emulator.test.js'],{
    stdio:'inherit',env:{...process.env,FUNCTIONS_EMULATOR_HOST:'127.0.0.1:'+functions.port}
  });
  if(result.error)throw result.error;
  process.exitCode=result.status??1;
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});

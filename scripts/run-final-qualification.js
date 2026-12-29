'use strict';
const {spawn}=require('node:child_process'),fs=require('node:fs'),path=require('node:path');
const {waitForEmulatorQuiet}=require('./testing/emulator-settle');
if(process.env.GCLOUD_PROJECT!=='demo-technominds'||!/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST||'')||!process.env.TM_EMULATOR_SETTLE_URL)throw Error('Local monitored demo emulators required');
for(const key of ['FIREBASE_AUTH_EMULATOR_HOST','FIREBASE_STORAGE_EMULATOR_HOST','FUNCTIONS_EMULATOR_HOST']){
 if(!/^127\.0\.0\.1:\d+$/.test(process.env[key]||''))throw Error('Local emulator required: '+key);
}
const original=fs.readFileSync(path.join(__dirname,'run-reliability-integration.js'),'utf8');
const list=original.match(/for\(const file of (\[[^\n]+\])\)/);
if(!list)throw Error('Cannot read existing integration suite list');
const files=JSON.parse(list[1].replace(/'/g,'"')).concat(['phase5-bank.emulator.test.js','admin-upgrade.emulator.test.js','exam-recovery-v7007.emulator.test.js','exam-recovery-v7007.security.integration.test.js','backup-closure.emulator.test.js','backup-callables-closure.emulator.test.js','homework-contract-closure.emulator.test.js']);
// Run the large triggered fixture last to avoid a bulk deletion event storm.
files.splice(files.indexOf('review.integration.test.js'),1);files.push('review.integration.test.js');
(async()=>{
 let failed=0;
 for(const file of files){
  await waitForEmulatorQuiet();
  const response=await fetch('http://'+process.env.FIRESTORE_EMULATOR_HOST+'/emulator/v1/projects/demo-technominds/databases/(default)/documents',{method:'DELETE'});
  if(!response.ok)throw Error('Disposable demo reset failed');
  await waitForEmulatorQuiet();
  console.log('QUALIFICATION SUITE:',file);
  const code=await new Promise((resolve,reject)=>{const p=spawn(process.execPath,['--test',path.join(__dirname,file)],{stdio:'inherit',env:process.env});p.on('error',reject);p.on('exit',resolve);});
  if(code!==0)failed++;
 }
 await waitForEmulatorQuiet();
 console.log('QUALIFICATION SUMMARY:',JSON.stringify({suites:files.length,failed}));process.exitCode=failed?1:0;
})().catch(e=>{console.error(e);process.exitCode=1;});


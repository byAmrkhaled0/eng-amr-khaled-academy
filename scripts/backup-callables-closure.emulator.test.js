'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),zlib=require('node:zlib'),crypto=require('node:crypto');
if(process.env.GCLOUD_PROJECT!=='demo-technominds'||!/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST||'')||!/^127\.0\.0\.1:\d+$/.test(process.env.FUNCTIONS_EMULATOR_HOST||'')||!/^127\.0\.0\.1:\d+$/.test(process.env.FIREBASE_AUTH_EMULATOR_HOST||'')||!/^127\.0\.0\.1:\d+$/.test(process.env.FIREBASE_STORAGE_EMULATOR_HOST||''))throw Error('Isolated demo emulators only');
const requireFunctions=require('node:module').createRequire(require('node:path').resolve(__dirname,'../functions/package.json'));
const admin=requireFunctions('firebase-admin');
const {Timestamp,GeoPoint,DocumentReference}=requireFunctions('firebase-admin/firestore');
const functions=require('../functions/entry');
const db=admin.firestore(),bucket=admin.storage().bucket(),base=('http://'+process.env.FUNCTIONS_EMULATOR_HOST+'/demo-technominds/europe-west1/');
let token,nonstaff,manual,scheduled;
async function request(name,data={},bearer){
 const r=await fetch(base+name,{method:'POST',headers:{'content-type':'application/json',...(bearer?{authorization:'Bearer '+bearer}:{})},body:JSON.stringify({data}),signal:AbortSignal.timeout(180000)});
 const j=await r.json();return {status:r.status,...j};
}
async function call(name,data={},bearer=token){const r=await request(name,data,bearer);assert.equal(r.status,200,JSON.stringify(r.error||r.status));assert(!r.error);return r.result;}
async function signIn(uid,role){
 const email=uid+'@example.test',password='Local-only-12345';
 try{await admin.auth().createUser({uid,email,password,emailVerified:true});}catch(e){if(e.code!=='auth/uid-already-exists'&&e.code!=='auth/email-already-exists')throw e;}
 await admin.auth().setCustomUserClaims(uid,role==='admin'?{admin:true}:{});
 await db.doc('users/'+uid).set({role,active:true,email});
 const r=await fetch('http://127.0.0.1:'+require('./testing/emulator-ports').emulatorPort('FIREBASE_AUTH_EMULATOR_HOST')+'/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-local-only',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true})});
 const j=await r.json();assert(j.idToken,JSON.stringify(j.error||r.status));return j.idToken;
}
async function unpack(name){const [bytes]=await bucket.file(name).download();return JSON.parse(zlib.gunzipSync(bytes));}
async function legacy(name,collections,version=2){const p={schemaVersion:63,backupFormatVersion:version,project:'demo-technominds',collections};await bucket.file(name).save(zlib.gzipSync(Buffer.from(JSON.stringify(p))),{resumable:false,contentType:'application/gzip'});return name;}
test('actual callable backup integrity and authorization', {timeout:600000},async t=>{
 await t.test('seed isolated staff and typed nested documents',async()=>{
  token=await signIn('backup-admin','admin');nonstaff=await signIn('backup-student','student');
  const ref=db.doc('reviews/typed-target');await ref.set({label:'target'});
  await db.doc('reviews/typed-root').set({at:new Timestamp(1700000000,123456000),point:new GeoPoint(30.1,31.2),bytes:Buffer.from([0,1,254,255]),reference:ref,nested:{list:[{ref,point:new GeoPoint(1,2)}]}});
  await db.doc('reviews/typed-root/notes/child').set({text:'nested'});
  await db.doc('reviews/missing-parent/notes/orphan').set({text:'orphan'});
 });
 await t.test('manual creation, list, signed download contract and gzip integrity',async()=>{
  manual=await call('createBackupNow');assert.match(manual.name,/^automatic-backups\//);
  const list=await call('listAutomaticBackups');assert(list.backups.some(b=>b.name===manual.name));
  const link=await call('getBackupDownloadUrl',{name:manual.name});const url=new URL(link.url);assert.equal(url.hostname,'127.0.0.1');assert.equal(url.port,String(require('./testing/emulator-ports').emulatorPort('FIREBASE_STORAGE_EMULATOR_HOST')));const download=await fetch(url);assert(download.ok,'download '+download.status);const downloaded=await download.arrayBuffer();const [stored]=await bucket.file(manual.name).download();assert.deepEqual(Buffer.from(downloaded),stored);
  const p=await unpack(manual.name);assert.equal(p.backupFormatVersion,3);
  const row=p.collections.reviews.find(x=>x.id==='typed-root');assert.equal(row.data.at.__mfType,'timestamp');assert.equal(row.data.point.__mfType,'geopoint');assert.equal(row.data.bytes.__mfType,'bytes');assert.equal(row.data.reference.__mfType,'reference');assert.equal(row.subcollections.notes[0].data.text,'nested');
  assert(p.collections.reviews.some(x=>x.id==='missing-parent'&&x.exists===false&&x.subcollections.notes.length));
  assert.equal(p.manifest.sha256,require('../functions/lib/backup').digest(p.collections));
 });
 await t.test('scheduled export handler creates a scheduled backup (scheduler transport unavailable)',async()=>{
  await functions.scheduledPlatformBackup.run({scheduleTime:new Date().toISOString(),jobName:'local-synthetic-schedule'});
  const list=await call('listAutomaticBackups');scheduled=list.backups.find(x=>x.name.endsWith('-scheduled.json.gz'));assert(scheduled);
  assert.equal((await unpack(scheduled.name)).reason,'scheduled');
 });
 await t.test('unauthorized and nonstaff endpoints denied',async()=>{
  for(const name of ['createBackupNow','listAutomaticBackups','getBackupDownloadUrl','previewAutomaticBackup','restoreAutomaticBackup']){
   for(const bearer of [null,nonstaff]){const r=await request(name,{name:manual.name,confirmation:'RESTORE-MERGE',planId:'invalid'},bearer);assert([401,403].includes(r.status),name+' '+r.status);}
  }
 });
 await t.test('authorized restore round trips typed data, children and safety backup',async()=>{
  const ref=db.doc('reviews/typed-root');await ref.set({changed:true});await db.doc('reviews/typed-root/notes/child').set({text:'changed'});
  const preview=await call('previewAutomaticBackup',{name:manual.name});assert(preview.writes>0);
  const result=await call('restoreAutomaticBackup',{name:manual.name,confirmation:'RESTORE-MERGE',planId:preview.planId});assert(result.ok);assert(result.safetyBackup&&result.completedWrites===preview.writes);
  assert((await bucket.file(result.safetyBackup).exists())[0]);
  const d=(await ref.get()).data();assert(d.at instanceof Timestamp);assert.equal(d.at.nanoseconds,123456000);assert(d.point instanceof GeoPoint);assert.deepEqual([...d.bytes],[0,1,254,255]);assert(d.reference instanceof DocumentReference);assert.equal(d.reference.path,'reviews/typed-target');assert(d.nested.list[0].point instanceof GeoPoint);
  assert.equal((await db.doc('reviews/typed-root/notes/child').get()).data().text,'nested');
  assert.equal((await db.doc('reviews/missing-parent/notes/orphan').get()).data().text,'orphan');
  const run=(await db.doc('_restore_runs/'+result.runId).get()).data();assert.equal(run.status,'complete');assert.equal(run.completedWrites,result.completedWrites);
 });
 await t.test('stale preview rejected without overwriting current data',async()=>{
  const preview=await call('previewAutomaticBackup',{name:manual.name});await db.doc('reviews/typed-root').update({changed:'newer'});
  const r=await request('restoreAutomaticBackup',{name:manual.name,confirmation:'RESTORE-MERGE',planId:preview.planId},token);assert.equal(r.status,400);assert.equal((await db.doc('reviews/typed-root').get()).data().changed,'newer');
 });
 await t.test('legacy v2 backup and financial conflict protection',async()=>{
  await db.doc('payments/backup-financial').set({amount:200});
  const bad=await legacy('automatic-backups/closure-conflict.json.gz',{payments:[{id:'backup-financial',data:{amount:100}}]});
  const plan=await call('previewAutomaticBackup',{name:bad});assert.equal(plan.financialConflictCount,1);
  const r=await request('restoreAutomaticBackup',{name:bad,confirmation:'RESTORE-MERGE',planId:plan.planId},token);assert(r.status!==200);assert.equal((await db.doc('payments/backup-financial').get()).data().amount,200);
  const good=await legacy('automatic-backups/closure-legacy.json.gz',{reviews:[{id:'legacy-restored',data:{at:{__mfType:'timestamp',iso:'2020-01-01T00:00:00.000Z'},point:{__mfType:'geopoint',latitude:3,longitude:4}}}]});
  const p=await call('previewAutomaticBackup',{name:good});const result=await call('restoreAutomaticBackup',{name:good,confirmation:'RESTORE-MERGE',planId:p.planId});assert(result.ok);
  const d=(await db.doc('reviews/legacy-restored').get()).data();assert(d.at instanceof Timestamp&&d.point instanceof GeoPoint);
 });
 await t.test('failed second batch reports committed writes and retains safety backup',async()=>{
  const rows=Array.from({length:301},(_,i)=>({id:'partial-'+String(i).padStart(3,'0'),data:i===300?{nested:[[1]]}:{value:i}}));
  const name=await legacy('automatic-backups/closure-partial.json.gz',{reviews:rows});
  const preview=await call('previewAutomaticBackup',{name});
  const r=await request('restoreAutomaticBackup',{name,confirmation:'RESTORE-MERGE',planId:preview.planId},token);assert(r.status!==200);
  assert((await db.doc('reviews/partial-299').get()).exists);assert(!(await db.doc('reviews/partial-300').get()).exists);
  const runs=await db.collection('_restore_runs').where('status','==','failed').get();
  const run=runs.docs.map(d=>d.data()).find(d=>d.completedWrites===300);assert(run);assert((await bucket.file(run.safetyBackup).exists())[0]);
 });

});

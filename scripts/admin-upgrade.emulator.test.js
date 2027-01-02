'use strict';
// Run only against the Auth, Firestore, Storage and Functions emulators.
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
for(const key of ['FIREBASE_AUTH_EMULATOR_HOST','FIRESTORE_EMULATOR_HOST','FIREBASE_STORAGE_EMULATOR_HOST','FUNCTIONS_EMULATOR_HOST']){
  if(!/^127\.0\.0\.1:\d+$/.test(process.env[key]||''))throw Error('Local emulator required: '+key);
}
const admin=require('../functions/node_modules/firebase-admin');
const project='demo-technominds',app=admin.initializeApp({projectId:project,storageBucket:project+'.appspot.com'});
const db=app.firestore(),suffix=crypto.randomUUID().slice(0,12),id='qa-lesson-'+suffix,code='QA'+suffix.toUpperCase(),other='QB'+suffix.toUpperCase();
const token=crypto.randomBytes(32).toString('base64url'),otherToken=crypto.randomBytes(32).toString('base64url');
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
let png;
let uid,authToken,path='';
async function call(name,data,authorized=false){
  const start=performance.now();
  const res=await fetch('http://'+process.env.FUNCTIONS_EMULATOR_HOST+'/'+project+'/europe-west1/'+name,{
    method:'POST',headers:{'content-type':'application/json',...(authorized?{authorization:'Bearer '+authToken}:{})},body:JSON.stringify({data})
  });const raw=await res.text();
  if(name==='getLessonSummaryImage')console.log('IMAGE_METRIC',JSON.stringify({status:res.status,responseBytes:Buffer.byteLength(raw),latencyMs:Math.round(performance.now()-start)}));
  return {status:res.status,body:JSON.parse(raw)};
}
test.before(async()=>{
  png=(await require('../functions/node_modules/sharp')({create:{width:2,height:2,channels:3,background:'blue'}}).png().toBuffer()).toString('base64');
  const email='qa-summary-'+suffix+'@example.test',password='Local-QA-Only-6349';
  const user=await app.auth().createUser({email,password,emailVerified:true});uid=user.uid;
  await app.auth().setCustomUserClaims(uid,{admin:true});
  const result=await fetch('http://'+process.env.FIREBASE_AUTH_EMULATOR_HOST+'/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=local',{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true})
  });authToken=(await result.json()).idToken;assert.ok(authToken);
  const now=admin.firestore.Timestamp.now(),expiresAt=admin.firestore.Timestamp.fromMillis(Date.now()+1200000);
  const batch=db.batch();
  batch.set(db.doc('users/'+uid),{role:'admin',active:true});
  for(const [studentCode,group,session] of [[code,'A',token],[other,'B',otherToken]]){
    batch.set(db.doc('students/'+studentCode),{studentCode,grade:'أساسيات برمجة',group,active:true,contentAccessMode:'full'});
    batch.set(db.doc('_portal_sessions/'+hash(session)),{studentCode,mode:'student',createdAt:now,expiresAt});
  }
  batch.set(db.doc('lectures/'+id),{title:'QA',grade:'أساسيات برمجة',group:'A',status:'published',published:true,active:true});
  batch.set(db.doc('materials/'+id),{title:'QA practical',lectureCategory:'practical',resourceType:'practical-lecture',grade:'أساسيات برمجة',group:'A',status:'published',published:true,active:true});
  batch.set(db.doc('assignments/'+id),{title:'QA homework',grade:'أساسيات برمجة',group:'A',published:true,active:true});
  batch.set(db.doc('exams/'+id),{title:'QA exam',grade:'أساسيات برمجة',group:'A',published:true,active:true});
  await batch.commit();
});

test('rejection hides a pending registration and cannot disable an enrolled student',async()=>{
  const pending=String(71000000+crypto.randomInt(1000000)),approved=String(72000000+crypto.randomInt(1000000));
  const batch=db.batch();
  for(const [studentCode,active,approvalStatus] of [[pending,false,'قيد التسجيل'],[approved,true,'تم القبول والتسجيل كطالب']]){
    batch.set(db.doc('students/'+studentCode),{studentCode,name:'Synthetic '+studentCode,active,approvalStatus});
    batch.set(db.doc('student_portal/'+studentCode),{studentCode,active});
    batch.set(db.doc('parent_portal/'+studentCode),{studentCode,active});
    batch.set(db.doc('bookings/'+studentCode),{studentCode,name:'Synthetic '+studentCode,status:'قيد التسجيل'});
  }
  await batch.commit();
  assert.equal((await call('rejectBooking',{code:pending},true)).status,200);
  assert.equal((await db.doc('students/'+pending).get()).data().active,false);
  assert.equal((await db.doc('bookings/'+pending).get()).exists,false);
  assert.equal((await call('rejectBooking',{code:pending},true)).status,200);
  assert.notEqual((await call('rejectBooking',{code:approved},true)).status,200);
  assert.equal((await db.doc('students/'+approved).get()).data().active,true);
  assert.notEqual((await call('rejectBooking',{code:approved+'1'},true)).status,200);
});

test('practical lecture accepts JPEG and WebP with authorized preview and removal',async()=>{
  const sharp=require('../functions/node_modules/sharp'),base={collection:'materials',id};
  let expectedPath='';
  for(const [format,contentType] of [['jpeg','image/jpeg'],['webp','image/webp']]){
    const bytes=await sharp({create:{width:20,height:12,channels:3,background:'blue'}})[format]().toBuffer();
    const upload=await call('setLessonSummaryImage',{...base,expectedPath,base64:bytes.toString('base64'),contentType},true);
    assert.equal(upload.status,200,JSON.stringify(upload.body));expectedPath=upload.body.result.summaryImagePath;
    const image=await call('getLessonSummaryImage',{...base,studentCode:code,portalSessionToken:token});
    assert.equal(image.status,200);
    assert.equal(image.body.result.url,'data:'+contentType+';base64,'+bytes.toString('base64'));
    assert.equal((await call('getLessonSummaryImage',{...base,studentCode:other,portalSessionToken:otherToken})).status,403);
  }
  assert.equal((await call('setLessonSummaryImage',{...base,remove:true,expectedPath},true)).status,200);
});

test('assessment image integration is rejected without deleting legacy data',async()=>{
  for(const collection of ['assignments','exams']){
    const base={collection,id};
    const ref=db.collection(collection).doc(id),legacy='lesson-summaries/'+collection+'/'+id+'/12345678-1234-1234-1234-123456789abc.png';
    await ref.update({summaryImagePath:legacy});
    const uploaded=await call('setLessonSummaryImage',{...base,base64:png,contentType:'image/png',expectedPath:''},true);
    assert.equal(uploaded.status,400,JSON.stringify(uploaded.body));
    assert.equal((await call('setLessonSummaryImage',{...base,remove:true,expectedPath:legacy},true)).status,400);
    assert.equal((await call('getLessonSummaryImage',{...base,studentCode:code,portalSessionToken:token})).status,400);
    assert.equal((await ref.get()).data().summaryImagePath,legacy);
  }
});

test('missing summary storage object is reported without altering the lecture',async()=>{
  const ref=db.doc('lectures/'+id),missing='lesson-summaries/lectures/'+id+'/12345678-1234-1234-1234-123456789abc.png';
  await ref.update({summaryImagePath:missing});
  try{
    const base={collection:'lectures',id};
    const staff=await call('getLessonSummaryImage',{...base,staffPreview:true},true);
    assert.equal(staff.status,200,JSON.stringify(staff.body));
    assert.equal(staff.body.result.missing,true);assert.equal(staff.body.result.summaryImagePath,missing);
    assert.equal((await call('getLessonSummaryImage',{...base,studentCode:code,portalSessionToken:token})).status,404);
    assert.equal((await call('getLessonSummaryImage',{...base,studentCode:other,portalSessionToken:otherToken})).status,403);
    assert.equal((await ref.get()).data().summaryImagePath,missing);
  }finally{await ref.update({summaryImagePath:''});}
});
test('summary authorization, validation, replacement and removal',async()=>{
  const base={collection:'lectures',id};
  assert.equal((await call('setLessonSummaryImage',{...base,base64:png,contentType:'image/png'})).status,401);
  assert.equal((await call('setLessonSummaryImage',{...base,base64:png,contentType:'image/jpeg'},true)).status,400);
  assert.equal((await call('setLessonSummaryImage',{...base,base64:'iVBORw0KGgo=',contentType:'image/png'},true)).status,400);
  let r=await call('setLessonSummaryImage',{...base,base64:png,contentType:'image/png',expectedPath:''},true);
  assert.equal(r.status,200,JSON.stringify(r.body));path=r.body.result.summaryImagePath;assert.ok(path);
  assert.equal((await call('getLessonSummaryImage',{...base,studentCode:other,portalSessionToken:otherToken})).status,403);
  assert.equal((await call('getLessonSummaryImage',{...base,studentCode:code,portalSessionToken:token})).status,200);
  assert.equal((await call('setLessonSummaryImage',{...base,base64:png,contentType:'image/png',expectedPath:'stale'},true)).status,409);
  const replacements=await Promise.all([1,2].map(()=>call('setLessonSummaryImage',{...base,base64:png,contentType:'image/png',expectedPath:path},true)));
  assert.deepEqual(replacements.map(x=>x.status).sort(),[200,409]);
  r=replacements.find(x=>x.status===200);
  assert.notEqual(r.body.result.summaryImagePath,path);path=r.body.result.summaryImagePath;
  r=await call('setLessonSummaryImage',{...base,remove:true,expectedPath:path},true);
  assert.equal(r.status,200);assert.equal(r.body.result.summaryImagePath,'');path='';
  assert.equal((await call('getLessonSummaryImage',{...base,studentCode:code,portalSessionToken:token})).status,404);
});

test('paid search continues past an empty filtered candidate page',async()=>{
  const {studentNameKey}=require('../functions/lib/student-identity');
  const year='2026/2027',month='ديسمبر',grade='أساسيات برمجة',prefix='QA Page '+suffix;
  const base=91000000+Math.floor(Math.random()*800000),refs=[],batch=db.batch();
  for(let i=0;i<52;i++){
    const studentCode=String(base+i),name=prefix+' '+String(i).padStart(2,'0');
    const student=db.doc('students/'+studentCode);refs.push(student);
    batch.set(student,{studentCode,name,studentName:name,nameKey:studentNameKey(name),grade,active:true});
    if(i>=50){const ledger=db.doc('monthly_payments/'+hash([studentCode,year,month,grade].join('|')).slice(0,48));refs.push(ledger);
      batch.set(ledger,{studentCode,academicYear:year,month,course:grade,expectedAmount:100,paidAmount:100});}
  }
  await batch.commit();
  try{
    const q={paged:true,query:prefix,paymentStatus:'paid',academicYear:year,month};
    assert.equal((await call('searchStudentsAdmin',q)).status,401);
    const first=await call('searchStudentsAdmin',q,true);
    assert.equal(first.status,200,JSON.stringify(first.body));assert.equal(first.body.result.rows.length,0);
    const cursor=first.body.result.nextCursor;assert.ok(cursor);
    assert.equal((await call('searchStudentsAdmin',{...q,cursor,paymentStatus:'partial'},true)).status,400);
    const second=await call('searchStudentsAdmin',{...q,cursor},true);
    assert.equal(second.status,200,JSON.stringify(second.body));assert.equal(second.body.result.rows.length,2);
    assert.ok(second.body.result.rows.every(row=>row.paymentStatus==='paid'));
  }finally{const cleanup=db.batch();refs.forEach(ref=>cleanup.delete(ref));await cleanup.commit();}
});
test('large private summary survives authorized delivery without exposing other groups',async()=>{
  const sharp=require('../functions/node_modules/sharp');
  const bytes=await sharp(crypto.randomBytes(1280*720*3),{raw:{width:1280,height:720,channels:3}}).png().toBuffer();
  const base={collection:'lectures',id},hashBytes=b=>crypto.createHash('sha256').update(b).digest('hex');
  let expectedPath=(await db.doc('lectures/'+id).get()).data().summaryImagePath||'';
  const upload=await call('setLessonSummaryImage',{...base,expectedPath,base64:bytes.toString('base64'),contentType:'image/png'},true);
  assert.equal(upload.status,200);expectedPath=upload.body.result.summaryImagePath;
  try{
    assert.equal((await call('getLessonSummaryImage',{...base,studentCode:other,portalSessionToken:otherToken})).status,403);
    for(let i=0;i<10;i++){
      const start=performance.now(),result=await call('getLessonSummaryImage',{...base,studentCode:code,portalSessionToken:token});
      assert.equal(result.status,200);
      const encoded=result.body.result.url;assert.equal(hashBytes(Buffer.from(encoded.split(',')[1],'base64')),hashBytes(bytes));
      console.log('LARGE_IMAGE_METRIC',JSON.stringify({sample:i+1,imageBytes:bytes.length,responseBytes:Buffer.byteLength(JSON.stringify(result.body)),latencyMs:Math.round(performance.now()-start)}));
    }
  }finally{await call('setLessonSummaryImage',{...base,remove:true,expectedPath},true);}
});

test.after(async()=>{
  if(path)await app.storage().bucket().file(path).delete({ignoreNotFound:true}).catch(()=>{});
  const refs=['lectures/'+id,'materials/'+id,'assignments/'+id,'exams/'+id,'students/'+code,'students/'+other,'_portal_sessions/'+hash(token),'_portal_sessions/'+hash(otherToken),...(uid?['users/'+uid]:[])];
  const batch=db.batch();refs.forEach(ref=>batch.delete(db.doc(ref)));await batch.commit();
  if(uid)await app.auth().deleteUser(uid);await app.delete();
});

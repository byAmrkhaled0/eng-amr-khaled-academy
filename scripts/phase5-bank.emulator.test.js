'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
for(const key of ['FIREBASE_AUTH_EMULATOR_HOST','FIRESTORE_EMULATOR_HOST','FIREBASE_STORAGE_EMULATOR_HOST','FUNCTIONS_EMULATOR_HOST']){
  if(!/^127\.0\.0\.1:\d+$/.test(process.env[key]||''))throw Error('Local emulator required: '+key);
}
const admin=require('../functions/node_modules/firebase-admin'),project='demo-technominds';
const app=admin.initializeApp({projectId:project,storageBucket:project+'.appspot.com'}),db=app.firestore();
const id=crypto.randomUUID(),lesson='bank-lesson-'+id,code='QA'+id.replace(/-/g,'').slice(0,20).toUpperCase(),other='QB'+id.replace(/-/g,'').slice(0,20).toUpperCase(),token=crypto.randomBytes(32).toString('base64url'),otherToken=crypto.randomBytes(32).toString('base64url');
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
let authToken;
async function call(name,data,staff=false){
 const res=await fetch('http://'+process.env.FUNCTIONS_EMULATOR_HOST+'/'+project+'/europe-west1/'+name,{method:'POST',headers:{'content-type':'application/json',...(staff?{authorization:'Bearer '+authToken}:{})},body:JSON.stringify({data})});
 return {status:res.status,body:await res.json()};
}
test.before(async()=>{
 const email='qa-bank-'+id+'@example.test',password='Local-QA-Only-6349',user=await app.auth().createUser({email,password,emailVerified:true});
 await app.auth().setCustomUserClaims(user.uid,{admin:true});await db.doc('users/'+user.uid).set({role:'admin',active:true});
 const res=await fetch('http://'+process.env.FIREBASE_AUTH_EMULATOR_HOST+'/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=local',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true})});
 authToken=(await res.json()).idToken;assert.ok(authToken);
 const base={grade:'أساسيات برمجة',group:'A',status:'published',active:true,published:true,academicYear:'2026/2027',term:'الترم الأول'},batch=db.batch();
 for(const [studentCode,group,session] of [[code,'A',token],[other,'B',otherToken]]){
  batch.set(db.doc('students/'+studentCode),{studentCode,grade:base.grade,group,active:true,contentAccessMode:'full'});
  batch.set(db.doc('_portal_sessions/'+hash(session)),{studentCode,mode:'student',createdAt:admin.firestore.Timestamp.now(),expiresAt:admin.firestore.Timestamp.fromMillis(Date.now()+1200000)});
 }
 batch.set(db.doc('lectures/'+lesson),{...base,title:'QA lesson'});
 for(let i=0;i<14;i++)batch.set(db.doc('question_banks/'+id+'-'+i),{...base,id:id+'-'+i,title:'QA '+i,order:i,lectureId:lesson,lectureSource:'lectures',content:'Written',correctAnswer:'protected'});
 await batch.commit();
});
test('bounded filtered pages advance even when the first page has no matches',async()=>{
 const a=await call('listCurriculumAdmin',{collection:'question_banks',lectureId:lesson,pageSize:10,bankFilters:{query:'QA 13',status:'all'}},true);
 assert.equal(a.status,200,JSON.stringify(a.body));assert.equal(a.body.result.rows.length,0);assert.equal(a.body.result.scannedCount,10);assert.equal(a.body.result.hasMore,true);
 const b=await call('listCurriculumAdmin',{collection:'question_banks',lectureId:lesson,pageSize:10,bankFilters:{query:'QA 13',status:'all'},cursor:a.body.result.nextCursor},true);
 assert.equal(b.body.result.rows.length,1);assert.equal(b.body.result.hasMore,false);
});
test('file access denies other groups and hidden parent lectures',async()=>{
 const bank=id+'-0',ref=db.doc('question_banks/'+bank),path='curriculum/grade/question_banks/'+id+'.pdf';
 await app.storage().bucket().file(path).save(Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n'),{metadata:{contentType:'application/pdf'}});
 await ref.update({filePath:path});
 const payload={collection:'question_banks',id:bank};
 assert.equal((await call('getCurriculumFileUrl',{...payload,studentCode:other,portalSessionToken:otherToken})).status,403);
 const own=await call('getCurriculumFileUrl',{...payload,studentCode:code,portalSessionToken:token});assert.equal(own.status,200,JSON.stringify(own.body));
 await db.doc('lectures/'+lesson).update({status:'hidden',published:false,active:false});
 try{assert.equal((await call('getCurriculumFileUrl',{...payload,studentCode:code,portalSessionToken:token})).status,403);}
 finally{await db.doc('lectures/'+lesson).update({status:'published',published:true,active:true});}
});
test('new bank PDF rejects a forged header and accepts a bounded valid trailer',async()=>{
 const path='curriculum/grade/question_banks/'+id+'-bad.pdf',file=app.storage().bucket().file(path);
 await file.save(Buffer.from('%PDF-1.4\nnot a complete PDF'),{metadata:{contentType:'application/pdf'}});
 const data={title:'QA PDF',grade:'أساسيات برمجة',status:'draft',filePath:path};
 const bad=await call('upsertCurriculumEntity',{collection:'question_banks',id:id+'-upload',data},true);
 assert.equal(bad.status,400,JSON.stringify(bad.body));
 await file.save(Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n'),{metadata:{contentType:'application/pdf'}});
 const good=await call('upsertCurriculumEntity',{collection:'question_banks',id:id+'-upload',data},true);
 assert.equal(good.status,200,JSON.stringify(good.body));
});
test('archived bank cannot be republished and remains inaccessible to the student',async()=>{
 const bank=id+'-archive',path='curriculum/grade/question_banks/'+id+'-archive.pdf';
 await app.storage().bucket().file(path).save(Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n'),{metadata:{contentType:'application/pdf'}});
 const data={title:'QA archive',grade:'أساسيات برمجة',group:'A',status:'published',filePath:path,lectureId:lesson,lectureSource:'lectures'};
 const payload={collection:'question_banks',id:bank};
 assert.equal((await call('upsertCurriculumEntity',{...payload,data},true)).status,200);
 const student={...payload,studentCode:code,portalSessionToken:token};
 assert.equal((await call('getCurriculumFileUrl',student)).status,200);
 const listing=()=>call('getStudentResources',{code,portalSessionToken:token});
 const visible=await listing();assert.equal(visible.status,200,JSON.stringify(visible.body));
 assert.ok(visible.body.result.questions.some(row=>row.id===bank));
 assert.equal((await call('deleteCurriculumEntity',payload,true)).status,200);
 const ref=db.doc('question_banks/'+bank),before=(await ref.get()).data();
 assert.equal(before.archived,true);assert.ok(before.archivedAt);
 const rejected=await call('upsertCurriculumEntity',{...payload,data},true);
 assert.equal(rejected.body.error.status,'FAILED_PRECONDITION');
 const after=(await ref.get()).data();assert.equal(after.archived,true);assert.equal(after.published,false);
 assert.equal(after.status,'hidden');assert.deepEqual(after.archivedAt,before.archivedAt);
 assert.equal((await call('getCurriculumFileUrl',student)).status,403);
 const hidden=await listing();assert.equal(hidden.status,200,JSON.stringify(hidden.body));
 assert.ok(!hidden.body.result.questions.some(row=>row.id===bank));
});
test('all bank query filter combinations paginate in both directions with stable document IDs',async()=>{
 await db.doc('question_banks/'+id+'-1').update({order:2});
 for(const direction of ['asc','desc'])for(let mask=0;mask<8;mask++){
  const filters={...(mask&1?{lectureId:lesson}:{}),...(mask&2?{grade:'أساسيات برمجة'}:{}),...(mask&4?{term:'الترم الأول'}:{})};
  const args={collection:'question_banks',pageSize:10,direction,...filters};
  const first=await call('listCurriculumAdmin',args,true);
  assert.equal(first.status,200,JSON.stringify({direction,mask,body:first.body}));
  const page=first.body.result;assert.ok(page.rows.length);
  if(page.hasMore){
   assert.ok(Number.isFinite(page.nextCursor.order)&&page.nextCursor.id);
   const next=await call('listCurriculumAdmin',{...args,cursor:page.nextCursor},true);
   assert.equal(next.status,200,JSON.stringify(next.body));
   const ids=new Set(page.rows.map(row=>row.id));
   assert.ok(next.body.result.rows.every(row=>!ids.has(row.id)));
  }
  for(const row of page.rows)for(const [key,value] of Object.entries(filters))assert.equal(row[key],value);
 }
});

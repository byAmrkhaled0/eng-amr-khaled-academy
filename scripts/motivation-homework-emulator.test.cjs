const test = require('node:test');
const assert = require('node:assert/strict');

// Explicit opt-in and loopback-only. Never run against a real Firebase project.
if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:55492' ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:55491' ||
    process.env.GCLOUD_PROJECT !== 'demo-technominds') {
  throw Error('Requires the isolated demo-technominds emulators and synthetic motivation fixture');
}
const base = 'http://127.0.0.1:55494/demo-technominds/europe-west1/';
async function call(name, data, token) {
  const response = await fetch(base + name, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify({ data })
  });
  const body = await response.json();
  if (!response.ok || body.error) throw Error(name + ': ' + (body.error?.status || response.status));
  return body.result;
}
test('review updates admin, student, parent and ranking homework metrics without cross-student access', async () => {
  const admin = require('../functions/node_modules/firebase-admin');
  admin.initializeApp({ projectId: 'demo-technominds' });
  const db = admin.firestore(), authAdmin = admin.auth();
  const uid = 'motivation-integrity-test-admin', email = 'motivation-integrity@example.test', password = 'Synthetic-Only-6349';
  await authAdmin.getUser(uid).catch(async () => authAdmin.createUser({ uid, email, password, emailVerified: true }));
  await authAdmin.setCustomUserClaims(uid, { admin: true });
  await db.doc('users/' + uid).set({ role: 'admin', active: true });
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit' }).formatToParts(new Date()).map(p => [p.type, p.value]));
  const startYear = Number(parts.month) >= 9 ? Number(parts.year) : Number(parts.year) - 1;
  const academicYear = startYear + '/' + (startYear + 1), monthKey = parts.year + '-' + parts.month;
  const date = monthKey + '-01', grade = 'أساسيات برمجة', group = 'مجموعة اختبار محلية';
  const batch = db.batch();
  for (const studentCode of ['ST900001', 'ST900002']) batch.set(db.doc('students/' + studentCode), {
    studentCode, code: studentCode, parentCode: studentCode, name: 'طالب تجريبي', grade, group,
    academicYear, active: true, createdAt: new Date(Date.now() - 40 * 86400000)
  });
  for (let j = 0; j < 4; j++) batch.set(db.doc('assignments/integrity-hw-' + j), {
    title: 'واجب تجريبي', grade, group, academicYear, publishAt: date, createdAt: date, dueDate: date, published: true, totalScore: 20
  });
  for (let j = 0; j < 3; j++) batch.set(db.doc('homework_submissions/integrity-hw-' + j), {
    studentCode: 'ST900001', assignmentId: 'integrity-hw-' + j, submittedAt: date,
    completed: true, approved: true, score: 15, ...(j ? { maxScore: 20 } : {}), status: 'تم تصحيح الواجب'
  });
  await batch.commit();
  const auth = await fetch('http://127.0.0.1:55491/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true })
  }).then(r => r.json());
  assert.ok(auth.idToken);
  const ref = db.doc('homework_submissions/integrity-hw-0');
  await ref.set({ answers: [{ mark: 20 }], needsManualReview: true, approved: false }, { merge: true });
  const studentCode = 'ST900001';
  const before = await call('getStudentMonthlyReportAdmin', { studentCode, monthKey }, auth.idToken);
  assert.equal(before.homework.completionPercentage, 75);
  assert.equal(before.homework.averageGrade, 75);
  await call('reviewHomeworkSubmission', { submissionId: ref.id, awarded: { '0': 10 }, reason: 'Synthetic review' }, auth.idToken);
  const after = await call('getStudentMonthlyReportAdmin', { studentCode, monthKey }, auth.idToken);
  assert.equal(after.homework.completionPercentage, 75);
  assert.equal(after.homework.averageGrade, 66.67);
  const student = await call('getPortalStudent', { code: studentCode, mode: 'student' });
  const parent = await call('getPortalStudent', { code: studentCode, mode: 'parent' });
  assert.equal(student.monthlyReport.homework.averageGrade, after.homework.averageGrade);
  const parentReport = await call('getParentMonthlyReport', { studentCode, monthKey, portalSessionToken: parent.portalSessionToken });
  assert.equal(parentReport.homework.averageGrade, after.homework.averageGrade);
  await assert.rejects(call('getParentMonthlyReport', { studentCode: 'ST900002', monthKey, portalSessionToken: parent.portalSessionToken }));
  const month = new Intl.DateTimeFormat('ar-EG', { timeZone: 'Africa/Cairo', month: 'long' }).format(new Date());
  const ranking = await call('getMotivationLeaderboardAdmin', { academicYear, month, grade, view: 'page', search: studentCode }, auth.idToken);
  assert.equal(ranking.rows.length, 1);
  assert.equal(ranking.rows[0].homeworkPct, 75);
  assert.equal(ranking.rows[0].homeworkGradePct, 66.67);
  await assert.rejects(call('getMotivationLeaderboardAdmin', { academicYear, month, view: 'page' }));
  const freezes = await Promise.all([
    call('freezeLeaderboardMonthAdmin', { academicYear, month }, auth.idToken),
    call('freezeLeaderboardMonthAdmin', { academicYear, month }, auth.idToken)
  ]);
  assert.equal(freezes.filter(result => result.alreadyFrozen).length, 1);
  const archives = await db.collection('leaderboard_archives').where('monthKey', '==', monthKey).get();
  assert.ok(archives.docs.every(doc => doc.data().lockedAt));
  assert.ok(archives.size > 0);
});

test('cross-month review agrees in the actual report and ranking without duplicate completion', async () => {
  const admin=require('../functions/node_modules/firebase-admin');
  if(!admin.apps.length)admin.initializeApp({projectId:'demo-technominds'});
  const db=admin.firestore(),email='motivation-integrity@example.test',password='Synthetic-Only-6349';
  const auth=await fetch('http://127.0.0.1:55491/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true})
  }).then(r=>r.json());
  assert.ok(auth.idToken);
  const studentCode='ST910001',grade='أساسيات برمجة',group='مجموعة محلية',academicYear='2025/2026';
  await db.doc('students/'+studentCode).set({studentCode,code:studentCode,name:'طالب محلي',grade,group,academicYear,active:true,createdAt:'2025-01-01'});
  await db.doc('assignments/cross-month-hw').set({title:'واجب محلي',grade,group,academicYear,publishAt:'2025-11-15',dueDate:'2025-11-30',published:true,totalScore:20});
  await db.doc('homework_submissions/cross-month-hw').set({studentCode,assignmentId:'cross-month-hw',submittedAt:'2025-11-29T12:00:00Z',reviewedAt:admin.firestore.Timestamp.fromDate(new Date('2025-12-02T12:00:00Z')),score:15,maxScore:20,approved:true,completed:true});
  const november=await call('getStudentMonthlyReportAdmin',{studentCode,monthKey:'2025-11'},auth.idToken);
  const december=await call('getStudentMonthlyReportAdmin',{studentCode,monthKey:'2025-12'},auth.idToken);
  assert.equal(november.homework.submittedRequired,1);
  assert.equal(november.homework.averageGrade,null);
  assert.equal(december.homework.submittedRequired,0);
  assert.equal(december.homework.averageGrade,75);
  const ranking=await call('getMotivationLeaderboardAdmin',{academicYear,month:'ديسمبر',grade,view:'page',search:studentCode},auth.idToken);
  assert.equal(ranking.rows.length,1);
  assert.equal(ranking.rows[0].homeworkGradePct,75);
  const archive=db.doc('leaderboard_archives/closure-frozen-test');
  const frozen={monthKey:'2025-11',grade,lockedAt:'2025-12-01',rows:[{studentCode,name:'لقطة محلية',score:42}]};
  await archive.set(frozen);
  await call('getMotivationLeaderboardAdmin',{academicYear,month:'نوفمبر',grade,view:'page'},auth.idToken);
  assert.deepEqual((await archive.get()).data(),frozen);
});

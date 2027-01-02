const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateMonthlyReport } = require('../functions/lib/monthly-report');
const { motivationRankingPage, normalizeSearch } = require('../functions/lib/motivation-ranking-page');
const fs = require('node:fs');
const vm = require('node:vm');

const assignment = { id: 'hw1', totalScore: 20, dueDate: '2026-12-20' };
const report = homeworks => calculateMonthlyReport({
  monthKey: '2026-12', now: new Date('2026-12-25T12:00:00Z'),
  student: { studentCode: '100001' }, assignments: [assignment], homeworks
});

function rankingRequestFixture(){
  const source=fs.readFileSync(require('node:path').join(__dirname,'../functions/index.js'),'utf8');
  const start=source.indexOf('async function leaderboardRowsForPeriod('),end=source.indexOf('async function calculateLeaderboardRowsForPeriod(',start);
  assert.ok(start>=0&&end>start);
  const fixture={version:1,calls:[],failState:false};
  const context={leaderboardRequests:new Map(),leaderboardPeriod:(year,month)=>({monthKey:year+'-'+month}),
    leaderboardStateRef:{get:async()=>{if(fixture.failState)throw Error('unavailable');const version=fixture.version;return {exists:true,data:()=>({version})};}},
    calculateLeaderboardRowsForPeriod:(year,month,options,snapshot)=>new Promise((resolve,reject)=>fixture.calls.push({year,month,options,snapshot,resolve,reject}))};
  vm.runInNewContext(source.slice(start,end)+';globalThis.run=leaderboardRowsForPeriod;',context);
  return {...fixture,state:fixture,run:context.run};
}
const nextTurn=()=>new Promise(resolve=>setImmediate(resolve));
test('concurrent ranking reads share work only for the same version and options',async()=>{
  const f=rankingRequestFixture();
  const a=f.run('2026/2027','ديسمبر'),b=f.run('2026/2027','ديسمبر');
  await nextTurn();assert.equal(f.calls.length,1);
  f.state.version=2;
  const c=f.run('2026/2027','ديسمبر'),d=f.run('2026/2027','ديسمبر',{forceFresh:true});
  await nextTurn();assert.equal(f.calls.length,3);
  f.calls.forEach((call,i)=>call.resolve([i]));
  assert.deepEqual(await Promise.all([a,b,c,d]),[[0],[0],[1],[2]]);
});
test('failed ranking requests can retry and unknown versions never coalesce',async()=>{
  const f=rankingRequestFixture(),first=f.run('year','month');
  await nextTurn();f.calls[0].reject(Error('read failed'));await assert.rejects(first);
  f.state.failState=true;const a=f.run('year','month'),b=f.run('year','month');
  await nextTurn();assert.equal(f.calls.length,3);f.calls.slice(1).forEach(call=>call.resolve([]));await Promise.all([a,b]);
});

test('legacy graded submission uses the assignment maximum when absent on the submission', () => {
  const result = report([{ assignmentId: 'hw1', score: 15, completed: true, submittedAt: '2026-12-19' }]);
  assert.equal(result.homework.completionPercentage, 100);
  assert.equal(result.homework.averageGrade, 75);
  assert.equal(result.homework.rows[0].submission.percentage, 75);
});

test('pending grades stay unknown and a real zero grade is preserved', () => {
  assert.equal(report([{ assignmentId: 'hw1', score: 0, needsManualReview: true }]).homework.averageGrade, null);
  assert.equal(report([{ assignmentId: 'hw1', score: 0, maxScore: 20 }]).homework.averageGrade, 0);
});

test('latest authorized attempt wins without counting a second assignment', () => {
  const result = report([
    { assignmentId: 'hw1', attemptNumber: 1, score: 5, maxScore: 20 },
    { assignmentId: 'hw1', attemptNumber: 2, score: 18, maxScore: 20 }
  ]);
  assert.equal(result.homework.submittedRequired, 1);
  assert.equal(result.homework.averageGrade, 90);
});

test('a class check without an assignment does not create a second required homework', () => {
  const result = report([{ id: 'class-check', method: 'teacher_class_check', type: 'homework', completed: true, date: '2026-12-19' }]);
  assert.equal(result.homework.submittedRequired, 0);
  assert.equal(result.homework.classProgress.length, 1);
  assert.equal(result.homework.completionPercentage, 0);
});

test('archived activity is retained without increasing the required denominator', () => {
  const result = report([{ assignmentId: 'old', score: 10, maxScore: 20 }, { assignmentId: 'hw1', score: 15, maxScore: 20 }]);
  assert.equal(result.homework.required, 1);
  assert.equal(result.homework.submittedRequired, 1);
  assert.equal(result.homework.completionPercentage, 100);
  assert.equal(result.homework.averageGrade, 62.5);
});

test('search and paging preserve original ranks and full-period totals', () => {
  const rows = Array.from({ length: 60 }, (_, i) => ({
    studentCode: String(i), name: i === 54 ? 'أحمد علي' : 'طالب ' + i,
    rank: i + 1, score: 80, level: 'جيد جدًا', scoreDelta: i ? 1 : null
  }));
  assert.equal(normalizeSearch('أَحمد'), normalizeSearch('احمد'));
  const page = motivationRankingPage(rows, { search: 'احمد', limit: 25 });
  assert.equal(page.rows.length, 1);
  assert.equal(page.rows[0].rank, 55);
  assert.equal(page.summary.total, 60);
  assert.equal(motivationRankingPage(rows, { offset: 25 }).nextOffset, 50);
  assert.equal(motivationRankingPage(rows, { offset: 50 }).nextOffset, null);
  assert.equal(motivationRankingPage(rows, { limit: 1000 }).rows.length, 50);
  const revision = motivationRankingPage(rows).revision;
  rows[0].group = 'new group';
  assert.notEqual(motivationRankingPage(rows).revision, revision);
  assert.doesNotThrow(() => JSON.stringify(page));
});

test('locked historical rankings remain the snapshot after live data changes', async () => {
  const source = fs.readFileSync(require.resolve('../functions/index.js'), 'utf8');
  const code = source.slice(source.indexOf('async function leaderboardRowsForPeriod('), source.indexOf('async function currentLeaderboardRows()'));
  const frozen = { studentCode: 'ST123456', score: 82 };
  const context = {
    leaderboardPeriod: year => ({ monthKey: year ? '2026-11' : '2026-12' }),
    leaderboardStateRef: { get: async () => ({ exists: true, data: () => ({ version: 99 }) }) },
    ACADEMIC_GRADES: ['grade'], leaderboardCacheByPeriod: new Map(), leaderboardRequests: new Map(),
    db: { collection: () => ({ where: () => ({ limit: () => ({ get: async () => ({
      empty: false, docs: [{ data: () => ({ lockedAt: '2026-11-30', sourceVersion: 1, rows: [frozen] }) }]
    }) }) }) }) }
  };
  vm.runInNewContext(code, context);
  const rows = await context.leaderboardRowsForPeriod('2026/2027', 'نوفمبر');
  assert.equal(rows[0].score, 82);
  assert.equal(rows[0].studentCode, 'ST123456');
});

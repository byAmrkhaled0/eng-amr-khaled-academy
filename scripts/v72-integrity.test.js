'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {nextMotivationTotal}=require('../functions/lib/v72-ledger-boundary');
const {readLockedRankings,publishLockedRankings}=require('../functions/lib/frozen-ranking');
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
test('ledger boundaries reject overflow and malformed balances without clamping',()=>{
  assert.equal(nextMotivationTotal(99999,1),100000);
  assert.equal(nextMotivationTotal(-99999,-1),-100000);
  for(const [a,b] of [[99999,10],[-99999,-10],[100000,1],[-100000,-1],[NaN,1],['1',1],[undefined,1],[100001,-2]])
    assert.equal(nextMotivationTotal(a,b),null);
  assert.equal(nextMotivationTotal(1.5,-1),0.5);
});
function fixture(){
  const period={monthKey:'2026-12',monthName:'ديسمبر',academicYear:'2026/2027'},grades=['A','B'];
  const data=new Map(grades.map((grade,i)=>[period.monthKey+'_'+hash(grade).slice(0,12),{monthKey:period.monthKey,grade,lockedAt:1,rows:[{studentCode:'CODE00'+i,score:90-i}]}]));
  const db={collection:()=>({doc:id=>({id})}),getAll:async(...refs)=>refs.map(r=>({exists:data.has(r.id),data:()=>data.get(r.id)}))};
  return {period,grades,data,db};
}
test('locked reader rejects incomplete, unlocked and duplicate snapshots',async()=>{
  const f=fixture(),read=()=>readLockedRankings(f.db,f.period,f.grades,hash);
  assert.equal((await read()).length,2);
  const [key,value]=[...f.data][1];f.data.delete(key);assert.equal(await read(),null);
  f.data.set(key,{...value,lockedAt:null});assert.equal(await read(),null);
  f.data.set(key,{...value,rows:[{studentCode:'CODE000'}]});assert.equal(await read(),null);
});
test('publication failure leaves snapshots intact and retry uses only locked rows',async()=>{
  const f=fixture(),before=JSON.stringify([...f.data]);let attempts=0;
  const publish=async(period,rows)=>{attempts++;assert.equal(rows[0].rows[0].score,90);if(attempts===1)throw Error('injected');return {created:1};};
  const run=()=>publishLockedRankings(f.db,f.period,f.grades,hash,publish);
  await assert.rejects(run(),/injected/);assert.equal(JSON.stringify([...f.data]),before);
  assert.deepEqual(await run(),{created:1});assert.equal(JSON.stringify([...f.data]),before);
});

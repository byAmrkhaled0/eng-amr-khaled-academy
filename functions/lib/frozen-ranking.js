'use strict';
// Read the exact documents written by the freeze transaction. An incomplete
// snapshot is unavailable, and must never be filled from live student data.
async function readLockedRankings(db,period,grades,hash){
  const refs=grades.map(grade=>db.collection('leaderboard_archives').doc(period.monthKey+'_'+hash(grade).slice(0,12)));
  const snaps=await db.getAll(...refs);
  if(snaps.length!==grades.length)return null;
  const rankings=[],seen=new Set();
  for(let i=0;i<grades.length;i++){
    const data=snaps[i].exists?snaps[i].data():null;
    if(!data?.lockedAt||data.monthKey!==period.monthKey||data.grade!==grades[i]||!Array.isArray(data.rows))return null;
    for(const row of data.rows){
      if(!row||typeof row.studentCode!=='string'||!row.studentCode||seen.has(row.studentCode))return null;
      seen.add(row.studentCode);
    }
    rankings.push({grade:grades[i],rows:data.rows});
  }
  return rankings;
}
async function publishLockedRankings(db,period,grades,hash,publish){
  const rankings=await readLockedRankings(db,period,grades,hash);
  if(!rankings)throw Error('Frozen ranking snapshot is incomplete');
  return publish(period,rankings);
}
module.exports={readLockedRankings,publishLockedRankings};

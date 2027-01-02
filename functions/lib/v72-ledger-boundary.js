'use strict';
// Paper-exam contributions may be fractional. Manual input remains integer-only.
function nextMotivationTotal(current,delta){
  if(typeof current!=='number'||typeof delta!=='number'||!Number.isFinite(current)||!Number.isFinite(delta))return null;
  const next=current+delta;
  return Number.isFinite(next)&&Math.abs(current)<=100000&&Math.abs(next)<=100000?next:null;
}
module.exports={nextMotivationTotal};

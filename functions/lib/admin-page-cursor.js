'use strict';
// Callable JSON does not preserve Firestore Timestamp prototypes.
const PREFIX='tm-cursor-v1:';
function encodeOrderValue(value){
  if(value && typeof value==='object' && Number.isSafeInteger(value.seconds) && Number.isInteger(value.nanoseconds))
    return PREFIX+JSON.stringify(['timestamp',value.seconds,value.nanoseconds]);
  if(typeof value==='string'||typeof value==='number')return PREFIX+JSON.stringify(['value',value]);
  throw new TypeError('Invalid cursor value');
}
function restoreOrderValue(value,Timestamp){
  if(typeof value==='string'&&value.startsWith(PREFIX)){
    const parts=JSON.parse(value.slice(PREFIX.length));
    if(!Array.isArray(parts))throw new TypeError('Invalid cursor');
    if(parts[0]==='value'&&parts.length===2&&(typeof parts[1]==='string'||typeof parts[1]==='number'))return parts[1];
    if(parts[0]!=='timestamp'||parts.length!==3)throw new TypeError('Invalid cursor');
    value={seconds:parts[1],nanoseconds:parts[2]};
  }
  if(value instanceof Timestamp)return value;
  if(value!==null&&typeof value==='object'){
    const seconds=value.seconds??value._seconds,nanoseconds=value.nanoseconds??value._nanoseconds;
    if(!Number.isSafeInteger(seconds)||!Number.isInteger(nanoseconds)||nanoseconds<0||nanoseconds>=1000000000)
      throw new TypeError('Invalid timestamp cursor');
    return new Timestamp(seconds,nanoseconds);
  }
  if(typeof value==='string'||typeof value==='number')return value;
  throw new TypeError('Invalid cursor value');
}
module.exports={encodeOrderValue,restoreOrderValue};

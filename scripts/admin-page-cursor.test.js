'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {encodeOrderValue,restoreOrderValue}=require('../functions/lib/admin-page-cursor');
class Timestamp{constructor(seconds,nanoseconds){this.seconds=seconds;this.nanoseconds=nanoseconds;}}
test('restores callable JSON timestamps for Firestore ordered cursors',()=>{
  for(const value of [{seconds:123,nanoseconds:456},{_seconds:123,_nanoseconds:456}]){
    const restored=restoreOrderValue(value,Timestamp);
    assert.ok(restored instanceof Timestamp);assert.equal(restored.seconds,123);assert.equal(restored.nanoseconds,456);
  }
  const original=new Timestamp(123,456);assert.equal(restoreOrderValue(original,Timestamp),original);
  assert.equal(restoreOrderValue('2026-01-01',Timestamp),'2026-01-01');
});
test('rejects malformed cursor objects',()=>{
  for(const value of [{},{seconds:1,nanoseconds:-1},{seconds:'1',nanoseconds:0},null])
    assert.throws(()=>restoreOrderValue(value,Timestamp));
});

test('round-trips timestamp and scalar cursors through callable JSON',()=>{
  for(const value of [new Timestamp(123,456),'2026-01-01',42,'']){
    const wire=JSON.parse(JSON.stringify(encodeOrderValue(value)));
    const restored=restoreOrderValue(wire,Timestamp);
    assert.deepEqual(restored,value);
  }
  for(const value of ['tm-cursor-v1:[]','tm-cursor-v1:["timestamp",1,-1]'])
    assert.throws(()=>restoreOrderValue(value,Timestamp));
});

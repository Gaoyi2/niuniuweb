import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import { SnapshotCache, drainMetrics, traceRequest, queueMonitor, errorCode } from '../runtime.mjs';

test('single refresh, joined reads and late invalidation', async () => {
  const cache = new SnapshotCache('sample',2);
  const { promise, resolve } = Promise.withResolvers();
  const read = () => cache.get('a',1000,()=>promise);
  const old = [read(),read()];
  cache.clear();
  assert.equal(await cache.get('a',1000,()=>2),2);
  resolve(1);
  assert.deepEqual(await Promise.all(old),[1,1]);
  assert.equal(await read(),2);
  const stats = drainMetrics();
  assert.equal(stats['sample.joined'].n,1);
  assert.equal(stats['sample.refresh'].n,2);
  await assert.rejects(cache.get('fail',1000,()=>{ throw Error(); }));
  assert.equal(await cache.get('fail',1000,()=>3),3);
});

test('personal invalidation removes only matching values and in-flight ledger entries', async () => {
  const cache = new SnapshotCache('ledger',4);
  const hold = Promise.withResolvers();
  await cache.get('ledger:11:a',5000,()=>11);
  await cache.get('ledger:1:a',5000,()=>1);
  const old = cache.get('ledger:1:b',5000,()=>hold.promise);
  cache.deletePrefix('ledger:1:');
  hold.resolve(1);
  await old;
  for (const suffix of ['a','b']) assert.equal(await cache.get('ledger:1:'+suffix,5000,()=>2),2);
  assert.equal(await cache.get('ledger:11:a',5000,assert.fail),11);
});

test('no private tokens in request telemetry', () => {
  drainMetrics();
  const res = Object.assign(new EventEmitter(),{statusCode:500,writableFinished:true});
  traceRequest('/api/user/secret',res,assert.fail);
  res.emit('close');
  assert.deepEqual(Object.keys(drainMetrics()),['http.user.500']);
});

test('minute summaries retain peaks and errors only use safe codes', t=>{
  t.mock.timers.enable({apis:['Date'],now:123456});
  const logs=[], m=queueMonitor(s=>logs.push(s));
  for(let i=0;i<12;i++){
    t.mock.timers.tick(5000);
    m.sample({}, {}, Date.now()-(i===2?4500:10));
  }
  assert.equal(logs.length,1);
  assert.match(logs[0],/"peak":4500/);
  for(const code of ['57014','42P01','ECONNRESET']) assert.equal(errorCode({code}),code);
  assert.equal(errorCode({code:'TOKEN',message:'private',name:'secret'}),'unknown');
});

test('old writes, failures, drops and recovery', () => {
  const logs = [], m = queueMonitor(line=>logs.push(line));
  for(let i=0;i<2;i++) m.sample({}, {gifts:1}, Date.now()-6000);
  m.result(1,false,{chats:3},{gifts:4});
  m.result(2,false,{chats:3},{gifts:2});
  m.result(2,true);
  m.sample({}, {}, 0);
  assert.equal(logs.filter(l=>l.includes('queue-alert')).length,1);
  assert.equal(logs.filter(l=>l.includes('queue-drop')).length,1);
  assert.match(logs.at(-1),/queue-recovered.*"chats":6.*"gifts":6/);
});

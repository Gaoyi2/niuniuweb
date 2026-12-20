import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as runtime from '../runtime.mjs';

function collector(write) {
  const src = readFileSync('collector.mjs','utf8');
  const batch = src.slice(src.indexOf('let pendingChats'),src.indexOf('const flushTimer'));
  const stop = src.slice(src.indexOf('async function shutdown'),src.indexOf("process.on('uncaughtException'"));
  const output = [];
  let expire;
  const api = runInNewContext(batch + stop + `
    ({ push(content){queued(); pendingChats.push({content});}, flushBatch, shutdown })
  `, {
    ...runtime, performance, QUEUE_HARD_LIMIT:20000, isVerificationChat:()=>false,
    process:{exit:code=>output.push(code)}, log:s=>output.push(s), running:true, states:[],
    beatTimer:0, flushTimer:0, firstCleanup:0, firstRollup:0, cleanupTimer:0, rollupTimer:0, statsTimer:0,
    setInterval:()=>({unref(){}}), clearInterval(){}, clearTimeout(){},
    setTimeout(fn,ms){ if (ms===8000) expire=fn; else queueMicrotask(fn); },
    db:{withTx:cb=>cb({client:{query:write}}),pool:{end:()=>output.push('closed')}}
  });
  return { ...api, output, expire:()=>expire() };
}

test('shutdown waits for active writes and retries the remaining batch before closing', async()=>{
  const hold=Promise.withResolvers();
  const writes=[];
  const c=collector(async (_,values)=>{
    writes.push(values[4]);
    if(writes.length===1) await hold.promise;
    if(writes.length===2) throw Error('temporary');
  });
  c.push('one');
  const active=c.flushBatch();
  c.push('two');
  const stop=c.shutdown('SIGTERM');
  assert.deepEqual(writes,['one']);
  hold.resolve();
  await Promise.all([active,stop]);
  assert.deepEqual(writes,['one','two','two']);
  assert.deepEqual(c.output.slice(-2),['closed',0]);
});

test('permanent failure reports pending rows and fails shutdown', async()=>{
  let n=0;
  const c=collector(async()=>{ n++; throw Error('secret'); });
  c.push('secret');
  await c.shutdown('SIGTERM');
  assert.equal(n,3);
  assert.match(c.output.join(' '),/incomplete.*"chats":1/);
  assert.doesNotMatch(c.output.join(' '),/secret/);
  assert.equal(c.output.at(-1),1);
});

test('shutdown watchdog reports a stuck transaction', ()=>{
  const c=collector(()=>new Promise(()=>{}));
  c.push('one');
  c.shutdown('SIGTERM');
  c.expire();
  assert.match(c.output.at(-2),/timeout.*inFlight.*"chats":1/);
  assert.equal(c.output.at(-1),1);
});

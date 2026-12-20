import { runInNewContext } from 'node:vm';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { queueMonitor, errorCode } from '../runtime.mjs';
import { isVerificationChat } from '../rollup.mjs';
import { now } from './fixture.mjs';

// Exercise the collector's real batch path in isolation, without its WebSocket
// startup or timer side effects. Future events are outside all tested windows.
export async function ingest(db,dir) {
  const source = readFileSync(dir+'/collector.mjs','utf8');
  const batch = source.slice(source.indexOf('let pendingChats'),source.indexOf('const flushTimer'));
  const flush = runInNewContext(batch + `
    async () => {
      for(let i=0;i<100;i++) pendingChats.push({ts:stamp,room:'test',uid:'123',content:'sample'});
      pendingGifts.push({ts:stamp,room:'test',uid:'123',itemId:1,itemName:'test',count:1,amountFen:42});
      await flushBatch();
      return pendingChats.length + pendingGifts.length;
    }`, {db,stamp:now+864000000,performance,isVerificationChat,queueMonitor,errorCode,
      QUEUE_HARD_LIMIT:20000,log:console.error, startMetrics(){},setInterval:()=>({unref(){}})});
  const started=performance.now();
  assert.equal(await flush(),0);
  return +(performance.now()-started).toFixed(2);
}

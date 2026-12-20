import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { analysisGate, analysisOptionsFromEnv, AnalysisBusy, withReadBudget } from '../analysis-control.mjs';
import { maintenanceQueue, SnapshotCache } from '../runtime.mjs';
import { createDbPool } from '../db.mjs';

test('bounded environment overrides and startup validation',()=>{
  assert.deepEqual(analysisOptionsFromEnv({}),{concurrency:2,capacity:8,queueMs:5000});
  assert.deepEqual(analysisOptionsFromEnv({ NNCM_ANALYSIS_CONCURRENCY:'2', NNCM_ANALYSIS_CAPACITY:'0',
    NNCM_ANALYSIS_QUEUE_MS:'2000' }), {concurrency:2,capacity:0,queueMs:2000});
  for(const [key,value] of [['CONCURRENCY','0'],['CONCURRENCY','3'],['CAPACITY','33'],['QUEUE_MS','1.5'],['QUEUE_MS','Infinity'],['QUEUE_MS','9000']]){
    assert.throws(()=>analysisOptionsFromEnv({['NNCM_ANALYSIS_'+key]:value}),RangeError);
  }
});

test('a delayed connection rejection after timeout is handled and frees the task slot',async()=>{
  const db=createDbPool({connectionString:'postgres://127.0.0.1/unused'});
  const run=analysisGate();
  const late=Promise.withResolvers();
  db.pool.connect=()=>late.promise;
  await assert.rejects(run(()=>db.qGet('SELECT 1'),{statementMs:10}),AnalysisBusy);
  late.reject(Error('late'));
  await delay(10);
  assert.equal(await run(()=>42),42);
  await db.pool.end();
});

for (const concurrency of [1,2]) {
  test('gate limits builds and inner queries at concurrency '+concurrency, async () => {
    const run=analysisGate({concurrency});
    let jobs=0, peak=0;
    await Promise.all(Array.from({length:6},()=>run(async()=>{
      peak=Math.max(++jobs,peak);
      let sql=0, max=0;
      await run(()=>Promise.all(Array.from({length:7},()=>withReadBudget(async()=>{
        max=Math.max(++sql,max);
        await delay(4);
        sql--;
      }))));
      assert.equal(max,2);
      jobs--;
    })));
    assert.equal(peak,concurrency);
  });
}

test('full queue, deadline and failure release slots', async()=>{
  const run=analysisGate({concurrency:1,capacity:1,queueMs:20});
  const held=Promise.withResolvers();
  const busy=run(()=>held.promise);
  const queued=run(assert.fail);
  await assert.rejects(run(assert.fail), AnalysisBusy);
  await assert.rejects(queued,AnalysisBusy);
  held.resolve();
  await busy;
  await assert.rejects(run(()=>Promise.all([
    withReadBudget(async()=>{throw Error('failed');}),
    withReadBudget(async()=>delay(5)),
  ])));
  assert.equal(await run(()=>42),42);
});

test('failed refresh never extends hard expiry', async t=>{
  t.mock.timers.enable({apis:['Date'],now:12345});
  const cache=new SnapshotCache('example',1);
  const read=()=>cache.get('a',8000,()=>{throw new AnalysisBusy('full');},{stale:172000});
  await cache.get('a',8000,()=>42,{stale:172000});
  t.mock.timers.tick(8000);
  assert.equal(await read(),42);
  t.mock.timers.tick(172000);
  await assert.rejects(read(),AnalysisBusy);
});

test('maintenance coalesces, recovers, and finalizes days in order', async t=>{
  const day=86400000;
  t.mock.timers.enable({apis:['Date'],now:day*10});
  const held=Promise.withResolvers();
  const output=[];
  let failed=false;
  const schedule=maintenanceQueue({
    formatDay:ms=>Math.floor(ms/day),running:()=>true,log:()=>output.push('error'),
    cleanup:()=>output.push('clean'),
    async rollup(d) {
      output.push(d);
      if (d===9) await held.promise;
      if (d===10 && !failed) { failed=true; throw Error(); }
    }
  });
  const pending=schedule('rollup');
  schedule('cleanup'); schedule('cleanup'); schedule('rollup');
  assert.deepEqual(output,[9]);
  t.mock.timers.tick(day);
  held.resolve();
  await pending;
  assert.deepEqual(output,[9,10,'error','clean',10,11]);
  await schedule('rollup');
  assert.equal(output.at(-1),11);
});

test('PostgreSQL cancels timed reads and resets scope', {skip:!process.env.NNCM_TEST_DATABASE_URL},async()=>{
  const connectionString=process.env.NNCM_TEST_DATABASE_URL;
  const url=new URL(connectionString);
  assert(url.hostname==='127.0.0.1' && url.pathname==='/nncm_test' && !url.search);
  const db=createDbPool({connectionString,max:1});
  const run=analysisGate();
  try {
    const before=await db.qGet('SHOW statement_timeout');
    await assert.rejects(run(()=>db.qGet('SELECT pg_sleep(2)'),{statementMs:60}),AnalysisBusy);
    assert.deepEqual(await db.qGet('SHOW statement_timeout'),before);
    assert.equal((await db.qGet('SHOW transaction_read_only')).transaction_read_only,'off');
    await db.qRun('CREATE TEMP TABLE test_write(i int)');
    await db.qRun('INSERT INTO test_write VALUES (1)');
    assert.equal((await run(()=>db.qGet('SELECT * FROM test_write'))).i,1);
    await run(()=>Promise.all([db.qGet('SELECT 1'),db.qGet('SELECT 2')]));
    assert.equal(db.pool.idleCount,1);
    const client=await db.pool.connect();
    try {
      await assert.rejects(run(()=>db.qGet('SELECT 1'),{totalMs:40}),AnalysisBusy);
    } finally { client.release(); }
    assert.equal((await db.qGet('SELECT 2 AS n')).n,2);
    assert.equal(db.pool.waitingCount,0);
  } finally { await db.pool.end(); }
});

import { readFileSync } from "node:fs";
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { now, start, day, sandbox } from './fixture.mjs';
import { rollupDay, getExpFullStartMs, audienceSql, roomAudience, highlightSamples } from '../rollup.mjs';

const oldSource = (process.env.TEST_BASELINE ? readFileSync(process.env.TEST_BASELINE+'/rollup.mjs','utf8') : execFileSync('git',['show','2066ede:rollup.mjs'],{encoding:'utf8'}))
  .replace('./spending.mjs',new URL('../spending.mjs',import.meta.url).href);
const old = await import('data:text/javascript;base64,'+Buffer.from(oldSource).toString('base64'));

await sandbox(async db => {
  await db.pool.query(`
    INSERT INTO exp_samples(room_id,ts,exp) VALUES ('116864',${start-day+123456},110),('116864',${start},120);
    INSERT INTO gifts(room_id,ts,uid,item_id,item_name,count,amount_fen) VALUES
    ('116864',${start},'1',23865,'灵蛋',1,88000),
    ('116864',${start+1},'1',33473,'福袋灵喵',1,56000);`);
  assert.equal(await getExpFullStartMs(db),start);
  const statements = [];
  await old.rollupDay({...db,qAll:(sql,...args)=>{
    if (/SELECT room_id, COUNT/.test(sql)) statements.push(sql);
    return db.qAll(sql,...args);
  }},'2026-12-19');
  assert.equal(statements.length,3);
  const read = () => db.qAll('SELECT * FROM daily_room_stats ORDER BY room_id')
    .then(rows=>rows.map(({updated_at,...row})=>row));
  const expected = await read();
  assert.equal(expected.length,3);
  assert(!expected.some(r=>r.room_id === "31442620"));
  await rollupDay(db,'2026-12-19');
  assert.deepEqual(await read(),expected);
  const row = expected.find(r=>r.room_id==='116864');
  assert.deepEqual([row.exp_revenue_fen,row.revenue_fen,row.chats,row.active_users],[100,56579,3,2]);

  for (const days of [1,7,30]) {
    const from = start - (days-1)*day;
    const {chatMap,giftMap,activeMap} = await roomAudience(db,from,now);
    const params = sql => sql === statements[2] || sql === audienceSql ? [from,now,from,now] : [from,now];
    for (const [i,sql] of statements.entries()) {
      const rows = await db.qAll(sql,...params(sql));
      const map = [chatMap,giftMap,activeMap][i];
      for(const {room_id,c,u} of rows) {
        assert.equal(map.get(room_id).c,c);
        assert.equal(map.get(room_id).u,u);
      }
    }
    const reports = [];
    for (const queries of [statements,[audienceSql]]) {
      const times = [];
      let hit,readPages,temp;
      for(let i=0;i<3;i++) {
        let ms=0;
        hit=readPages=temp=0;
        for(const sql of queries) {
          const data = await db.qGet('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) '+sql,...params(sql));
          const plan = data['QUERY PLAN'][0];
          ms+=plan['Execution Time'];
          hit+=plan.Plan['Shared Hit Blocks'];
          readPages+=plan.Plan['Shared Read Blocks'];
          temp+=plan.Plan['Temp Written Blocks'];
        }
        times.push(+ms.toFixed(2));
      }
      reports.push({times,hit,readPages,temp});
    }
    console.log({days,plans:JSON.stringify(reports)});
  }
  const events = Array.from({length:80},(_,i)=>({room_id:i%3?'10188':'116864',ts:start+i*1000}));
  const reference = [];
  for(const e of events) {
    const rows=await db.qAll('SELECT content FROM chats WHERE room_id=? AND ts BETWEEN ? AND ? AND is_verify=0 ORDER BY id LIMIT 450',e.room_id,e.ts-60000,e.ts+60000);
    reference.push(rows.map(r=>r.content));
  }
  for(const n of [0,1,20,21,80]) {
    let calls = 0;
    const result=await highlightSamples({qAll(...args){calls++;return db.qAll(...args);}},events.slice(0,n));
    assert.deepEqual(result,reference.slice(0,n));
    assert.equal(calls,Math.ceil(n/20));
  }
  console.log('Daily, audience and highlight comparison OK');
});

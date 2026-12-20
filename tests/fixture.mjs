import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { drainMetrics } from '../runtime.mjs';
import { createDbPool, initPgSchema } from '../db.mjs';

export const now = Date.parse('2026-12-19T18:00:00+08:00');
export const day = 86400000;
export const start = now - 18 * 3600000;

export async function sandbox(run) {
  const connectionString = process.env.NNCM_TEST_DATABASE_URL;
  assert(connectionString, 'Set NNCM_TEST_DATABASE_URL for a disposable local nncm_test database');
  const url = new URL(connectionString);
  assert(url.hostname === '127.0.0.1' && url.pathname === '/nncm_test' && !url.search);
  const schema = 'phase1_' + randomUUID().replaceAll('-', '');
  process.env.TZ = 'Asia/Shanghai';
  process.env.PGOPTIONS = '-c search_path=' + schema + ',public -c work_mem=6MB -c max_parallel_workers_per_gather=0 -c effective_cache_size=1280MB';
  const single = createDbPool({ connectionString, max:1 });
  const holder = await single.pool.connect();
  const waiting = single.qGet('SELECT 1 AS a');
  await new Promise(r=>setTimeout(r,20));
  holder.release();
  assert.equal((await waiting).a,1);
  assert(drainMetrics()['db.wait'].maxMs>=15);
  await single.pool.end();
  const db = createDbPool({ connectionString });
  await db.pool.query('CREATE SCHEMA ' + schema);
  try {
    await initPgSchema(db);
    await db.pool.query(`
      INSERT INTO rooms(room_id,nick) VALUES ('10188','甲'), ('116864','乙'), ('31460383','丙'), ('31442620','丁');
      INSERT INTO meta VALUES ('collector_heartbeat','${now}'), ('collection_started_at','${start - 31 * day}');
      INSERT INTO chats(room_id,ts,uid,content,is_verify) VALUES
        ('116864',${start},'1','a',0),('116864',${start},'1','b',0),('116864',${start},'','c',0),
        ('116864',${start},'3','verify',1),('10188',${start},null,'d',0);
      INSERT INTO chats(room_id,ts,uid,content)
        SELECT '10188', ${start} - d::bigint*86400000 + (i%60)*1000,
               (i%4000)::text,'测试消息' || (i%8)::text
        FROM generate_series(0,29) d, generate_series(1,6000) i;
      INSERT INTO gifts(room_id,ts,uid,item_id,item_name,count,amount_fen) VALUES
        ('116864',${start},'1',1,'a',1,123),('116864',${start},'2',2,'b',1,456),
        ('31460383',${start},'1',1,'c',1,789);
      ANALYZE chats; ANALYZE gifts`);
    return await run(db, connectionString);
  } finally {
    await db.pool.query('DROP SCHEMA ' + schema + ' CASCADE');
    await db.pool.end();
  }
}

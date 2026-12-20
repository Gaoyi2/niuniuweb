import assert from 'node:assert/strict';
import { createDbPool, initPgSchema } from '../db.mjs';
import { now, day, start } from './fixture.mjs';

// Reserved schema in a disposable container. Never reuse an existing schema for seeding.
export const connection = process.env.NNCM_TEST_DATABASE_URL;
const url = new URL(connection);
assert(url.hostname === '127.0.0.1' && url.pathname === '/nncm_test' && !url.search);
process.env.PGOPTIONS = '-c search_path=phase1_scale,public';
export const db = createDbPool({connectionString:connection,max:6});
if (process.argv[2] === 'seed') {
  try {
    await db.pool.query('CREATE SCHEMA phase1_scale');
    await db.pool.query('CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public');
    await initPgSchema(db,{skipHeavyIndexes:true});
    await db.pool.query(`
      INSERT INTO rooms(room_id,nick,live_status) SELECT id,'room'||id,'ON'
        FROM unnest(ARRAY['10188','116864','31460383','31442620','5','6','7','8','9','10']) id;
      INSERT INTO meta VALUES ('collector_heartbeat','${now}'),('collection_started_at','${start-31*day}');
      INSERT INTO users(uid,nick) SELECT i::text,'visitor'||i FROM generate_series(1,60000) i;
      INSERT INTO gifts(room_id,ts,uid,item_id,item_name,count,amount_fen)
        SELECT (ARRAY['10188','116864','31460383','31442620'])[1+i%4],
          ${start}-d::bigint*86400000+i*20000,(1+(i*197+d*997)%60000)::text,1,'sample',1,123
        FROM generate_series(0,29) d, generate_series(1,3000) i`);
    for(let d=29;d>=0;d--){
      await db.pool.query(`INSERT INTO chats(room_id,ts,uid,content,is_verify)
        SELECT CASE WHEN i%10<5 THEN '10188' WHEN i%10<7 THEN '116864'
          ELSE (ARRAY['31460383','31442620','5','6','7','8','9','10'])[1+(i/10)%8] END,
          ${start-d*day}+i*170, (1+(i*197+${d}*997+(i/1000))%60000)::text,
          '合成弹幕'||(i%97)::text, (i%5000=0)::int
        FROM generate_series(1,376000) i`);
      if(d%5===0) console.log('days left',d);
    }
    console.log('building indexes');
    await initPgSchema(db);
    for (const table of ['chats','gifts','users']) await db.pool.query('VACUUM ANALYZE '+table);
    console.log(await db.qGet('SELECT count(*) AS chats,pg_total_relation_size(\'chats\') AS bytes FROM chats'));
  } finally { await db.pool.end(); }
}

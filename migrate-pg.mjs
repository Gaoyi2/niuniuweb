// 无损 SQLite (niuniu.db + cosmos.db) -> PostgreSQL 16 全量/增量迁移与对账脚本
// 用法：DATABASE_URL=postgres://... DATA_DIR=/data node migrate-pg.mjs [--delta]
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { createDbPool, initPgSchema } from './db.mjs';

const DATA_DIR = process.env.DATA_DIR || '/data';
const NIUNIU_DB = process.env.NIUNIU_DB || path.join(DATA_DIR, 'niuniu.db');
const COSMOS_DB = process.env.COSMOS_DB || path.join(DATA_DIR, 'cosmos.db');
const IS_DELTA = process.argv.includes('--delta');

const pgDb = createDbPool({ max: 6 });

async function bulkInsert(table, cols, rows, conflictClause, batchSize = 800) {
  if (!rows.length) return 0;
  let inserted = 0;
  const colList = cols.join(', ');
  for (let i = 0; i < rows.length; i += batchSize) {
    const slice = rows.slice(i, i + batchSize);
    const vals = [];
    const tuples = [];
    let p = 1;
    for (const r of slice) {
      const ph = [];
      for (const c of cols) {
        vals.push(r[c] === undefined ? null : r[c]);
        ph.push('$' + p++);
      }
      tuples.push('(' + ph.join(',') + ')');
    }
    const sql = `INSERT INTO ${table} (${colList}) VALUES ${tuples.join(',')} ${conflictClause}`;
    await pgDb.pool.query(sql, vals);
    inserted += slice.length;
  }
  return inserted;
}

async function copyAppendOnlyById(sdb, table, cols, batchSize = 1000) {
  const maxRow = await pgDb.qGet(`SELECT COALESCE(MAX(id), 0) AS m FROM ${table}`);
  let lastId = Number(maxRow && maxRow.m) || 0;
  const colList = cols.join(', ');
  let total = 0;
  const stmt = sdb.prepare(`SELECT ${colList} FROM ${table} WHERE id > ? ORDER BY id ASC LIMIT ?`);
  while (true) {
    const batch = stmt.all(lastId, batchSize);
    if (!batch.length) break;
    await bulkInsert(table, cols, batch, 'ON CONFLICT (id) DO NOTHING', batchSize);
    lastId = Number(batch[batch.length - 1].id);
    total += batch.length;
    if (total % 50000 === 0) console.log(`[migrate-pg] ${table}: +${total} rows (lastId=${lastId})`);
  }
  console.log(`[migrate-pg] ${table}: synced ${total} new rows (maxId=${lastId})`);
  return total;
}

async function resetSeq(table) {
  await pgDb.pool.query(
    `SELECT setval(pg_get_serial_sequence('${table}', 'id'), GREATEST(1, COALESCE((SELECT MAX(id) FROM ${table}), 1)), COALESCE((SELECT MAX(id) FROM ${table}), 0) > 0)`
  );
}

async function main() {
  const t0 = Date.now();
  console.log(`[migrate-pg] mode=${IS_DELTA ? 'DELTA' : 'FULL'} niuniu=${NIUNIU_DB} cosmos=${COSMOS_DB}`);
  await initPgSchema(pgDb, { skipHeavyIndexes: !IS_DELTA });

  // ----- 1. niuniu.db -----
  const ndb = new DatabaseSync(NIUNIU_DB, { readOnly: true });
  ndb.exec('PRAGMA busy_timeout = 10000;');

  const rooms = ndb.prepare('SELECT room_id, uid, nick, avatar, category, fans, badge_name, live_status, online, live_since, last_live_ts, updated_at FROM rooms').all();
  await bulkInsert('rooms', ['room_id', 'uid', 'nick', 'avatar', 'category', 'fans', 'badge_name', 'live_status', 'online', 'live_since', 'last_live_ts', 'updated_at'], rooms,
    `ON CONFLICT (room_id) DO UPDATE SET uid=EXCLUDED.uid, nick=EXCLUDED.nick, avatar=EXCLUDED.avatar, category=EXCLUDED.category, fans=EXCLUDED.fans, badge_name=EXCLUDED.badge_name, live_status=EXCLUDED.live_status, online=EXCLUDED.online, live_since=EXCLUDED.live_since, last_live_ts=EXCLUDED.last_live_ts, updated_at=EXCLUDED.updated_at`);

  const meta = ndb.prepare('SELECT key, value FROM meta').all();
  await bulkInsert('meta', ['key', 'value'], meta, 'ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value');

  const dstats = ndb.prepare('SELECT day, room_id, revenue_fen, exp_revenue_fen, chats, chat_users, gift_users, active_users, gift_count, peak_online, live_seconds, top_gifter_uid, top_gifter_fen, top_keyword, updated_at FROM daily_room_stats').all();
  await bulkInsert('daily_room_stats', ['day', 'room_id', 'revenue_fen', 'exp_revenue_fen', 'chats', 'chat_users', 'gift_users', 'active_users', 'gift_count', 'peak_online', 'live_seconds', 'top_gifter_uid', 'top_gifter_fen', 'top_keyword', 'updated_at'], dstats,
    `ON CONFLICT (day, room_id) DO UPDATE SET revenue_fen=EXCLUDED.revenue_fen, exp_revenue_fen=EXCLUDED.exp_revenue_fen, chats=EXCLUDED.chats, chat_users=EXCLUDED.chat_users, gift_users=EXCLUDED.gift_users, active_users=EXCLUDED.active_users, gift_count=EXCLUDED.gift_count, peak_online=EXCLUDED.peak_online, live_seconds=EXCLUDED.live_seconds, top_gifter_uid=EXCLUDED.top_gifter_uid, top_gifter_fen=EXCLUDED.top_gifter_fen, top_keyword=EXCLUDED.top_keyword, updated_at=EXCLUDED.updated_at`);

  const users = ndb.prepare('SELECT uid, nick, avatar, first_seen, last_seen FROM users').all();
  await bulkInsert('users', ['uid', 'nick', 'avatar', 'first_seen', 'last_seen'], users,
    `ON CONFLICT (uid) DO UPDATE SET nick=CASE WHEN EXCLUDED.nick <> '' THEN EXCLUDED.nick ELSE users.nick END, avatar=CASE WHEN EXCLUDED.avatar <> '' THEN EXCLUDED.avatar ELSE users.avatar END, first_seen=LEAST(users.first_seen, EXCLUDED.first_seen), last_seen=GREATEST(users.last_seen, EXCLUDED.last_seen)`, 1000);
  console.log(`[migrate-pg] users: upserted ${users.length}`);

  const sessions = ndb.prepare('SELECT id, room_id, uid, start_ts, end_ts FROM live_sessions').all();
  await bulkInsert('live_sessions', ['id', 'room_id', 'uid', 'start_ts', 'end_ts'], sessions,
    'ON CONFLICT (id) DO UPDATE SET end_ts=EXCLUDED.end_ts');

  await copyAppendOnlyById(ndb, 'online_samples', ['id', 'room_id', 'ts', 'online'], 2000);
  await copyAppendOnlyById(ndb, 'exp_samples', ['id', 'room_id', 'ts', 'level', 'exp'], 2000);
  await copyAppendOnlyById(ndb, 'gifts', ['id', 'room_id', 'ts', 'uid', 'nick', 'avatar', 'item_id', 'item_name', 'count', 'amount_fen', 'pay_id', 'template_type'], 1200);
  await copyAppendOnlyById(ndb, 'chats', ['id', 'room_id', 'ts', 'uid', 'nick', 'avatar', 'content'], 1500);

  // ----- 2. cosmos.db -----
  const cdb = new DatabaseSync(COSMOS_DB, { readOnly: true });
  cdb.exec('PRAGMA busy_timeout = 10000;');

  const spCols = ['slug', 'room_id', 'name', 'badge_name', 'role', 'category', 'is_core', 'orbit_tier', 'orbit_angle', 'theme_key', 'accent_color', 'tagline', 'bio', 'schedule_text', 'announcement', 'tags_json', 'cover_url', 'schedule_json', 'notices_json', 'persona_json', 'milestones_json', 'updated_at'];
  await bulkInsert('star_profiles', spCols, cdb.prepare(`SELECT ${spCols.join(',')} FROM star_profiles`).all(),
    'ON CONFLICT (slug) DO UPDATE SET ' + spCols.filter((c) => c !== 'slug').map((c) => `${c}=EXCLUDED.${c}`).join(','));

  const memeCols = ['id', 'star_slug', 'term', 'meaning', 'category', 'example', 'author_nick', 'status', 'created_at'];
  await bulkInsert('memes', memeCols, cdb.prepare(`SELECT ${memeCols.join(',')} FROM memes`).all(),
    'ON CONFLICT (id) DO UPDATE SET status=EXCLUDED.status, term=EXCLUDED.term, meaning=EXCLUDED.meaning');

  const clipCols = ['id', 'star_slug', 'title', 'platform', 'url', 'cover_url', 'duration', 'tags', 'featured', 'author_nick', 'status', 'bvid', 'description', 'play_count', 'pub_ts', 'source', 'created_at'];
  await bulkInsert('clips', clipCols, cdb.prepare(`SELECT ${clipCols.join(',')} FROM clips`).all(),
    'ON CONFLICT (id) DO UPDATE SET title=EXCLUDED.title, cover_url=EXCLUDED.cover_url, featured=EXCLUDED.featured, status=EXCLUDED.status, play_count=EXCLUDED.play_count, description=EXCLUDED.description');

  const galCols = ['id', 'star_slug', 'kind', 'title', 'image_url', 'aspect', 'tags', 'author_nick', 'source_url', 'downloads', 'likes', 'status', 'created_at'];
  await bulkInsert('gallery_items', galCols, cdb.prepare(`SELECT ${galCols.join(',')} FROM gallery_items`).all(),
    'ON CONFLICT (id) DO UPDATE SET status=EXCLUDED.status, downloads=EXCLUDED.downloads, likes=EXCLUDED.likes');

  const wallCols = ['id', 'star_slug', 'nick', 'huya_uid', 'content', 'pinned', 'likes', 'status', 'ip_hash', 'created_at'];
  await bulkInsert('wall_notes', wallCols, cdb.prepare(`SELECT ${wallCols.join(',')} FROM wall_notes`).all(),
    'ON CONFLICT (id) DO UPDATE SET status=EXCLUDED.status, pinned=EXCLUDED.pinned, likes=EXCLUDED.likes');

  const auCols = ['id', 'username', 'display_name', 'password_hash', 'role', 'allowed_stars', 'disabled', 'created_at', 'last_login_at'];
  await bulkInsert('admin_users', auCols, cdb.prepare(`SELECT ${auCols.join(',')} FROM admin_users`).all(),
    'ON CONFLICT (id) DO UPDATE SET display_name=EXCLUDED.display_name, password_hash=EXCLUDED.password_hash, role=EXCLUDED.role, allowed_stars=EXCLUDED.allowed_stars, disabled=EXCLUDED.disabled, last_login_at=EXCLUDED.last_login_at');

  const asCols = ['token', 'admin_id', 'expires_at', 'created_at'];
  await bulkInsert('admin_sessions', asCols, cdb.prepare(`SELECT ${asCols.join(',')} FROM admin_sessions`).all(),
    'ON CONFLICT (token) DO UPDATE SET expires_at=EXCLUDED.expires_at');

  const logCols = ['id', 'admin_id', 'admin_name', 'action', 'target_type', 'target_id', 'detail', 'created_at'];
  await bulkInsert('audit_logs', logCols, cdb.prepare(`SELECT ${logCols.join(',')} FROM audit_logs`).all(),
    'ON CONFLICT (id) DO NOTHING');

  const bbCols = ['star_slug', 'bvid', 'created_at'];
  await bulkInsert('bili_blocked', bbCols, cdb.prepare(`SELECT ${bbCols.join(',')} FROM bili_blocked`).all(),
    'ON CONFLICT (star_slug, bvid) DO NOTHING');

  // ----- 3. 重置自增序列 + 建重索引 + ANALYZE -----
  for (const tbl of ['chats', 'gifts', 'online_samples', 'exp_samples', 'live_sessions', 'memes', 'clips', 'gallery_items', 'wall_notes', 'admin_users', 'audit_logs']) {
    await resetSeq(tbl);
  }
  if (!IS_DELTA) {
    console.log('[migrate-pg] building covering & pg_trgm GIN indexes...');
    await initPgSchema(pgDb, { skipHeavyIndexes: false });
    await pgDb.pool.query('ANALYZE');
  }

  // ----- 4. 精确对账 -----
  const checks = [
    ['niuniu', 'rooms'],
    ['niuniu', 'chats'],
    ['niuniu', 'gifts'],
    ['niuniu', 'users'],
    ['niuniu', 'online_samples'],
    ['niuniu', 'exp_samples'],
    ['niuniu', 'live_sessions'],
    ['niuniu', 'daily_room_stats'],
    ['cosmos', 'star_profiles'],
    ['cosmos', 'clips'],
    ['cosmos', 'gallery_items'],
    ['cosmos', 'wall_notes'],
    ['cosmos', 'admin_users'],
    ['cosmos', 'audit_logs'],
  ];
  console.log('\n=== RECONCILIATION ===');
  for (const [src, tbl] of checks) {
    const sCnt = Number((src === 'niuniu' ? ndb : cdb).prepare(`SELECT COUNT(*) AS c FROM ${tbl}`).get().c);
    const pCnt = Number((await pgDb.qGet(`SELECT COUNT(*) AS c FROM ${tbl}`)).c);
    const ok = pCnt >= sCnt ? 'OK' : 'DIFF';
    console.log(`  ${tbl.padEnd(18)} sqlite=${String(sCnt).padEnd(8)} pg=${String(pCnt).padEnd(8)} [${ok}]`);
  }
  const sFen = Number(ndb.prepare('SELECT COALESCE(SUM(amount_fen), 0) AS s FROM gifts').get().s);
  const pFen = Number((await pgDb.qGet('SELECT COALESCE(SUM(amount_fen), 0) AS s FROM gifts')).s);
  console.log(`  gifts.amount_fen   sqlite=${sFen}  pg=${pFen}  [${sFen === pFen ? 'EXACT MATCH' : 'DELTA'}]`);

  ndb.close();
  cdb.close();
  await pgDb.pool.end();
  console.log(`[migrate-pg] finished in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => {
  console.error('[migrate-pg] FATAL:', e);
  process.exit(1);
});

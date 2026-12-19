// 一次性幂等迁移脚本：回填 users 维度表、清理 chats/gifts 冗余 avatar/nick、建索引与 FTS5、VACUUM 回收空间
// 用法: node migrate.mjs [--db /path/to/niuniu.db] [--no-vacuum]
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { ensureDailyStatsTable, formatYmd, rollupDay } from './rollup.mjs';

function parseArgs(argv) {
  const out = { vacuum: true };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--db' && argv[i + 1]) out.db = argv[++i];
    else if (argv[i] === '--no-vacuum') out.vacuum = false;
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const DATA_DIR = process.env.DATA_DIR || '/opt/niuniu/data';
const DB_PATH = args.db ? path.resolve(args.db) : (process.env.NIUNIU_DB || path.join(DATA_DIR, 'niuniu.db'));

function fileSize(p) {
  try { return fs.statSync(p).size; } catch { return 0; }
}
function fmtMB(bytes) {
  return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
}
function normalizeAvatar(u) {
  const s = String(u ?? '').trim();
  if (!s) return '';
  if (/^http:\/\//i.test(s)) return 'https://' + s.slice(7);
  return /^https:\/\//i.test(s) ? s : '';
}

console.log(`[migrate] target db: ${DB_PATH}`);
const beforeBytes = fileSize(DB_PATH) + fileSize(DB_PATH + '-wal');
console.log(`[migrate] size before: ${fmtMB(beforeBytes)} (db=${fmtMB(fileSize(DB_PATH))}, wal=${fmtMB(fileSize(DB_PATH + '-wal'))})`);

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA synchronous = NORMAL;');
db.exec('PRAGMA busy_timeout = 15000;');
db.exec('PRAGMA temp_store = MEMORY;');

// 1. 建 users 表与补齐索引
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  uid TEXT PRIMARY KEY,
  nick TEXT NOT NULL DEFAULT '',
  avatar TEXT NOT NULL DEFAULT '',
  first_seen INTEGER NOT NULL DEFAULT 0,
  last_seen INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_chats_room_ts ON chats(room_id, ts);
CREATE INDEX IF NOT EXISTS idx_chats_ts ON chats(ts);
CREATE INDEX IF NOT EXISTS idx_chats_uid_ts ON chats(uid, ts DESC);
CREATE INDEX IF NOT EXISTS idx_chats_ts_room_uid ON chats(ts, room_id, uid);
CREATE INDEX IF NOT EXISTS idx_gifts_room_ts ON gifts(room_id, ts);
CREATE INDEX IF NOT EXISTS idx_gifts_ts ON gifts(ts);
CREATE INDEX IF NOT EXISTS idx_gifts_ts_room_uid_amt ON gifts(ts, room_id, uid, amount_fen);
CREATE INDEX IF NOT EXISTS idx_gifts_uid_ts ON gifts(uid, ts DESC);
CREATE INDEX IF NOT EXISTS idx_online_room_ts ON online_samples(room_id, ts);
CREATE INDEX IF NOT EXISTS idx_sessions_room_start ON live_sessions(room_id, start_ts);
CREATE INDEX IF NOT EXISTS idx_users_last_seen ON users(last_seen);
CREATE INDEX IF NOT EXISTS idx_users_nick ON users(nick COLLATE NOCASE);
`);

// 2. 从 chats 和 gifts 回填 users 维度表（按最新时间戳取最新非空 nick 与规范化 HTTPS avatar）
const userMap = new Map();
function mergeRow(uid, nick, avatar, ts) {
  const id = String(uid ?? '').trim();
  if (!id) return;
  const t = Number(ts) || 0;
  const n = String(nick ?? '').trim();
  const a = normalizeAvatar(avatar);
  const cur = userMap.get(id);
  if (!cur) {
    userMap.set(id, {
      uid: id,
      nick: n,
      nickTs: n && n !== '匿名' ? t : -1,
      avatar: a,
      avatarTs: a ? t : -1,
      firstSeen: t,
      lastSeen: t,
    });
    return;
  }
  if (t > 0 && (cur.firstSeen === 0 || t < cur.firstSeen)) cur.firstSeen = t;
  if (t > cur.lastSeen) cur.lastSeen = t;
  if (n && n !== '匿名' && t >= cur.nickTs) {
    cur.nick = n;
    cur.nickTs = t;
  } else if (!cur.nick && n) {
    cur.nick = n;
  }
  if (a && t >= cur.avatarTs) {
    cur.avatar = a;
    cur.avatarTs = t;
  }
}

console.log('[migrate] scanning chats & gifts for users backfill...');
for (const r of db.prepare("SELECT uid, nick, avatar, ts FROM chats WHERE uid IS NOT NULL AND uid <> '' AND (nick <> '' OR avatar <> '')").iterate()) {
  mergeRow(r.uid, r.nick, r.avatar, r.ts);
}
for (const r of db.prepare("SELECT uid, nick, avatar, ts FROM gifts WHERE uid IS NOT NULL AND uid <> '' AND (nick <> '' OR avatar <> '')").iterate()) {
  mergeRow(r.uid, r.nick, r.avatar, r.ts);
}
console.log(`[migrate] collected ${userMap.size} unique users to upsert`);

const upsertUserStmt = db.prepare(`
  INSERT INTO users(uid, nick, avatar, first_seen, last_seen)
  VALUES (?, ?, ?, ?, ?)
  ON CONFLICT(uid) DO UPDATE SET
    nick = CASE WHEN excluded.nick <> '' AND excluded.nick <> '匿名' THEN excluded.nick ELSE users.nick END,
    avatar = CASE WHEN excluded.avatar <> '' THEN excluded.avatar ELSE users.avatar END,
    first_seen = CASE WHEN users.first_seen = 0 OR (excluded.first_seen > 0 AND excluded.first_seen < users.first_seen) THEN excluded.first_seen ELSE users.first_seen END,
    last_seen = CASE WHEN excluded.last_seen > users.last_seen THEN excluded.last_seen ELSE users.last_seen END
`);

db.exec('BEGIN IMMEDIATE');
try {
  for (const u of userMap.values()) {
    upsertUserStmt.run(u.uid, u.nick || '匿名', u.avatar || '', u.firstSeen, u.lastSeen);
  }
  // 规范化 rooms 表头像协议
  for (const r of db.prepare("SELECT room_id, avatar FROM rooms WHERE avatar LIKE 'http://%'").all()) {
    db.prepare('UPDATE rooms SET avatar = ? WHERE room_id = ?').run(normalizeAvatar(r.avatar), r.room_id);
  }
  // 清理 chats / gifts 中已绑定 uid 行的冗余 avatar 和 nick（不触发 FTS content 更新触发器）
  const cCleared = db.prepare("UPDATE chats SET avatar = '', nick = '' WHERE uid IS NOT NULL AND uid <> '' AND (avatar <> '' OR nick <> '')").run().changes;
  const gCleared = db.prepare("UPDATE gifts SET avatar = '', nick = '' WHERE uid IS NOT NULL AND uid <> '' AND (avatar <> '' OR nick <> '')").run().changes;
  db.exec('COMMIT');
  console.log(`[migrate] upserted users=${userMap.size}, deduplicated chats=${cCleared}, gifts=${gCleared}`);
} catch (e) {
  try { db.exec('ROLLBACK'); } catch {}
  throw e;
}

// 3. 建 FTS5 虚表与触发器并重建索引
console.log('[migrate] ensuring chats_fts (trigram) and rebuilding index...');
db.exec(`
CREATE VIRTUAL TABLE IF NOT EXISTS chats_fts USING fts5(
  content,
  content='chats',
  content_rowid='id',
  tokenize='trigram'
);
CREATE TRIGGER IF NOT EXISTS trg_chats_ai AFTER INSERT ON chats BEGIN
  INSERT INTO chats_fts(rowid, content) VALUES (new.id, COALESCE(new.content, ''));
END;
CREATE TRIGGER IF NOT EXISTS trg_chats_ad AFTER DELETE ON chats BEGIN
  INSERT INTO chats_fts(chats_fts, rowid, content) VALUES('delete', old.id, COALESCE(old.content, ''));
END;
CREATE TRIGGER IF NOT EXISTS trg_chats_au AFTER UPDATE OF content ON chats BEGIN
  INSERT INTO chats_fts(chats_fts, rowid, content) VALUES('delete', old.id, COALESCE(old.content, ''));
  INSERT INTO chats_fts(rowid, content) VALUES (new.id, COALESCE(new.content, ''));
END;
`);
db.exec("INSERT INTO chats_fts(chats_fts) VALUES('rebuild');");
ensureDailyStatsTable(db);
const dayBounds = db.prepare('SELECT MIN(ts) AS mn, MAX(ts) AS mx FROM (SELECT ts FROM chats UNION ALL SELECT ts FROM gifts)').get();
if (dayBounds && dayBounds.mn && dayBounds.mx) {
  const days = new Set();
  for (let t = Number(dayBounds.mn); t <= Number(dayBounds.mx); t += 12 * 3600 * 1000) {
    days.add(formatYmd(t));
  }
  days.add(formatYmd(Number(dayBounds.mx)));
  let rolled = 0;
  for (const d of [...days].sort()) rolled += rollupDay(db, d);
  console.log(`[migrate] backfilled daily_room_stats for ${days.size} day(s), rows=${rolled}`);
}
db.exec('PRAGMA optimize;');

if (args.vacuum) {
  console.log('[migrate] running VACUUM + wal_checkpoint(TRUNCATE)...');
  db.exec('VACUUM;');
  db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
}

const totalUsers = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
const totalChats = db.prepare('SELECT COUNT(*) AS c FROM chats').get().c;
const totalGifts = db.prepare('SELECT COUNT(*) AS c FROM gifts').get().c;
db.close();

const afterBytes = fileSize(DB_PATH) + fileSize(DB_PATH + '-wal');
const savedPct = beforeBytes > 0 ? (((beforeBytes - afterBytes) / beforeBytes) * 100).toFixed(1) : '0.0';
console.log(`[migrate] done! users=${totalUsers} chats=${totalChats} gifts=${totalGifts}`);
console.log(`[migrate] size after:  ${fmtMB(afterBytes)} (db=${fmtMB(fileSize(DB_PATH))}, wal=${fmtMB(fileSize(DB_PATH + '-wal'))}), saved=${savedPct}%`);

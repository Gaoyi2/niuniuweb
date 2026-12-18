// 虎牙弹幕 / 礼物 / 在线人数采集进程（常驻，无端口）
// 用法: node collector.mjs [--rooms 485503,339124] [--db /path/to/test.db]
// 环境变量: DATA_DIR、KEEP_CHAT_DAYS（默认30）、KEEP_SAMPLE_DAYS（默认14）、KEEP_SESSION_DAYS（默认90）
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Taf } from 'huya-danma-listener/lib.js';
import toArrayBuffer from 'to-arraybuffer';
import WebSocket from 'ws';
import { R } from './jce.mjs';
import { ensureDailyStatsTable, formatYmd, rollupDay } from './rollup.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UA = 'Mozilla/5.0 (Linux; Android 10)';
const DATA_DIR = process.env.DATA_DIR || '/opt/niuniu-dev/data';
const META_INTERVAL_MS = 45 * 1000;
const KEEP_CHAT_DAYS = Math.max(1, Number(process.env.KEEP_CHAT_DAYS || 60));
const KEEP_SAMPLE_DAYS = Math.max(1, Number(process.env.KEEP_SAMPLE_DAYS || 14));
const KEEP_SESSION_DAYS = Math.max(7, Number(process.env.KEEP_SESSION_DAYS || 90));
const KEEP_USER_DAYS = Math.max(KEEP_CHAT_DAYS, Number(process.env.KEEP_USER_DAYS || 90));
const DAY_MS = 24 * 60 * 60 * 1000;

const FLUSH_INTERVAL_MS = 500;
const FLUSH_MAX_BATCH = 500;
const QUEUE_HARD_LIMIT = 20000;
const WS_HEARTBEAT_INTERVAL_MS = 15 * 1000;
const WS_HEARTBEAT_TIMEOUT_MS = 10 * 1000;
const WS_CONNECT_TIMEOUT_MS = 15 * 1000;
const WS_RECYCLE_MS = 25 * 60 * 1000;
const WS_OVERLAP_MS = 2000;
const WS_SUB_ACK_TIMEOUT_MS = 5000;

function log(msg) {
  console.log(`[${new Date().toISOString()}] ${msg}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- 参数 ----------
function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--rooms' && argv[i + 1]) out.rooms = argv[++i];
    else if (a === '--db' && argv[i + 1]) out.db = argv[++i];
  }
  return out;
}
const args = parseArgs(process.argv.slice(2));
const DB_PATH = args.db ? path.resolve(args.db) : path.join(DATA_DIR, 'niuniu.db');

// ---------- 配置 ----------
let configRooms = [];
try {
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
  configRooms = Array.isArray(cfg.rooms) ? cfg.rooms : [];
} catch (e) {
  log(`[main] load config.json error: ${e.message}`);
}
const configByRoom = new Map(configRooms.map((r) => [String(r.room), r]));
let roomIds = args.rooms
  ? args.rooms.split(',').map((s) => s.trim()).filter(Boolean)
  : configRooms.map((r) => String(r.room));
roomIds = [...new Set(roomIds)];

// ---------- 数据库 ----------
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA synchronous = NORMAL;');
db.exec('PRAGMA busy_timeout = 8000;');
db.exec('PRAGMA temp_store = MEMORY;');
db.exec('PRAGMA cache_size = -16000;');

db.exec(`
CREATE TABLE IF NOT EXISTS rooms (
  room_id TEXT PRIMARY KEY,
  uid INTEGER,
  nick TEXT,
  avatar TEXT,
  category TEXT,
  fans INTEGER,
  badge_name TEXT,
  live_status TEXT,
  online INTEGER DEFAULT 0,
  live_since INTEGER,
  last_live_ts INTEGER,
  updated_at INTEGER
);
CREATE TABLE IF NOT EXISTS users (
  uid TEXT PRIMARY KEY,
  nick TEXT NOT NULL DEFAULT '',
  avatar TEXT NOT NULL DEFAULT '',
  first_seen INTEGER NOT NULL DEFAULT 0,
  last_seen INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS chats (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id TEXT,
  ts INTEGER,
  uid TEXT,
  nick TEXT,
  content TEXT,
  avatar TEXT
);
CREATE TABLE IF NOT EXISTS gifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id TEXT,
  ts INTEGER,
  uid TEXT,
  nick TEXT,
  item_id INTEGER,
  item_name TEXT,
  count INTEGER,
  amount_fen INTEGER,
  avatar TEXT
);
CREATE TABLE IF NOT EXISTS online_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id TEXT,
  ts INTEGER,
  online INTEGER
);
CREATE TABLE IF NOT EXISTS exp_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id TEXT,
  ts INTEGER,
  level INTEGER,
  exp INTEGER
);
CREATE TABLE IF NOT EXISTS live_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id TEXT,
  uid INTEGER,
  start_ts INTEGER,
  end_ts INTEGER
);
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT
);
CREATE INDEX IF NOT EXISTS idx_chats_room_ts ON chats(room_id, ts);
CREATE INDEX IF NOT EXISTS idx_chats_ts ON chats(ts);
CREATE INDEX IF NOT EXISTS idx_chats_uid_ts ON chats(uid, ts DESC);
CREATE INDEX IF NOT EXISTS idx_gifts_room_ts ON gifts(room_id, ts);
CREATE INDEX IF NOT EXISTS idx_gifts_ts ON gifts(ts);
CREATE INDEX IF NOT EXISTS idx_gifts_uid_ts ON gifts(uid, ts DESC);
CREATE INDEX IF NOT EXISTS idx_online_room_ts ON online_samples(room_id, ts);
CREATE INDEX IF NOT EXISTS idx_exp_room_ts ON exp_samples(room_id, ts);
CREATE INDEX IF NOT EXISTS idx_sessions_room_start ON live_sessions(room_id, start_ts);
CREATE INDEX IF NOT EXISTS idx_users_last_seen ON users(last_seen);
CREATE INDEX IF NOT EXISTS idx_users_nick ON users(nick COLLATE NOCASE);
`);

// 旧库兼容：缺失 avatar 列时增量添加
function ensureColumn(table, column, type) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
}
ensureColumn('chats', 'avatar', 'TEXT');
ensureColumn('gifts', 'avatar', 'TEXT');
ensureColumn('gifts', 'pay_id', 'TEXT');
ensureColumn('gifts', 'template_type', 'INTEGER');
ensureDailyStatsTable(db);

// 外置内容 FTS5（trigram 分词支持中文任意子串检索，不重复存储弹幕原文）
const ftsExists = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='chats_fts'").get();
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
if (!ftsExists) {
  const existingChats = db.prepare('SELECT COUNT(*) AS c FROM chats').get().c;
  if (existingChats > 0) {
    log(`[init] rebuilding chats_fts for ${existingChats} existing chats...`);
    db.exec("INSERT INTO chats_fts(chats_fts) VALUES('rebuild');");
    log('[init] chats_fts rebuild complete');
  }
}

const STARTED_AT = Date.now();
db.prepare("INSERT OR IGNORE INTO meta(key, value) VALUES ('collection_started_at', ?)").run(String(STARTED_AT));
db.prepare("INSERT INTO meta(key, value) VALUES ('retention_days', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(KEEP_CHAT_DAYS));

// 心跳：Docker healthcheck + /api/health 用
const heartbeatStmt = db.prepare(
  "INSERT INTO meta(key, value) VALUES ('collector_heartbeat', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
);
function beat() {
  try {
    heartbeatStmt.run(String(Date.now()));
  } catch (e) {
    log(`[beat] error: ${e.message}`);
  }
}
beat();
const beatTimer = setInterval(beat, 20 * 1000);

// ---------- prepared statements ----------
const seedRoomStmt = db.prepare(`
  INSERT INTO rooms(room_id, nick, avatar, category, fans, badge_name, live_status)
  VALUES (?, ?, ?, ?, ?, ?, 'OFF')
  ON CONFLICT(room_id) DO UPDATE SET
    nick = COALESCE(excluded.nick, rooms.nick),
    avatar = COALESCE(excluded.avatar, rooms.avatar),
    category = COALESCE(excluded.category, rooms.category),
    fans = COALESCE(excluded.fans, rooms.fans),
    badge_name = COALESCE(excluded.badge_name, rooms.badge_name)
`);
const getRoomUidStmt = db.prepare('SELECT uid FROM rooms WHERE room_id = ?');
const updateRoomMetaStmt = db.prepare(`
  UPDATE rooms SET
    uid = COALESCE(?, uid),
    nick = COALESCE(NULLIF(?, ''), nick),
    avatar = COALESCE(NULLIF(?, ''), avatar),
    live_status = ?,
    updated_at = ?
  WHERE room_id = ?
`);
const getOpenSessionStmt = db.prepare('SELECT id FROM live_sessions WHERE room_id = ? AND end_ts IS NULL ORDER BY id DESC LIMIT 1');
const insertSessionStmt = db.prepare('INSERT INTO live_sessions(room_id, uid, start_ts, end_ts) VALUES (?, ?, ?, NULL)');
const closeSessionStmt = db.prepare('UPDATE live_sessions SET end_ts = ? WHERE room_id = ? AND end_ts IS NULL');
const setLiveSinceStmt = db.prepare('UPDATE rooms SET live_since = ? WHERE room_id = ?');
const clearLiveSinceStmt = db.prepare('UPDATE rooms SET live_since = NULL WHERE room_id = ?');
const setLastLiveStmt = db.prepare('UPDATE rooms SET last_live_ts = ? WHERE room_id = ?');
const updateOnlineStmt = db.prepare('UPDATE rooms SET online = ? WHERE room_id = ?');

const upsertUserStmt = db.prepare(`
  INSERT INTO users(uid, nick, avatar, first_seen, last_seen)
  VALUES (?, ?, ?, ?, ?)
  ON CONFLICT(uid) DO UPDATE SET
    nick = CASE WHEN excluded.nick <> '' AND excluded.nick <> '匿名' THEN excluded.nick ELSE users.nick END,
    avatar = CASE WHEN excluded.avatar <> '' THEN excluded.avatar ELSE users.avatar END,
    first_seen = CASE WHEN users.first_seen = 0 OR excluded.first_seen < users.first_seen THEN excluded.first_seen ELSE users.first_seen END,
    last_seen = CASE WHEN excluded.last_seen > users.last_seen THEN excluded.last_seen ELSE users.last_seen END
`);
const insertChatStmt = db.prepare('INSERT INTO chats(room_id, ts, uid, nick, content, avatar) VALUES (?, ?, ?, ?, ?, ?)');
const insertGiftStmt = db.prepare('INSERT INTO gifts(room_id, ts, uid, nick, item_id, item_name, count, amount_fen, avatar, pay_id, template_type) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
const insertSampleStmt = db.prepare('INSERT INTO online_samples(room_id, ts, online) VALUES (?, ?, ?)');
const insertExpStmt = db.prepare('INSERT INTO exp_samples(room_id, ts, level, exp) VALUES (?, ?, ?, ?)');

const deleteChatsBatchStmt = db.prepare('DELETE FROM chats WHERE id IN (SELECT id FROM chats WHERE ts < ? LIMIT 5000)');
const deleteGiftsBatchStmt = db.prepare('DELETE FROM gifts WHERE id IN (SELECT id FROM gifts WHERE ts < ? LIMIT 5000)');
const deleteSamplesBatchStmt = db.prepare('DELETE FROM online_samples WHERE id IN (SELECT id FROM online_samples WHERE ts < ? LIMIT 5000)');
const deleteExpBatchStmt = db.prepare('DELETE FROM exp_samples WHERE id IN (SELECT id FROM exp_samples WHERE ts < ? LIMIT 5000)');
const deleteSessionsStmt = db.prepare('DELETE FROM live_sessions WHERE end_ts IS NOT NULL AND end_ts < ?');
const deleteUsersBatchStmt = db.prepare('DELETE FROM users WHERE uid IN (SELECT uid FROM users WHERE last_seen > 0 AND last_seen < ? LIMIT 5000)');

const toStr = (v) => (v == null ? '' : Buffer.isBuffer(v) ? v.toString('utf8') : String(v));
const toAvatar = (v) => {
  const s = toStr(v).trim();
  if (!s) return '';
  if (/^http:\/\//i.test(s)) return 'https://' + s.slice(7);
  return /^https:\/\//i.test(s) ? s : '';
};

for (const roomId of roomIds) {
  const c = configByRoom.get(roomId);
  if (c) {
    seedRoomStmt.run(roomId, c.nick ?? null, c.avatar ? toAvatar(c.avatar) : null, c.category ?? null, c.fans ?? null, c.badge_name ?? null);
  } else {
    seedRoomStmt.run(roomId, null, null, null, null, null);
  }
}

// ---------- 500ms 批量写缓冲 ----------
let pendingChats = [];
let pendingGifts = [];
let pendingUsers = new Map();
let pendingOnline = new Map();
let pendingSamples = [];
let pendingExps = [];
let flushErrors = 0;

function enqueueUser(uid, nick, avatar, ts) {
  if (!uid) return;
  const prev = pendingUsers.get(uid);
  if (!prev) {
    pendingUsers.set(uid, { uid, nick: nick || '', avatar: avatar || '', firstTs: ts, lastTs: ts });
    return;
  }
  if (nick && nick !== '匿名') prev.nick = nick;
  if (avatar) prev.avatar = avatar;
  if (ts < prev.firstTs) prev.firstTs = ts;
  if (ts > prev.lastTs) prev.lastTs = ts;
}

function flushBatch() {
  if (
    !pendingChats.length &&
    !pendingGifts.length &&
    !pendingUsers.size &&
    !pendingOnline.size &&
    !pendingSamples.length &&
    !pendingExps.length
  ) {
    return;
  }
  const chats = pendingChats;
  const gifts = pendingGifts;
  const users = pendingUsers;
  const onlines = pendingOnline;
  const samples = pendingSamples;
  const exps = pendingExps;
  pendingChats = [];
  pendingGifts = [];
  pendingUsers = new Map();
  pendingOnline = new Map();
  pendingSamples = [];
  pendingExps = [];

  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const u of users.values()) {
        upsertUserStmt.run(u.uid, u.nick, u.avatar, u.firstTs, u.lastTs);
      }
      for (const c of chats) {
        // 已绑定 uid 的行不再重复存 92B avatar 和 nick，统一由 users 维度表关联
        insertChatStmt.run(c.room, c.ts, c.uid, c.uid ? '' : c.nick, c.content, '');
      }
      for (const g of gifts) {
        insertGiftStmt.run(g.room, g.ts, g.uid, g.uid ? '' : g.nick, g.itemId, g.itemName, g.count, g.amountFen, '', g.payId || '', g.templateType || 0);
      }
      for (const [room, online] of onlines.entries()) {
        updateOnlineStmt.run(online, room);
      }
      for (const s of samples) {
        insertSampleStmt.run(s.room, s.ts, s.online);
      }
      for (const ex of exps) {
        insertExpStmt.run(ex.room, ex.ts, ex.level, ex.exp);
      }
      db.exec('COMMIT');
      flushErrors = 0;
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch {}
      throw e;
    }
  } catch (e) {
    flushErrors++;
    log(`[flush] batch write error (#${flushErrors}): ${e.message}`);
    // 回放未落盘数据（有上限保护防 OOM）
    if (pendingChats.length + chats.length <= QUEUE_HARD_LIMIT) pendingChats = chats.concat(pendingChats);
    if (pendingGifts.length + gifts.length <= QUEUE_HARD_LIMIT) pendingGifts = gifts.concat(pendingGifts);
    for (const [k, v] of users.entries()) {
      if (!pendingUsers.has(k) && pendingUsers.size < QUEUE_HARD_LIMIT) pendingUsers.set(k, v);
    }
    for (const [k, v] of onlines.entries()) {
      if (!pendingOnline.has(k)) pendingOnline.set(k, v);
    }
    if (pendingSamples.length + samples.length <= QUEUE_HARD_LIMIT) pendingSamples = samples.concat(pendingSamples);
    if (pendingExps.length + exps.length <= QUEUE_HARD_LIMIT) pendingExps = exps.concat(pendingExps);
  }
}

const flushTimer = setInterval(flushBatch, FLUSH_INTERVAL_MS);

// ---------- 房间状态 ----------
const states = roomIds.map((room) => {
  const row = getRoomUidStmt.get(room);
  return {
    room,
    uid: row && row.uid != null ? Number(row.uid) : null,
    seen: new Set(),
    recentKeys: new Map(),
    lastSampleTs: 0,
    lastExp: null,
    lastStatus: null,
    online: 0,
    statChats: 0,
    statGifts: 0,
    statGuards: 0,
    statNobles: 0,
    activeSockets: new Set(),
  };
});

// ---------- 协议 helpers ----------
function baseinfo() {
  const parts = [
    Buffer.from([0x0c, 0x16, 0x00]),
    (() => {
      const s = Buffer.from('webh5&0.1.0&websocket');
      return Buffer.concat([Buffer.from([0x26, s.length]), s]);
    })(),
    (() => {
      const s = Buffer.from('HUYA&ZH&2052');
      return Buffer.concat([Buffer.from([0x36, s.length]), s]);
    })(),
    Buffer.from([0x46, 0x00, 0x56, 0x00, 0x6c, 0x76, 0x00, 0x86, 0x00, 0xa8, 0x0c]),
  ];
  return encodeURIComponent(Buffer.concat(parts).toString('base64'));
}

function cmd(n, payload) {
  const os = new Taf.JceOutputStream();
  os.writeInt32(0, n);
  if (payload && payload.length) {
    os.writeBytes(1, new Taf.BinBuffer(toArrayBuffer(payload)));
  }
  return Buffer.from(os.getBuffer());
}

const HEARTBEAT_FRAME = cmd(20, Buffer.alloc(0));

function sub(uid) {
  const gs = [`live:${uid}`, `chat:${uid}`];
  const parts = [Buffer.from([0x09, 0x00, gs.length])];
  for (const g of gs) {
    const b = Buffer.from(g, 'utf8');
    parts.push(Buffer.from([0x06, b.length]), b);
  }
  parts.push(Buffer.from([0x16, 0x00]));
  return cmd(16, Buffer.concat(parts));
}

function isDuplicate(state, msgId) {
  if (msgId == null) return false;
  const key = String(msgId);
  if (!key || key === '0') return false;
  if (state.seen.has(key)) return true;
  state.seen.add(key);
  if (state.seen.size > 12000) {
    const oldest = state.seen.values().next().value;
    state.seen.delete(oldest);
  }
  return false;
}

function isRecentDupKey(state, key, ttlMs = 15000) {
  const now = Date.now();
  const prev = state.recentKeys.get(key);
  if (prev && now - prev < ttlMs) return true;
  state.recentKeys.set(key, now);
  if (state.recentKeys.size > 2000) {
    for (const [k, t] of state.recentKeys.entries()) {
      if (now - t >= ttlMs) state.recentKeys.delete(k);
    }
  }
  return false;
}

// 虎牙贵族官方月费表（分）：1=剑士, 2=骑士, 3=领主, 4=公爵, 5=君王, 6=帝皇
const NOBLE_NAMES = { 1: '剑士', 2: '骑士', 3: '领主', 4: '公爵', 5: '君王', 6: '帝皇' };
const NOBLE_OPEN_FEN = { 1: 5000, 2: 30000, 3: 100000, 4: 1500000, 5: 5000000, 6: 15000000 };
const NOBLE_RENEW_FEN = { 1: 5000, 2: 30000, 3: 100000, 4: 1000000, 5: 3000000, 6: 5000000 };

// ---------- 消息解析 ----------
function dispatch(state, uri, body, msgId) {
  try {
    if (msgId != null && isDuplicate(state, msgId)) return;
    if (uri === 1400) {
      // 弹幕: m[0] 用户结构 (0=uid,2=nick,4=avatar)，m[3] 内容
      const m = new R(body).all();
      const u = m[0] && typeof m[0] === 'object' ? m[0] : {};
      const ts = Date.now();
      const uid = String(u[0] ?? '').trim();
      const nick = toStr(u[2]) || '匿名';
      const avatar = toAvatar(u[4]);
      const content = toStr(m[3]);
      enqueueUser(uid, nick, avatar, ts);
      pendingChats.push({ room: state.room, ts, uid, nick, content });
      state.statChats++;
    } else if (uri === 6501) {
      // 礼物: g[0]=iItemType, g[1]=strPayId, g[2]=数量, g[4]=uid, g[6]=nick, g[14]=avatar, g[16]=iTemplateType, g[20]=sPropsName, g[41]=lPayTotal(分)
      const g = new R(body).all();
      const ts = Date.now();
      const itemId = Number(g[0] ?? 0);
      const payId = toStr(g[1]).trim();
      const count = Number(g[2] ?? 0);
      const uid = String(g[4] ?? '').trim();
      const nick = toStr(g[6]) || '匿名';
      const avatar = toAvatar(g[14]);
      const templateType = Number(g[16] ?? 0) || 0;
      const itemName = toStr(g[20]);
      const rawFen = Number(g[41] ?? 0);
      const amountFen = Number.isFinite(rawFen) ? rawFen : 0;
      enqueueUser(uid, nick, avatar, ts);
      pendingGifts.push({ room: state.room, ts, uid, nick, itemId, itemName, count, amountFen, payId, templateType });
      state.statGifts++;
    } else if (uri === 1020001) {
      // 守护开通/续费/升级 (GuardianPresenterInfoNotice)
      // 0=lUid(主播), 2=iLevel, 3=lGuardianUid, 4=sGuardianNick, 5=eNoticeType(0=开通/续费 ENT_NEW, 1=进场 ENT_ENTER),
      // 6=iOpenDays, 9=sGuardianLogo, 11=iGuardType, 14=lEndTime, 16=sGuardName, 17=iOpType
      const p = new R(body).all();
      const pid = Number(p[0] ?? 0);
      if (state.uid && pid && pid !== state.uid) return;
      const noticeType = Number(p[5] ?? 0);
      if (noticeType !== 0) return; // 仅计 ENT_NEW (开通/续费/升级)，跳过 ENT_ENTER (进场)
      const ts = Date.now();
      const uid = String(p[3] ?? '').trim();
      const nick = toStr(p[4]) || '匿名';
      const avatar = toAvatar(p[9]);
      const openDays = Number(p[6] ?? 30) || 30;
      const months = Math.max(1, Math.floor(openDays / 30));
      const guardType = Number(p[11] ?? 0);
      const guardLevel = Number(p[2] ?? 1);
      const endTime = Number(p[14] ?? 0);
      const rawName = toStr(p[16]).trim();
      let guardName = rawName;
      let unitFen = 30000; // 初爱守护 ¥300/月
      let itemId = -1020001;
      if (/至尊|挚爱/.test(rawName) || guardType === 3) {
        guardName = rawName || '至尊守护';
        unitFen = 999900;
        itemId = -1020003;
      } else if (/超级|真爱/.test(rawName) || guardType === 2) {
        guardName = rawName || '超级守护';
        unitFen = 131400;
        itemId = -1020002;
      } else {
        guardName = rawName || '初爱守护';
      }
      const payId = `guard:${uid}:${endTime}:${guardLevel}:${openDays}`;
      if (isRecentDupKey(state, payId)) return;
      const amountFen = unitFen * months;
      enqueueUser(uid, nick, avatar, ts);
      pendingGifts.push({ room: state.room, ts, uid, nick, itemId, itemName: guardName, count: months, amountFen, payId, templateType: 1020001 });
      state.statGifts++;
      state.statGuards++;
      log(`[guard] room=${state.room} uid=${uid} nick=${nick} name=${guardName} months=${months} yuan=${(amountFen / 100).toFixed(2)} op=${Number(p[17] ?? 0)} type=${guardType}`);
    } else if (uri === 1001 || uri === 1006) {
      // 贵族开通/续费/升级 (1001 NobleNotice / 1006 NobleLevelNotice)
      // p[0] = NobleBase: 0=lUid, 1=sNickName, 2=iLevel, 3=sName, 5=lPid, 9=lEndTime, 12=iOpenFlag(1=荣升/开通,2=续费), 13=iMonths, 18=sLogoUrl, 22=tLevel{0:iNobleLevel,1:iAttrType}, 25=fPayValue
      const p = new R(body).all();
      const attrFromOuter = Number(p[1] ?? 0);
      if (uri === 1006 && attrFromOuter !== 66) return;
      const n = p[0] && typeof p[0] === 'object' ? p[0] : null;
      if (!n) return;
      const pid = Number(n[5] ?? 0);
      if (state.uid && pid && pid !== state.uid) return;
      const ts = Date.now();
      const uid = String(n[0] ?? '').trim();
      const nick = toStr(n[1]) || '匿名';
      const avatar = toAvatar(n[18]);
      const tLvl = n[22] && typeof n[22] === 'object' ? n[22] : {};
      const level = Number(tLvl[0] ?? n[2] ?? 0);
      const attrType = Number(tLvl[1] ?? attrFromOuter ?? 0);
      const openFlag = Number(n[12] ?? 0); // 1=开通/荣升, 2=续费
      const months = Math.max(1, Number(n[13] ?? 1) || 1);
      const endTime = Number(n[9] ?? 0);
      const fPayValue = Number(n[25] ?? 0);
      const isLegendary = attrType === 66 && openFlag === 1;
      const baseName = isLegendary ? '超神·帝皇' : (NOBLE_NAMES[level] || toStr(n[3]).trim() || `贵族Lv${level}`);
      const actionLabel = openFlag === 2 ? '续费' : '开通';
      const itemName = isLegendary ? '超神·帝皇' : `${actionLabel}${baseName}`;
      const itemId = isLegendary ? -100166 : -(100100 + Math.max(0, level));
      const payId = `noble:${uid}:${level}:${attrType}:${endTime}:${openFlag}:${months}`;
      if (isRecentDupKey(state, payId)) return;
      const tableUnitFen = openFlag === 2 ? (NOBLE_RENEW_FEN[level] || 0) : (NOBLE_OPEN_FEN[level] || 0);
      // 优先使用包内 fPayValue（元），否则回退官方价目表
      let amountFen = tableUnitFen * months;
      if (Number.isFinite(fPayValue) && fPayValue >= 10 && fPayValue <= 5000000) {
        amountFen = Math.round(fPayValue * 100);
      }
      if (amountFen > 0) {
        enqueueUser(uid, nick, avatar, ts);
        pendingGifts.push({ room: state.room, ts, uid, nick, itemId, itemName, count: months, amountFen, payId, templateType: uri });
        state.statGifts++;
        state.statNobles++;
      }
      log(`[noble] room=${state.room} uri=${uri} uid=${uid} nick=${nick} name=${itemName} lv=${level} flag=${openFlag} months=${months} fPay=${fPayValue} yuan=${(amountFen / 100).toFixed(2)}`);
    } else if (uri === 7708 || uri === 7709) {
      // 主播等级与实时经验 (PresenterLevelNotice): 10 经验 = ¥1.00
      const p = new R(body).all();
      const base = p[0] && typeof p[0] === 'object' ? p[0] : null;
      if (!base) return;
      const pid = Number(base[0] ?? 0);
      if (state.uid && pid && pid !== state.uid) return;
      const level = Number(base[1] ?? 0) || 0;
      const exp = Number(base[2] ?? 0) || 0;
      if (exp > 0 && exp !== state.lastExp) {
        state.lastExp = exp;
        pendingExps.push({ room: state.room, ts: Date.now(), level, exp });
      }
    } else if (uri === 8006) {
      // 在线人数: a[0] = iAttendeeCount
      const a = new R(body).all();
      const online = Number(a[0] ?? 0) || 0;
      const ts = Date.now();
      pendingOnline.set(state.room, online);
      state.online = online;
      if (ts - state.lastSampleTs >= 10000) {
        pendingSamples.push({ room: state.room, ts, online });
        state.lastSampleTs = ts;
      }
    }
    if (pendingChats.length + pendingGifts.length >= FLUSH_MAX_BATCH) {
      flushBatch();
    }
  } catch (e) {
    log(`[msg] room ${state.room} uri=${uri} parse error: ${e.message}`);
  }
}

function handleFrame(state, data, hooks) {
  try {
    const raw = Buffer.isBuffer(data) ? data : Buffer.from(toArrayBuffer(data));
    const c = new R(raw).all();
    const cmdType = Number(c[0] ?? 0);
    if (cmdType === 17) {
      if (hooks && hooks.onSubAck) hooks.onSubAck();
      return;
    }
    if (cmdType === 21) {
      if (hooks && hooks.onHeartbeatAck) hooks.onHeartbeatAck();
      return;
    }
    const payload = c[1] ? (Buffer.isBuffer(c[1]) ? c[1] : Buffer.from(c[1])) : Buffer.alloc(0);
    if (cmdType === 7) {
      const r = new R(payload).all();
      const uri = Number(r[1] ?? 0);
      const body = r[2] ? (Buffer.isBuffer(r[2]) ? r[2] : Buffer.from(r[2])) : Buffer.alloc(0);
      dispatch(state, uri, body, r[5] ?? null);
    } else if (cmdType === 22) {
      const r = new R(payload).all();
      const items = Array.isArray(r[1]) ? r[1] : [];
      if (!items.length) return;
      for (const it of items) {
        const uri = Number(it[0] ?? 0);
        const body = it[1] ? (Buffer.isBuffer(it[1]) ? it[1] : Buffer.from(it[1])) : Buffer.alloc(0);
        dispatch(state, uri, body, it[2] ?? null);
      }
    }
  } catch (e) {
    log(`[msg] room ${state.room} frame decode error: ${e.message}`);
  }
}

// ---------- WebSocket 零丢包连接管理（虎牙 cmd20 应用层心跳 + cmd17 确认 + Make-before-break 换连） ----------
let running = true;

function openWsConn(state, uid) {
  let ws;
  let settledClose = false;
  let settledReady = false;
  let hbTimer = null;
  let hbAckTimer = null;
  let subAckTimer = null;
  let connectTimer = null;
  let resolveReady;
  let resolveClose;
  let resolveStale;
  let settledStale = false;
  const ready = new Promise((r) => { resolveReady = r; });
  const closed = new Promise((r) => { resolveClose = r; });
  const stale = new Promise((r) => { resolveStale = r; });
  const openedAt = Date.now();

  const markReady = () => {
    if (subAckTimer) { clearTimeout(subAckTimer); subAckTimer = null; }
    if (!settledReady) {
      settledReady = true;
      resolveReady(true);
    }
  };

  const clearHbAck = () => {
    if (hbAckTimer) { clearTimeout(hbAckTimer); hbAckTimer = null; }
  };

  const cleanup = (reason) => {
    if (hbTimer) { clearInterval(hbTimer); hbTimer = null; }
    clearHbAck();
    if (subAckTimer) { clearTimeout(subAckTimer); subAckTimer = null; }
    if (connectTimer) { clearTimeout(connectTimer); connectTimer = null; }
    if (ws) state.activeSockets.delete(ws);
    if (!settledReady) {
      settledReady = true;
      resolveReady(false);
    }
    if (!settledClose) {
      settledClose = true;
      try {
        if (ws) {
          ws.removeAllListeners();
          ws.on('error', () => {});
          ws.terminate();
        }
      } catch {}
      resolveClose(reason);
    }
  };

  try {
    ws = new WebSocket('wss://wsapi.huya.com/?baseinfo=' + baseinfo(), { perMessageDeflate: false });
  } catch (e) {
    log(`[ws] room ${state.room} create error: ${e.message}`);
    cleanup('create-error');
    return { ready, closed, close: () => cleanup('manual'), openedAt, isClosed: () => true };
  }

  state.activeSockets.add(ws);

  connectTimer = setTimeout(() => {
    log(`[ws] room ${state.room} connect timeout (${WS_CONNECT_TIMEOUT_MS}ms)`);
    cleanup('connect-timeout');
  }, WS_CONNECT_TIMEOUT_MS);

  ws.on('open', () => {
    if (connectTimer) { clearTimeout(connectTimer); connectTimer = null; }
    try {
      ws.send(sub(uid));
    } catch (e) {
      log(`[ws] room ${state.room} send subscribe error: ${e.message}`);
      cleanup('send-error');
      return;
    }
    log(`[ws] room ${state.room} connected uid=${uid}`);
    // 等 cmd 17 (RegisterGroupRsp) 确认后再算 ready（5s 兜底）
    subAckTimer = setTimeout(markReady, WS_SUB_ACK_TIMEOUT_MS);
    hbTimer = setInterval(() => {
      if (settledClose || !ws || ws.readyState !== WebSocket.OPEN) return;
      try {
        ws.send(HEARTBEAT_FRAME);
        ws.ping();
      } catch {
        cleanup('hb-send-error');
        return;
      }
      clearHbAck();
      hbAckTimer = setTimeout(() => {
        if (!settledStale && !settledClose) {
          settledStale = true;
          log(`[ws] room ${state.room} cmd21 heartbeat slow (${WS_HEARTBEAT_TIMEOUT_MS}ms), triggering make-before-break replacement`);
          resolveStale('hb-stale');
        }
      }, WS_HEARTBEAT_TIMEOUT_MS);
    }, WS_HEARTBEAT_INTERVAL_MS);
  });

  ws.on('pong', () => {
    clearHbAck();
  });

  const frameHooks = {
    onSubAck: markReady,
    onHeartbeatAck: clearHbAck,
  };

  ws.on('message', (data) => {
    clearHbAck();
    handleFrame(state, data, frameHooks);
  });

  ws.on('error', (e) => {
    log(`[ws] room ${state.room} error: ${e.message}`);
    cleanup('error');
  });

  ws.on('close', (code) => {
    if (!settledClose) log(`[ws] room ${state.room} closed code=${code}`);
    cleanup('close');
  });

  return {
    ready,
    closed,
    stale,
    openedAt,
    isClosed: () => settledClose,
    close: (reason = 'replaced') => cleanup(reason),
  };
}

async function wsLoop(state) {
  let backoffMs = 2000;
  let current = null;

  while (running) {
    if (state.uid == null) {
      await sleep(1000);
      continue;
    }

    if (!current || current.isClosed()) {
      const conn = openWsConn(state, state.uid);
      const ok = await conn.ready;
      if (!running) { conn.close('shutdown'); break; }
      if (!ok) {
        const jitter = Math.floor(backoffMs * (0.8 + Math.random() * 0.4));
        log(`[ws] room ${state.room} connect failed, retry in ${(jitter / 1000).toFixed(1)}s`);
        backoffMs = Math.min(backoffMs * 2, 30000);
        await sleep(jitter);
        continue;
      }
      current = conn;
    }

    // 等待：要么 25 分钟无缝换连、要么心跳变慢触发无缝先建后断、要么连接真实断开
    let recycleTimer = null;
    const outcome = await Promise.race([
      current.closed.then((reason) => ({ kind: 'closed', reason })),
      current.stale.then((reason) => ({ kind: 'stale', reason })),
      new Promise((resolve) => {
        recycleTimer = setTimeout(() => resolve({ kind: 'recycle' }), WS_RECYCLE_MS);
      }),
    ]);
    if (recycleTimer) clearTimeout(recycleTimer);
    if (!running) {
      if (current) current.close('shutdown');
      break;
    }

    if (outcome.kind === 'recycle' || outcome.kind === 'stale') {
      // Make-before-break：先建新连接并等 cmd 17 进组确认，重叠 2s 后再优雅关闭旧连接（零断流）
      backoffMs = 2000;
      const next = openWsConn(state, state.uid);
      const nextOk = await next.ready;
      if (!running) {
        next.close('shutdown');
        current.close('shutdown');
        break;
      }
      if (nextOk) {
        await sleep(WS_OVERLAP_MS);
        const old = current;
        current = next;
        old.close(outcome.kind === 'stale' ? 'hb-replaced' : 'recycle-replaced');
        log(`[ws] room ${state.room} seamless ${outcome.kind} replace complete`);
      } else if (outcome.kind === 'stale') {
        // 旧连接已假死且新连失败，立刻关闭旧连走退避重连
        current.close('hb-replace-failed');
        current = null;
        await sleep(1500);
      } else {
        log(`[ws] room ${state.room} seamless recycle failed, keeping existing socket and retrying in 30s`);
        await sleep(30000);
      }
      continue;
    }

    // 真实断开：根据存活时长决定退避重置或指数退避
    const livedMs = Date.now() - current.openedAt;
    if (livedMs >= 15000) backoffMs = 2000;
    current = null;
    const jitter = Math.floor(backoffMs * (0.8 + Math.random() * 0.4));
    log(`[ws] room ${state.room} reconnect in ${(jitter / 1000).toFixed(1)}s (reason=${outcome.reason})`);
    backoffMs = Math.min(backoffMs * 2, 30000);
    await sleep(jitter);
  }
}

// ---------- 元数据轮询 ----------
async function pollMeta(state) {
  const res = await fetch(
    `https://mp.huya.com/cache.php?m=Live&do=profileRoom&roomid=${encodeURIComponent(state.room)}`,
    { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10000) }
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const j = await res.json();
  const d = j && j.data;
  if (!d) throw new Error('empty data');
  const p = d.profileInfo || {};
  const uid = p.uid != null ? Number(p.uid) : null;
  const nick = p.nick || '';
  const avatar = toAvatar(p.avatar180 || '');
  const liveStatus = d.liveStatus || 'OFF';
  const now = Date.now();

  updateRoomMetaStmt.run(uid, nick, avatar, liveStatus, now, state.room);
  if (uid != null) state.uid = uid;

  const open = getOpenSessionStmt.get(state.room);
  if (liveStatus === 'ON') {
    if (!open) {
      insertSessionStmt.run(state.room, uid, now);
      setLiveSinceStmt.run(now, state.room);
    }
    setLastLiveStmt.run(now, state.room);
  } else {
    if (open) {
      closeSessionStmt.run(now, state.room);
    }
    clearLiveSinceStmt.run(state.room);
  }

  if (state.lastStatus !== liveStatus) {
    log(`[meta] room ${state.room} live_status=${liveStatus} uid=${uid ?? '-'} nick=${nick || '-'} session=${open ? 'open' : 'none'}`);
    state.lastStatus = liveStatus;
  }
}

async function metaLoop(state) {
  while (running) {
    try {
      await pollMeta(state);
    } catch (e) {
      log(`[meta] room ${state.room} fetch error: ${e.message}`);
    }
    await sleep(META_INTERVAL_MS);
  }
}

// ---------- 分批清理 + WAL 检查点维护 ----------
let cleaning = false;
async function deleteInChunks(stmt, cutoff) {
  let total = 0;
  while (running) {
    const ch = stmt.run(cutoff).changes;
    total += ch;
    if (ch < 5000) break;
    await sleep(50);
  }
  return total;
}

async function cleanup() {
  if (cleaning || !running) return;
  cleaning = true;
  try {
    const now = Date.now();
    const c1 = await deleteInChunks(deleteChatsBatchStmt, now - KEEP_CHAT_DAYS * DAY_MS);
    const c2 = await deleteInChunks(deleteGiftsBatchStmt, now - KEEP_CHAT_DAYS * DAY_MS);
    const c3 = await deleteInChunks(deleteSamplesBatchStmt, now - KEEP_SAMPLE_DAYS * DAY_MS);
    const c3b = await deleteInChunks(deleteExpBatchStmt, now - KEEP_CHAT_DAYS * DAY_MS);
    const c4 = deleteSessionsStmt.run(now - KEEP_SESSION_DAYS * DAY_MS).changes;
    const c5 = await deleteInChunks(deleteUsersBatchStmt, now - KEEP_USER_DAYS * DAY_MS);
    try {
      db.exec('PRAGMA wal_checkpoint(PASSIVE);');
      db.exec('PRAGMA optimize;');
    } catch (e) {
      log(`[cleanup] pragma maintenance warn: ${e.message}`);
    }
    log(`[cleanup] removed chats=${c1} gifts=${c2} samples=${c3} exps=${c3b} sessions=${c4} users=${c5}`);
  } catch (e) {
    log(`[cleanup] error: ${e.message}`);
  } finally {
    cleaning = false;
  }
}

// ---------- 启动与优雅停机 ----------
function shutdown(sig, exitCode = 0) {
  if (!running) return;
  running = false;
  log(`[main] ${sig} received, flushing and exiting`);
  clearInterval(beatTimer);
  clearInterval(flushTimer);
  clearInterval(cleanupTimer);
  clearInterval(rollupTimer);
  clearInterval(statsTimer);
  for (const s of states) {
    for (const ws of s.activeSockets) {
      try {
        ws.removeAllListeners();
        ws.on('error', () => {});
        ws.terminate();
      } catch {}
    }
    s.activeSockets.clear();
  }
  try { flushBatch(); } catch (e) { log(`[main] final flush error: ${e.message}`); }
  try { db.exec('PRAGMA wal_checkpoint(PASSIVE);'); } catch {}
  try { db.close(); } catch {}
  process.exit(exitCode);
}

process.on('uncaughtException', (e) => {
  log(`[fatal] uncaughtException: ${(e && e.stack) || e}`);
  shutdown('uncaughtException', 1);
});
process.on('unhandledRejection', (e) => {
  log(`[error] unhandledRejection: ${(e && e.stack) || e}`);
});
process.on('SIGINT', () => shutdown('SIGINT', 0));
process.on('SIGTERM', () => shutdown('SIGTERM', 0));

log(`[main] collector start db=${DB_PATH} rooms=${roomIds.join(',')} keep_days=${KEEP_CHAT_DAYS} started_at=${STARTED_AT}`);

cleanup();
const cleanupTimer = setInterval(cleanup, 60 * 60 * 1000);

// 每日长期汇总滚存：每 15 分钟更新今天，并在跨日或启动时固化昨天
let lastRolledDay = '';
function runDailyRollup() {
  try {
    const now = Date.now();
    const today = formatYmd(now);
    const yesterday = formatYmd(now - DAY_MS);
    if (lastRolledDay !== today) {
      rollupDay(db, yesterday);
      lastRolledDay = today;
    }
    const n = rollupDay(db, today);
    log(`[rollup] updated daily_room_stats day=${today} rooms=${n}`);
  } catch (e) {
    log(`[rollup] error: ${e.message}`);
  }
}
setTimeout(runDailyRollup, 15 * 1000);
const rollupTimer = setInterval(runDailyRollup, 15 * 60 * 1000);

const statsTimer = setInterval(() => {
  const parts = [];
  for (const s of states) {
    const extra = (s.statGuards || s.statNobles) ? ` guard+${s.statGuards} noble+${s.statNobles}` : '';
    parts.push(`room ${s.room} chats+${s.statChats} gifts+${s.statGifts}${extra} online=${s.online}`);
    s.statChats = 0;
    s.statGifts = 0;
    s.statGuards = 0;
    s.statNobles = 0;
  }
  log(`[stats] ${parts.join(' | ')}`);
}, 5 * 60 * 1000);

for (const s of states) {
  metaLoop(s);
  wsLoop(s);
}

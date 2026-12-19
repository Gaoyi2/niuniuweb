// 数据看板 HTTP API + 静态页面，默认仅绑定 127.0.0.1（可用 HOST 覆盖）
// 环境变量: HOST（默认 127.0.0.1）、PORT（默认 3210）、NIUNIU_DB 或 DATA_DIR/niuniu.db
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeExpRevenueMap, extractTopKeywords, getExpFullStartMs } from './rollup.mjs';
import { createCosmosService } from './cosmos.mjs';
import {
  aggregateConsumers,
  aggregateConsumerDetail,
  attributeGifts,
  computeRoomOutputMap,
  discoverUncatalogedPairs,
  loadLotteryCatalog,
} from './spending.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3210);
const HOST = process.env.HOST || '127.0.0.1';
const DATA_DIR = process.env.DATA_DIR || '/opt/niuniu-dev/data';
const DB_PATH = process.env.NIUNIU_DB || path.join(DATA_DIR, 'niuniu.db');
const INDEX_HTML = path.join(__dirname, 'public', 'index.html');
const ASSETS_DIR = path.join(__dirname, 'public', 'assets');
const CONFIG_PATH = path.join(__dirname, 'config.json');
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA busy_timeout = 5000;');
db.exec('PRAGMA query_only = ON;');
db.exec('PRAGMA temp_store = MEMORY;');
db.exec('PRAGMA cache_size = -32000;');
db.exec('PRAGMA mmap_size = 268435456;');

const num = (v) => (v == null ? 0 : Number(v) || 0);
const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const normalizeAvatar = (u) => {
  const s = String(u ?? '').trim();
  if (!s) return '';
  if (/^http:\/\//i.test(s)) return 'https://' + s.slice(7);
  return s;
};
const qAll = (sql, ...params) => db.prepare(sql).all(...params);
const qGet = (sql, ...params) => db.prepare(sql).get(...params);

function hasTable(name) {
  try {
    return !!qGet("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name = ?", name);
  } catch {
    return false;
  }
}

let _hasUsersCache = { v: false, at: 0 };
let _hasFtsCache = { v: false, at: 0 };
let _hasDailyStatsCache = { v: false, at: 0 };
let _hasPayIdCache = { v: false, at: 0 };
let _expFullStartCache = { v: null, at: 0 };
function getExpFullStart() {
  const now = Date.now();
  if (_expFullStartCache.v != null || now - _expFullStartCache.at < 60000) return _expFullStartCache.v;
  _expFullStartCache = { v: getExpFullStartMs(db), at: now };
  return _expFullStartCache.v;
}
function hasGiftsPayIdCol() {
  const now = Date.now();
  if (_hasPayIdCache.v || now - _hasPayIdCache.at < 30000) return _hasPayIdCache.v;
  try {
    const cols = qAll('PRAGMA table_info(gifts)');
    _hasPayIdCache = { v: cols.some((c) => String(c.name) === 'pay_id'), at: now };
  } catch {
    _hasPayIdCache = { v: false, at: now };
  }
  return _hasPayIdCache.v;
}
function hasUsersTable() {
  const now = Date.now();
  if (_hasUsersCache.v || now - _hasUsersCache.at < 10000) return _hasUsersCache.v;
  _hasUsersCache = { v: hasTable('users'), at: now };
  return _hasUsersCache.v;
}
function hasFtsTable() {
  const now = Date.now();
  if (_hasFtsCache.v || now - _hasFtsCache.at < 10000) return _hasFtsCache.v;
  _hasFtsCache = { v: hasTable('chats_fts'), at: now };
  return _hasFtsCache.v;
}
function hasDailyStatsTable() {
  const now = Date.now();
  if (_hasDailyStatsCache.v || now - _hasDailyStatsCache.at < 10000) return _hasDailyStatsCache.v;
  _hasDailyStatsCache = { v: hasTable('daily_room_stats'), at: now };
  return _hasDailyStatsCache.v;
}

function log(msg) {
  console.log(`[${new Date().toISOString()}] ${msg}`);
}

// ---------- 短 TTL 响应缓存 ----------
const apiCache = new Map();
const API_CACHE_MAX = 120;
function cachedJson(key, ttlMs, computeFn) {
  const now = Date.now();
  const hit = apiCache.get(key);
  if (hit && hit.exp > now) {
    apiCache.delete(key);
    apiCache.set(key, hit);
    return hit.payload;
  }
  const value = computeFn();
  const payload = JSON.stringify(value);
  if (apiCache.size >= API_CACHE_MAX) {
    const oldest = apiCache.keys().next().value;
    apiCache.delete(oldest);
  }
  apiCache.set(key, { payload, exp: now + ttlMs });
  return payload;
}

// ---------- 轻量单 IP 限流（防扫描器刷爆检索接口） ----------
const rateBuckets = new Map();
function checkRateLimit(ip, bucket, maxReq, windowMs) {
  const now = Date.now();
  const k = `${bucket}:${ip}`;
  let b = rateBuckets.get(k);
  if (!b || b.resetAt <= now) {
    b = { count: 0, resetAt: now + windowMs };
    rateBuckets.set(k, b);
  }
  b.count++;
  return b.count <= maxReq;
}
const rateCleanTimer = setInterval(() => {
  const now = Date.now();
  for (const [k, b] of rateBuckets.entries()) {
    if (b.resetAt <= now) rateBuckets.delete(k);
  }
}, 60 * 1000);
rateCleanTimer.unref();

function getClientIp(req) {
  const xff = String(req.headers['x-forwarded-for'] || '').trim();
  if (xff) return xff.split(',')[0].trim();
  return String(req.socket && req.socket.remoteAddress || 'unknown');
}

// ---------- 时间范围 ----------
function startOfDay(ts) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function parseDateParam(raw) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(raw == null ? '' : raw).trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(y, mo - 1, d, 0, 0, 0, 0);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return { y, m: mo, d, ts: dt.getTime() };
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function customRangeLabel(a, b) {
  if (a.y === b.y) return `${pad2(a.m)}-${pad2(a.d)} ~ ${pad2(b.m)}-${pad2(b.d)}`;
  return `${a.y}-${pad2(a.m)}-${pad2(a.d)} ~ ${b.y}-${pad2(b.m)}-${pad2(b.d)}`;
}

const RANGE_KEYS = ['today', 'yesterday', '7d', 'month', 'lastmonth', '30d', 'custom', 'all'];

function getRange(rawKey, rawFrom, rawTo, allowAll = false) {
  const now = Date.now();
  const todayStart = startOfDay(now);
  let key = RANGE_KEYS.includes(rawKey) ? rawKey : 'today';
  if (key === 'all' && !allowAll) key = '30d';

  if (key === 'all') {
    return { key: 'all', from: 0, to: now + 60000, label: '全部历史', closed: false };
  }

  if (key === 'custom') {
    const fromDate = parseDateParam(rawFrom);
    const toDate = parseDateParam(rawTo);
    if (fromDate && toDate) {
      const days = Math.round((toDate.ts - fromDate.ts) / DAY_MS) + 1;
      if (toDate.ts >= fromDate.ts && days <= 366) {
        const toExclusive = new Date(toDate.y, toDate.m - 1, toDate.d + 1, 0, 0, 0, 0).getTime();
        return {
          key: 'custom',
          from: fromDate.ts,
          to: toExclusive,
          label: customRangeLabel(fromDate, toDate),
          closed: toExclusive <= todayStart,
        };
      }
    }
    key = 'today';
  }

  if (key === 'yesterday') {
    const y = new Date(todayStart);
    y.setDate(y.getDate() - 1);
    return { key, from: y.getTime(), to: todayStart, label: '昨天', closed: true };
  }
  if (key === '7d') {
    const s = new Date(todayStart);
    s.setDate(s.getDate() - 6);
    return { key, from: s.getTime(), to: now, label: '近7天', closed: false };
  }
  if (key === 'month') {
    const s = new Date(now);
    s.setDate(1);
    s.setHours(0, 0, 0, 0);
    return { key, from: s.getTime(), to: now, label: '本月', closed: false };
  }
  if (key === 'lastmonth') {
    const s = new Date(now);
    s.setDate(1);
    s.setHours(0, 0, 0, 0);
    const end = s.getTime();
    const p = new Date(s);
    p.setMonth(p.getMonth() - 1);
    return { key, from: p.getTime(), to: end, label: '上月', closed: true };
  }
  if (key === '30d') {
    const s = new Date(todayStart);
    s.setDate(s.getDate() - 29);
    return { key, from: s.getTime(), to: now, label: '近30天', closed: false };
  }
  return { key: 'today', from: todayStart, to: now, label: '今天', closed: false };
}

function rangeFromSearchParams(sp, allowAll = false) {
  return getRange(sp.get('range'), sp.get('from'), sp.get('to'), allowAll);
}

function wantCompare(sp) {
  const v = sp.get('compare');
  return v === '1' || v === 'true';
}

function prevRange(range) {
  const span = range.to - range.from;
  return { from: range.from - span, to: range.from };
}

function growthPct(cur, prev) {
  if (!(prev > 0)) return null;
  return Number((((cur - prev) / prev) * 100).toFixed(1));
}

function clampInt(raw, defVal, minVal, maxVal) {
  if (raw == null || raw === '') return defVal;
  const n = Number(raw);
  if (!Number.isFinite(n)) return defVal;
  return Math.max(minVal, Math.min(maxVal, Math.trunc(n)));
}

function parsePositiveInt(raw) {
  if (raw == null || raw === '') return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

// ---------- 基础查询 ----------
function getMeta(key) {
  try {
    const row = qGet('SELECT value FROM meta WHERE key = ?', key);
    return row ? String(row.value ?? '') : '';
  } catch {
    return '';
  }
}

function getCollectionStartedAt() {
  return num(getMeta('collection_started_at'));
}

function getRetentionDays() {
  const fromMeta = num(getMeta('retention_days'));
  if (fromMeta > 0) return fromMeta;
  return Math.max(1, Number(process.env.KEEP_CHAT_DAYS || 60));
}

function getRooms() {
  return qAll('SELECT * FROM rooms ORDER BY rowid ASC');
}

function liveSecondsSql(roomFilter) {
  return `SELECT room_id, SUM(MAX(0, MIN(COALESCE(end_ts, ?), ?) - MAX(start_ts, ?))) AS sec
          FROM live_sessions
          WHERE start_ts < ? AND (end_ts IS NULL OR end_ts > ?) ${roomFilter ? 'AND room_id = ?' : ''}
          GROUP BY room_id`;
}

// ---------- config.json 阵营元数据热读取 ----------
let cachedRosterMeta = { mtimeMs: 0, map: new Map() };
function getRosterMetaMap() {
  try {
    const st = fs.statSync(CONFIG_PATH);
    if (st.mtimeMs !== cachedRosterMeta.mtimeMs) {
      const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
      const map = new Map();
      const list = Array.isArray(raw && raw.rooms) ? raw.rooms : [];
      for (const item of list) {
        const rid = String(item && item.room || '').trim();
        if (!rid) continue;
        map.set(rid, {
          group: String(item.group || 'niuniu'),
          group_label: String(item.group_label || '牛牛传媒'),
          role: String(item.role || '主播'),
          tier: String(item.tier || '核心'),
          tagline: String(item.tagline || ''),
        });
      }
      cachedRosterMeta = { mtimeMs: st.mtimeMs, map };
    }
  } catch {}
  return cachedRosterMeta.map;
}

function matchGroupFilter(metaGroup, filter) {
  if (!filter || filter === 'all') return true;
  if (filter === 'bosses') return metaGroup === 'boss_behind' || metaGroup === 'boss_niuniu';
  return metaGroup === filter;
}

function roomBase(row) {
  const liveOn = row.live_status === 'ON';
  const av = normalizeAvatar(row.avatar);
  const rid = String(row.room_id);
  const meta = getRosterMetaMap().get(rid) || {
    group: 'niuniu',
    group_label: '牛牛传媒',
    role: '主播',
    tier: '核心',
    tagline: '',
  };
  return {
    room_id: row.room_id,
    nick: row.nick ?? '',
    avatar: av,
    avatar_proxy: av ? ('api/room-avatar/' + encodeURIComponent(rid)) : '',
    category: row.category ?? '',
    fans: num(row.fans),
    badge_name: row.badge_name ?? '',
    uid: num(row.uid),
    live_status: row.live_status || 'OFF',
    online_now: liveOn ? num(row.online) : 0,
    live_since: liveOn ? (row.live_since ?? null) : null,
    group: meta.group,
    group_label: meta.group_label,
    role: meta.role,
    tier: meta.tier,
    tagline: meta.tagline,
  };
}

function buildRevenueMaps(from, to, paidGiftRows) {
  const expStart = getExpFullStart();
  const giftOutMap = computeRoomOutputMap(paidGiftRows);
  const expMap = computeExpRevenueMap(db, from, to);

  // 模式判定：
  // 1) 'exp'    : 区间完全位于经验全量采集之后（如 2026-12-19 00:00 起每一天），以虎牙官方经验增量为准（与主流站 100% 同源）
  // 2) 'hybrid' : 跨 2026-12-19 00:00 边界的多日区间（如近 7 天），边界前用实采礼物产出、边界后用官方经验增量无缝拼接
  // 3) 'gift'   : 早于经验全量采集的历史区间（如 2026-12-18 及以前），用实采礼物产出
  let source = 'gift';
  let preGiftMap = null;
  let postExpMap = null;
  let postGiftMap = null;
  if (expStart != null && from >= expStart) {
    source = 'exp';
  } else if (expStart != null && from < expStart && to > expStart) {
    source = 'hybrid';
    const preRows = [];
    const postRows = [];
    for (const r of paidGiftRows) {
      if (num(r.ts) < expStart) preRows.push(r);
      else postRows.push(r);
    }
    preGiftMap = computeRoomOutputMap(preRows);
    postGiftMap = computeRoomOutputMap(postRows);
    postExpMap = computeExpRevenueMap(db, expStart, to);
  }

  function resolveRoom(roomId) {
    const rid = String(roomId);
    const gOut = giftOutMap.get(rid);
    const giftFen = gOut ? gOut.outputFen : 0;
    const expInfo = expMap.get(rid);
    const expFen = expInfo ? num(expInfo.expRevenueFen) : null;

    if (source === 'exp') {
      const primaryFen = expInfo ? num(expInfo.expRevenueFen) : giftFen;
      return { primaryFen, giftFen, expFen, source: expInfo ? 'exp' : 'gift' };
    }
    if (source === 'hybrid') {
      const preG = preGiftMap.get(rid);
      const preFen = preG ? preG.outputFen : 0;
      const postE = postExpMap.get(rid);
      const postG = postGiftMap.get(rid);
      const postFen = postE ? num(postE.expRevenueFen) : (postG ? postG.outputFen : 0);
      return { primaryFen: preFen + postFen, giftFen, expFen, source: 'hybrid' };
    }
    return { primaryFen: giftFen, giftFen, expFen, source: 'gift' };
  }

  return { source, giftOutMap, expMap, resolveRoom };
}

function collectOverviewMaps(from, to) {
  const chatMap = new Map();
  const giftMap = new Map();
  const activeMap = new Map();
  const peakMap = new Map();
  const liveMap = new Map();
  const liveTo = Math.min(to, Date.now());

  for (const r of qAll(
    `SELECT room_id, COUNT(*) AS c,
            COUNT(DISTINCT CASE WHEN uid IS NOT NULL AND uid <> '' THEN uid END) AS u
     FROM chats WHERE ts >= ? AND ts < ? GROUP BY room_id`, from, to)) chatMap.set(r.room_id, r);
  for (const r of qAll(
    `SELECT room_id, COUNT(*) AS c,
            COUNT(DISTINCT CASE WHEN uid IS NOT NULL AND uid <> '' THEN uid END) AS u,
            COALESCE(SUM(amount_fen), 0) AS fen
     FROM gifts WHERE ts >= ? AND ts < ? GROUP BY room_id`, from, to)) giftMap.set(r.room_id, r);
  // 有效产出口径修正 + 虎牙官方经验流水（主流水）双轨映射
  const payIdSel = hasGiftsPayIdCol() ? ', pay_id' : '';
  const paidGiftRows = qAll(
    `SELECT id, ts, room_id, uid, item_id, item_name, count, amount_fen${payIdSel}
     FROM gifts WHERE ts >= ? AND ts < ? AND amount_fen > 0`,
    from, to
  );
  const revMaps = buildRevenueMaps(from, to, paidGiftRows);
  for (const [rid, gf] of giftMap.entries()) {
    const out = revMaps.giftOutMap.get(String(rid));
    gf.fen = out ? out.outputFen : 0;
  }
  for (const r of qAll(
    `SELECT room_id, COUNT(DISTINCT uid) AS u FROM (
       SELECT room_id, uid FROM chats WHERE ts >= ? AND ts < ? AND uid IS NOT NULL AND uid <> ''
       UNION
       SELECT room_id, uid FROM gifts WHERE ts >= ? AND ts < ? AND uid IS NOT NULL AND uid <> ''
     ) GROUP BY room_id`, from, to, from, to)) activeMap.set(r.room_id, r);
  for (const r of qAll(
    `SELECT room_id, MAX(online) AS p FROM online_samples WHERE ts >= ? AND ts < ? GROUP BY room_id`,
    from, to)) peakMap.set(r.room_id, r);
  for (const r of qAll(liveSecondsSql(false), liveTo, liveTo, from, liveTo, from)) liveMap.set(r.room_id, r);

  return { chatMap, giftMap, activeMap, peakMap, liveMap, expMap: revMaps.expMap, revMaps };
}

function computeTotals(maps, roomRows) {
  const totals = {
    revenue: 0, gift_revenue: 0, exp_revenue: null, revenue_source: (maps.revMaps && maps.revMaps.source) || 'gift',
    chats: 0, chat_users: 0, gift_users: 0, active_users: 0,
    peak_online: 0, online_now: 0, live_rooms: 0, live_seconds: 0,
  };
  let totalPrimaryFen = 0;
  let totalGiftFen = 0;
  let totalExpFen = 0;
  let expRooms = 0;
  for (const row of roomRows) {
    const chat = maps.chatMap.get(row.room_id);
    const gift = maps.giftMap.get(row.room_id);
    const active = maps.activeMap.get(row.room_id);
    const peak = maps.peakMap.get(row.room_id);
    const live = maps.liveMap.get(row.room_id);
    const rv = maps.revMaps
      ? maps.revMaps.resolveRoom(row.room_id)
      : { primaryFen: num(gift && gift.fen), giftFen: num(gift && gift.fen), expFen: null };
    totalPrimaryFen += rv.primaryFen;
    totalGiftFen += rv.giftFen;
    if (rv.expFen != null) {
      totalExpFen += rv.expFen;
      expRooms++;
    }
    totals.chats += num(chat && chat.c);
    totals.chat_users += num(chat && chat.u);
    totals.gift_users += num(gift && gift.u);
    totals.active_users += num(active && active.u);
    totals.peak_online += num(peak && peak.p);
    const base = roomBase(row);
    totals.online_now += base.online_now;
    if (base.live_status === 'ON') totals.live_rooms += 1;
    totals.live_seconds += Math.max(0, Math.round(num(live && live.sec) / 1000));
  }
  totals.revenue = round2(totalPrimaryFen / 100);
  totals.gift_revenue = round2(totalGiftFen / 100);
  if (expRooms > 0) totals.exp_revenue = round2(totalExpFen / 100);
  return totals;
}

function buildOverview(range, opts) {
  const now = Date.now();
  const roomRows = getRooms();
  const maps = collectOverviewMaps(range.from, range.to);

  const rooms = roomRows.map((row) => {
    const base = roomBase(row);
    const chat = maps.chatMap.get(row.room_id);
    const gift = maps.giftMap.get(row.room_id);
    const active = maps.activeMap.get(row.room_id);
    const peak = maps.peakMap.get(row.room_id);
    const live = maps.liveMap.get(row.room_id);
    const rv = maps.revMaps.resolveRoom(row.room_id);
    return {
      ...base,
      revenue: round2(rv.primaryFen / 100),
      gift_revenue: round2(rv.giftFen / 100),
      exp_revenue: rv.expFen != null ? round2(rv.expFen / 100) : null,
      revenue_source: rv.source,
      chats: num(chat && chat.c),
      chat_users: num(chat && chat.u),
      gift_users: num(gift && gift.u),
      active_users: num(active && active.u),
      gift_count: num(gift && gift.c),
      peak_online: num(peak && peak.p),
      live_seconds: Math.max(0, Math.round(num(live && live.sec) / 1000)),
    };
  });

  const totals = computeTotals(maps, roomRows);
  rooms.sort((a, b) => (b.revenue - a.revenue) || (b.chats - a.chats));

  const out = {
    range: { key: range.key, from: range.from, to: range.to, label: range.label },
    collection_started_at: getCollectionStartedAt(),
    retention_days: getRetentionDays(),
    generated_at: now,
    totals,
    rooms,
  };

  if (opts && opts.compare) {
    const pr = prevRange(range);
    const prKey = `prev_totals:${pr.from}:${pr.to}`;
    const prTtl = pr.to <= now ? 600000 : 15000;
    const prevTotals = JSON.parse(cachedJson(prKey, prTtl, () => computeTotals(collectOverviewMaps(pr.from, pr.to), roomRows)));
    const prev = {
      revenue: prevTotals.revenue,
      chats: prevTotals.chats,
      chat_users: prevTotals.chat_users,
      gift_users: prevTotals.gift_users,
      active_users: prevTotals.active_users,
      live_seconds: prevTotals.live_seconds,
    };
    out.prev = prev;
    out.growth = {
      revenue: growthPct(totals.revenue, prev.revenue),
      chats: growthPct(totals.chats, prev.chats),
      chat_users: growthPct(totals.chat_users, prev.chat_users),
      gift_users: growthPct(totals.gift_users, prev.gift_users),
      active_users: growthPct(totals.active_users, prev.active_users),
    };
  }

  return out;
}

function buildTrend(roomId, range) {
  const { from, to } = range;
  const isHour = range.key === 'today' || range.key === 'yesterday';
  let start;
  let span;
  let count;
  if (isHour) {
    start = from;
    span = HOUR_MS;
    count = 24;
  } else {
    start = startOfDay(from);
    span = DAY_MS;
    count = Math.max(1, Math.ceil((to - start) / DAY_MS));
  }
  count = Math.min(count, 400);
  const buckets = [];
  const d = new Date(start);
  for (let i = 0; i < count; i++) {
    buckets.push({ t: d.getTime(), revenue: 0, chats: 0 });
    if (isHour) d.setHours(d.getHours() + 1);
    else d.setDate(d.getDate() + 1);
  }
  const expStart = getExpFullStart();
  const bucketFen = new Array(buckets.length).fill(0);
  const expWindowFrom = expStart != null ? Math.max(from, expStart) : null;
  let usedExpBuckets = false;
  if (expWindowFrom != null && expWindowFrom < to && hasTable('exp_samples')) {
    const expRows = qAll(
      'SELECT ts, exp FROM exp_samples WHERE room_id = ? AND ts >= ? AND ts < ? ORDER BY ts ASC, id ASC',
      roomId, expWindowFrom, to
    );
    if (expRows.length) {
      const anchor = qGet(
        'SELECT exp FROM exp_samples WHERE room_id = ? AND ts < ? ORDER BY ts DESC, id DESC LIMIT 1',
        roomId, expWindowFrom
      );
      let prev = anchor && num(anchor.exp) > 0 ? num(anchor.exp) : null;
      for (const er of expRows) {
        const cur = num(er.exp);
        if (!(cur > 0)) continue;
        if (prev != null && cur > prev) {
          const i = Math.floor((num(er.ts) - start) / span);
          if (i >= 0 && i < buckets.length) bucketFen[i] += (cur - prev) * 10;
        }
        prev = cur;
      }
      usedExpBuckets = true;
    }
  }
  const giftCutoff = usedExpBuckets ? expWindowFrom : to;
  if (from < giftCutoff) {
    const paidTrendGifts = queryPaidGifts('room_id = ? AND ts >= ? AND ts < ?', roomId, from, giftCutoff);
    const attrTrend = attributeGifts(paidTrendGifts);
    for (const a of attrTrend) {
      if (a.outputFen <= 0) continue;
      const i = Math.floor((num(a.row.ts) - start) / span);
      if (i >= 0 && i < buckets.length) bucketFen[i] += a.outputFen;
    }
  }
  for (let i = 0; i < buckets.length; i++) {
    if (bucketFen[i] > 0) buckets[i].revenue = round2(bucketFen[i] / 100);
  }
  const chatTrend = qAll(
    `SELECT CAST((ts - ?) / ? AS INTEGER) AS b, COUNT(*) AS c
     FROM chats WHERE room_id = ? AND ts >= ? AND ts < ? GROUP BY b`,
    start, span, roomId, from, to);
  for (const row of chatTrend) {
    const i = Number(row.b);
    if (i >= 0 && i < buckets.length) buckets[i].chats = num(row.c);
  }
  return buckets;
}

function activityLabelFor(attr, cat) {
  if (!attr) return '';
  if (attr.activityName) return String(attr.activityName);
  if (attr.activityId && cat && cat.activityById) {
    const def = cat.activityById.get(attr.activityId);
    if (def && def.name) return String(def.name);
  }
  return '';
}

function queryPaidGifts(whereSql, ...params) {
  const payIdSel = hasGiftsPayIdCol() ? ', pay_id' : '';
  return qAll(
    `SELECT id, ts, room_id, uid, nick, avatar, item_id, item_name, count, amount_fen${payIdSel}
     FROM gifts WHERE ${whereSql} AND amount_fen > 0`,
    ...params
  );
}

function computeRoomStats(roomId, from, to, prePaidRows = null) {
  const chat = qGet(
    `SELECT COUNT(*) AS c,
            COUNT(DISTINCT CASE WHEN uid IS NOT NULL AND uid <> '' THEN uid END) AS u
     FROM chats WHERE room_id = ? AND ts >= ? AND ts < ?`, roomId, from, to);
  const gift = qGet(
    `SELECT COUNT(*) AS c,
            COUNT(DISTINCT CASE WHEN uid IS NOT NULL AND uid <> '' THEN uid END) AS u,
            COALESCE(SUM(amount_fen), 0) AS fen
     FROM gifts WHERE room_id = ? AND ts >= ? AND ts < ?`, roomId, from, to);
  const paidRoomGifts = Array.isArray(prePaidRows)
    ? prePaidRows
    : queryPaidGifts('room_id = ? AND ts >= ? AND ts < ?', roomId, from, to);
  const revMaps = buildRevenueMaps(from, to, paidRoomGifts);
  const rv = revMaps.resolveRoom(roomId);
  const active = qGet(
    `SELECT COUNT(DISTINCT uid) AS u FROM (
       SELECT uid FROM chats WHERE room_id = ? AND ts >= ? AND ts < ? AND uid IS NOT NULL AND uid <> ''
       UNION
       SELECT uid FROM gifts WHERE room_id = ? AND ts >= ? AND ts < ? AND uid IS NOT NULL AND uid <> ''
     )`, roomId, from, to, roomId, from, to);
  const peak = qGet(
    `SELECT COALESCE(MAX(online), 0) AS p FROM online_samples WHERE room_id = ? AND ts >= ? AND ts < ?`,
    roomId, from, to);
  const liveTo = Math.min(to, Date.now());
  const live = qGet(
    `SELECT COALESCE(SUM(MAX(0, MIN(COALESCE(end_ts, ?), ?) - MAX(start_ts, ?))), 0) AS sec
     FROM live_sessions
     WHERE room_id = ? AND start_ts < ? AND (end_ts IS NULL OR end_ts > ?)`,
    liveTo, liveTo, from, roomId, liveTo, from);

  return {
    revenue: round2(rv.primaryFen / 100),
    gift_revenue: round2(rv.giftFen / 100),
    exp_revenue: rv.expFen != null ? round2(rv.expFen / 100) : null,
    revenue_source: rv.source,
    chats: num(chat && chat.c),
    chat_users: num(chat && chat.u),
    gift_users: num(gift && gift.u),
    active_users: num(active && active.u),
    peak_online: num(peak && peak.p),
    live_seconds: Math.max(0, Math.round(num(live && live.sec) / 1000)),
    gift_count: num(gift && gift.c),
  };
}

function getUserProfileMap(uids) {
  const map = new Map();
  const clean = [...new Set(uids.filter((u) => u && String(u).trim() !== '').map(String))];
  if (!clean.length || !hasUsersTable()) return map;
  const placeholders = clean.map(() => '?').join(',');
  for (const r of qAll(`SELECT uid, nick, avatar FROM users WHERE uid IN (${placeholders})`, ...clean)) {
    map.set(String(r.uid), {
      nick: String(r.nick ?? ''),
      avatar: normalizeAvatar(r.avatar),
    });
  }
  return map;
}

function buildRoomDetail(roomId, range, opts) {
  const row = qGet('SELECT * FROM rooms WHERE room_id = ?', roomId);
  if (!row) return null;
  const { from, to } = range;
  const now = Date.now();
  const base = roomBase(row);
  const paidRoomGifts = queryPaidGifts('room_id = ? AND ts >= ? AND ts < ?', roomId, from, to);
  const attributed = attributeGifts(paidRoomGifts);
  const cat = loadLotteryCatalog();
  const kindById = new Map();
  const outByUid = new Map();
  for (const a of attributed) {
    kindById.set(num(a.row.id), { kind: a.kind, activity_name: activityLabelFor(a, cat) });
    const uid = String(a.row.uid ?? '').trim();
    if (!uid) continue;
    let st = outByUid.get(uid);
    if (!st) {
      st = { outputFen: 0, spendFen: 0 };
      outByUid.set(uid, st);
    }
    st.outputFen += a.outputFen;
    st.spendFen += a.spendFen;
  }
  const stats = { ...computeRoomStats(roomId, from, to, paidRoomGifts), online_now: base.online_now };
  const useUsers = hasUsersTable();

  const rawGifterCounts = qAll(
    `SELECT uid, MAX(NULLIF(nick, '')) AS nick, COALESCE(MAX(NULLIF(avatar, '')), '') AS avatar, COUNT(*) AS cnt
     FROM gifts WHERE room_id = ? AND ts >= ? AND ts < ? AND uid IS NOT NULL AND uid <> ''
     GROUP BY uid`,
    roomId, from, to
  );
  const sortedGifters = rawGifterCounts
    .map((r) => {
      const uid = String(r.uid ?? '');
      const st = outByUid.get(uid) || { outputFen: 0, spendFen: 0 };
      return {
        uid,
        nick: String(r.nick ?? '') || '匿名',
        avatar: normalizeAvatar(r.avatar),
        outputFen: st.outputFen,
        spendFen: st.spendFen,
        count: num(r.cnt),
      };
    })
    .sort((a, b) => (b.outputFen - a.outputFen) || (b.count - a.count) || (b.spendFen - a.spendFen))
    .slice(0, 15);
  const topProfMap = getUserProfileMap(sortedGifters.map((x) => x.uid));
  const top_gifters = sortedGifters.map((r) => {
    const p = topProfMap.get(r.uid);
    return {
      uid: r.uid,
      nick: (p && p.nick) || r.nick || '匿名',
      avatar: (p && p.avatar) || r.avatar,
      amount: round2(r.outputFen / 100),
      spend: round2(r.spendFen / 100),
      count: r.count,
    };
  });

  const rawTopChatters = qAll(
    useUsers
      ? `SELECT c.uid,
                COALESCE(NULLIF(u.nick, ''), MAX(NULLIF(c.nick, '')), '匿名') AS nick,
                COALESCE(NULLIF(u.avatar, ''), MAX(NULLIF(c.avatar, '')), '') AS avatar,
                COUNT(*) AS cnt
         FROM chats c
         LEFT JOIN users u ON u.uid = c.uid
         WHERE c.room_id = ? AND c.ts >= ? AND c.ts < ? AND c.uid IS NOT NULL AND c.uid <> ''
         GROUP BY c.uid ORDER BY cnt DESC LIMIT 15`
      : `SELECT c.uid, MAX(c.nick) AS nick, COALESCE(MAX(NULLIF(c.avatar, '')), '') AS avatar,
                COUNT(*) AS cnt
         FROM chats c WHERE c.room_id = ? AND c.ts >= ? AND c.ts < ? AND c.uid IS NOT NULL AND c.uid <> ''
         GROUP BY c.uid ORDER BY cnt DESC LIMIT 15`,
    roomId, from, to
  );
  const top_chatters = rawTopChatters.map((r) => ({
    uid: String(r.uid ?? ''),
    nick: String(r.nick ?? '') || '匿名',
    avatar: normalizeAvatar(r.avatar),
    count: num(r.cnt),
  }));

  const rawRecentGifts = qAll(
    useUsers
      ? `SELECT g.id, g.ts, g.uid,
                COALESCE(NULLIF(u.nick, ''), NULLIF(g.nick, ''), '匿名') AS nick,
                COALESCE(NULLIF(u.avatar, ''), g.avatar, '') AS avatar,
                g.item_name, g.count, g.amount_fen
         FROM gifts g
         LEFT JOIN users u ON u.uid = g.uid
         WHERE g.room_id = ? AND g.ts >= ? AND g.ts < ?
         ORDER BY g.ts DESC, g.id DESC LIMIT 30`
      : `SELECT id, ts, uid, nick, avatar, item_name, count, amount_fen
         FROM gifts WHERE room_id = ? AND ts >= ? AND ts < ?
         ORDER BY ts DESC, id DESC LIMIT 30`,
    roomId, from, to
  );
  const recent_gifts = rawRecentGifts.map((r) => {
    const gid = num(r.id);
    const meta = num(r.amount_fen) > 0 ? kindById.get(gid) : null;
    return {
      id: gid,
      ts: num(r.ts),
      uid: String(r.uid ?? ''),
      nick: String(r.nick ?? '') || '匿名',
      avatar: normalizeAvatar(r.avatar),
      item_name: String(r.item_name ?? ''),
      count: num(r.count),
      amount: round2(num(r.amount_fen) / 100),
      kind: num(r.amount_fen) > 0 ? ((meta && meta.kind) || 'direct') : 'free',
      activity_name: (meta && meta.activity_name) || '',
    };
  });

  const rawRecentChats = qAll(
    useUsers
      ? `SELECT c.id, c.ts, c.uid,
                COALESCE(NULLIF(u.nick, ''), NULLIF(c.nick, ''), '匿名') AS nick,
                COALESCE(NULLIF(u.avatar, ''), c.avatar, '') AS avatar,
                c.content
         FROM chats c
         LEFT JOIN users u ON u.uid = c.uid
         WHERE c.room_id = ? AND c.ts >= ? AND c.ts < ?
         ORDER BY c.ts DESC, c.id DESC LIMIT 50`
      : `SELECT id, ts, uid, nick, avatar, content
         FROM chats WHERE room_id = ? AND ts >= ? AND ts < ?
         ORDER BY ts DESC, id DESC LIMIT 50`,
    roomId, from, to
  );
  const recent_chats = rawRecentChats.map((r) => ({
    id: num(r.id),
    ts: num(r.ts),
    uid: String(r.uid ?? ''),
    nick: String(r.nick ?? '') || '匿名',
    avatar: normalizeAvatar(r.avatar),
    content: String(r.content ?? ''),
  }));

  const out = {
    room: base,
    range: { key: range.key, from: range.from, to: range.to, label: range.label },
    collection_started_at: getCollectionStartedAt(),
    retention_days: getRetentionDays(),
    generated_at: now,
    stats,
    trend: buildTrend(roomId, range),
    top_gifters,
    top_chatters,
    recent_gifts,
    recent_chats,
  };

  if (opts && opts.compare) {
    const pr = prevRange(range);
    const prevStats = computeRoomStats(roomId, pr.from, pr.to);
    const prev = {
      revenue: prevStats.revenue,
      chats: prevStats.chats,
      chat_users: prevStats.chat_users,
      gift_users: prevStats.gift_users,
      active_users: prevStats.active_users,
    };
    out.prev = prev;
    out.growth = {
      revenue: growthPct(stats.revenue, prev.revenue),
      chats: growthPct(stats.chats, prev.chats),
      gift_users: growthPct(stats.gift_users, prev.gift_users),
      active_users: growthPct(stats.active_users, prev.active_users),
    };
  }

  return out;
}

// ---------- 用户搜索与明细 ----------
function escapeLike(s) {
  return String(s).replace(/[\\%_]/g, (c) => '\\' + c);
}

function roomNickMap() {
  const map = new Map();
  for (const r of getRooms()) map.set(String(r.room_id), String(r.nick ?? ''));
  return map;
}

function getLatestUserProfile(uid, from, to, roomId) {
  if (hasUsersTable()) {
    const u = qGet('SELECT nick, avatar FROM users WHERE uid = ?', uid);
    if (u && (u.nick || u.avatar)) {
      return { nick: String(u.nick || '匿名'), avatar: normalizeAvatar(u.avatar) };
    }
  }
  const roomSql = roomId ? ' AND room_id = ?' : '';
  const params = roomId ? [uid, from, to, roomId] : [uid, from, to];
  const c = qGet(`SELECT ts, nick, avatar FROM chats WHERE uid = ? AND ts >= ? AND ts < ?${roomSql} ORDER BY id DESC LIMIT 1`, ...params);
  const g = qGet(`SELECT ts, nick, avatar FROM gifts WHERE uid = ? AND ts >= ? AND ts < ?${roomSql} ORDER BY id DESC LIMIT 1`, ...params);
  const pick = (c && g) ? (num(c.ts) >= num(g.ts) ? c : g) : (c || g);
  return {
    nick: String((pick && pick.nick) || '匿名'),
    avatar: normalizeAvatar(pick && pick.avatar),
  };
}

function searchUsers(range, rawQ, roomId = null) {
  const rangeOut = { key: range.key, from: range.from, to: range.to, label: range.label };
  const q = Array.from(String(rawQ == null ? '' : rawQ).trim()).slice(0, 30).join('');
  if (!q) return { range: rangeOut, room_id: roomId || null, users: [], has_history_matches: false };
  const { from, to } = range;
  const pattern = `%${escapeLike(q)}%`;
  const nickMap = roomNickMap();

  if (hasUsersTable()) {
    // 先查轻量 users 维度表（毫秒级），再只对命中的少量 uid 走 (uid, ts) 索引聚合
    const candidates = qAll(
      `SELECT uid, nick, avatar, last_seen
       FROM users
       WHERE uid = ? OR nick LIKE ? ESCAPE '\\'
       ORDER BY (CASE WHEN uid = ? THEN 0 ELSE 1 END), last_seen DESC
       LIMIT 160`,
      q, pattern, q
    );
    if (!candidates.length) {
      return { range: rangeOut, room_id: roomId || null, users: [], has_history_matches: false };
    }
    const uids = candidates.map((c) => String(c.uid));
    const candMap = new Map(candidates.map((c) => [String(c.uid), c]));
    const ph = uids.map(() => '?').join(',');
    const roomSql = roomId ? ' AND room_id = ?' : '';
    const extraRoom = roomId ? [roomId] : [];

    const chatRows = qAll(
      `SELECT uid, COUNT(*) AS cnt FROM chats
       WHERE uid IN (${ph}) AND ts >= ? AND ts < ?${roomSql}
       GROUP BY uid`,
      ...uids, from, to, ...extraRoom
    );
    const giftRows = qAll(
      `SELECT uid, COUNT(*) AS cnt FROM gifts
       WHERE uid IN (${ph}) AND ts >= ? AND ts < ?${roomSql}
       GROUP BY uid`,
      ...uids, from, to, ...extraRoom
    );
    const paidSearchGifts = queryPaidGifts(
      `uid IN (${ph}) AND ts >= ? AND ts < ?${roomSql}`,
      ...uids, from, to, ...extraRoom
    );
    const attrSearch = attributeGifts(paidSearchGifts);
    const outFenByUid = new Map();
    for (const a of attrSearch) {
      const u = String(a.row.uid ?? '');
      if (u) outFenByUid.set(u, (outFenByUid.get(u) || 0) + a.outputFen);
    }

    const chatMap = new Map(chatRows.map((r) => [String(r.uid), num(r.cnt)]));
    const giftMap = new Map(giftRows.map((r) => {
      const u = String(r.uid);
      return [u, { cnt: num(r.cnt), fen: outFenByUid.get(u) || 0 }];
    }));

    const matchedInRange = uids
      .map((uid) => {
        const cc = chatMap.get(uid) || 0;
        const g = giftMap.get(uid) || { cnt: 0, fen: 0 };
        return { uid, chat_count: cc, gift_count: g.cnt, fen: g.fen };
      })
      .filter((x) => x.chat_count > 0 || x.gift_count > 0)
      .sort((a, b) => (b.fen - a.fen) || (b.chat_count - a.chat_count) || (b.gift_count - a.gift_count))
      .slice(0, 30);

    // 若当前时间范围无结果，但历史表有命中，标记 has_history_matches 方便前端一键扩大时间范围
    if (!matchedInRange.length) {
      return {
        range: rangeOut,
        room_id: roomId || null,
        users: [],
        has_history_matches: range.key !== 'all' && candidates.length > 0,
        history_match_count: candidates.length,
      };
    }

    const topUids = matchedInRange.map((x) => x.uid);
    const topPh = topUids.map(() => '?').join(',');
    const userRoomsMap = new Map();
    for (const r of qAll(
      `SELECT DISTINCT uid, room_id FROM (
         SELECT uid, room_id FROM chats WHERE uid IN (${topPh}) AND ts >= ? AND ts < ?${roomSql}
         UNION
         SELECT uid, room_id FROM gifts WHERE uid IN (${topPh}) AND ts >= ? AND ts < ?${roomSql}
       ) ORDER BY room_id`,
      ...topUids, from, to, ...extraRoom,
      ...topUids, from, to, ...extraRoom
    )) {
      const uid = String(r.uid);
      if (!userRoomsMap.has(uid)) userRoomsMap.set(uid, []);
      userRoomsMap.get(uid).push({
        room_id: String(r.room_id),
        nick: nickMap.get(String(r.room_id)) || '',
      });
    }

    const users = matchedInRange.map((x) => {
      const c = candMap.get(x.uid);
      return {
        uid: x.uid,
        nick: (c && c.nick) || '匿名',
        avatar: normalizeAvatar(c && c.avatar),
        amount: round2(x.fen / 100),
        gift_count: x.gift_count,
        chat_count: x.chat_count,
        last_seen: num(c && c.last_seen),
        rooms: userRoomsMap.get(x.uid) || [],
      };
    });

    return { range: rangeOut, room_id: roomId || null, users, has_history_matches: false };
  }

  // 旧库兼容兜底（无 users 表时）
  const roomSql = roomId ? ' AND room_id = ?' : '';
  const extraRoom = roomId ? [roomId] : [];
  const rows = qAll(
    `WITH matched AS (
       SELECT uid FROM chats WHERE ts >= ? AND ts < ?${roomSql} AND uid IS NOT NULL AND uid <> '' AND (nick LIKE ? ESCAPE '\\' OR uid = ?)
       UNION
       SELECT uid FROM gifts WHERE ts >= ? AND ts < ?${roomSql} AND uid IS NOT NULL AND uid <> '' AND (nick LIKE ? ESCAPE '\\' OR uid = ?)
     )
     SELECT m.uid,
            (SELECT COUNT(*) FROM chats c WHERE c.uid = m.uid AND c.ts >= ? AND c.ts < ?${roomSql}) AS chat_count,
            (SELECT COUNT(*) FROM gifts g WHERE g.uid = m.uid AND g.ts >= ? AND g.ts < ?${roomSql}) AS gift_count,
            (SELECT COALESCE(SUM(amount_fen), 0) FROM gifts g WHERE g.uid = m.uid AND g.ts >= ? AND g.ts < ?${roomSql}) AS fen
     FROM matched m
     ORDER BY fen DESC, chat_count DESC
     LIMIT 30`,
    from, to, ...extraRoom, pattern, q,
    from, to, ...extraRoom, pattern, q,
    from, to, ...extraRoom,
    from, to, ...extraRoom,
    from, to, ...extraRoom
  );
  const fallbackUids = rows.map((r) => String(r.uid ?? '')).filter(Boolean);
  const fallbackOutMap = new Map();
  if (fallbackUids.length) {
    const fph = fallbackUids.map(() => '?').join(',');
    const fPaid = queryPaidGifts(`uid IN (${fph}) AND ts >= ? AND ts < ?${roomSql}`, ...fallbackUids, from, to, ...extraRoom);
    for (const a of attributeGifts(fPaid)) {
      const u = String(a.row.uid ?? '');
      if (u) fallbackOutMap.set(u, (fallbackOutMap.get(u) || 0) + a.outputFen);
    }
  }
  const users = rows.map((r) => {
    const uid = String(r.uid ?? '');
    const prof = getLatestUserProfile(uid, from, to, roomId);
    const outFen = fallbackOutMap.get(uid) || 0;
    return {
      uid,
      nick: prof.nick,
      avatar: prof.avatar,
      amount: round2(outFen / 100),
      gift_count: num(r.gift_count),
      chat_count: num(r.chat_count),
      rooms: [],
    };
  }).sort((a, b) => (b.amount - a.amount) || (b.chat_count - a.chat_count));
  return { range: rangeOut, room_id: roomId || null, users, has_history_matches: false };
}

function buildUserDetail(uid, range, opts = {}) {
  const id = String(uid ?? '').trim();
  if (!id) return null;
  const { from, to } = range;
  const roomId = opts.roomId || null;
  const chatLimit = clampInt(opts.chatLimit, 50, 1, 200);
  const giftLimit = clampInt(opts.giftLimit, 30, 1, 100);
  const chatBeforeId = parsePositiveInt(opts.chatBeforeId);
  const giftBeforeId = parsePositiveInt(opts.giftBeforeId);
  const chatQ = Array.from(String(opts.chatQ == null ? '' : opts.chatQ).trim()).slice(0, 40).join('');

  const roomSql = roomId ? ' AND room_id = ?' : '';
  const baseParams = roomId ? [id, from, to, roomId] : [id, from, to];
  const chatAgg = qGet(
    `SELECT COUNT(*) AS c FROM chats WHERE uid = ? AND ts >= ? AND ts < ?${roomSql}`, ...baseParams);
  const giftAgg = qGet(
    `SELECT COUNT(*) AS c FROM gifts
     WHERE uid = ? AND ts >= ? AND ts < ?${roomSql}`, ...baseParams);
  const chatCount = num(chatAgg && chatAgg.c);
  const giftCount = num(giftAgg && giftAgg.c);

  const prof = getLatestUserProfile(id, from, to, roomId);
  // 即使当前范围/房间没记录，只要 users 表存在该用户，也返回空统计方便前端在弹窗内直接切换范围/房间
  const userKnown = hasUsersTable() && !!qGet('SELECT 1 AS ok FROM users WHERE uid = ?', id);
  if (chatCount === 0 && giftCount === 0 && !userKnown) return null;

  // 跨 10 房对该用户付费礼物执行盲盒归因，统一排除「门票 + 开奖」双算
  const userPaidGifts = queryPaidGifts('uid = ? AND ts >= ? AND ts < ?', id, from, to);
  const userAttributed = attributeGifts(userPaidGifts);
  const cat = loadLotteryCatalog();
  const kindById = new Map();
  const roomOutputFenMap = new Map();
  const roomSpendFenMap = new Map();
  let scopedOutputFen = 0;
  let scopedSpendFen = 0;
  let uniOutputFen = 0;
  for (const a of userAttributed) {
    const rid = String(a.row.room_id ?? '');
    kindById.set(num(a.row.id), { kind: a.kind, activity_name: activityLabelFor(a, cat) });
    uniOutputFen += a.outputFen;
    roomOutputFenMap.set(rid, (roomOutputFenMap.get(rid) || 0) + a.outputFen);
    roomSpendFenMap.set(rid, (roomSpendFenMap.get(rid) || 0) + a.spendFen);
    if (!roomId || rid === String(roomId)) {
      scopedOutputFen += a.outputFen;
      scopedSpendFen += a.spendFen;
    }
  }

  const nickMap = roomNickMap();

  // 礼物分页查询
  const giftParams = [...baseParams];
  let giftCursorSql = '';
  if (giftBeforeId) {
    giftCursorSql = ' AND id < ?';
    giftParams.push(giftBeforeId);
  }
  giftParams.push(giftLimit + 1);
  const rawGifts = qAll(
    `SELECT id, ts, room_id, item_name, count, amount_fen FROM gifts
     WHERE uid = ? AND ts >= ? AND ts < ?${roomSql}${giftCursorSql}
     ORDER BY id DESC LIMIT ?`, ...giftParams
  );
  const hasMoreGifts = rawGifts.length > giftLimit;
  const slicedGifts = hasMoreGifts ? rawGifts.slice(0, giftLimit) : rawGifts;
  const gifts = slicedGifts.map((r) => {
    const gid = num(r.id);
    const isPaid = num(r.amount_fen) > 0;
    const meta = isPaid ? kindById.get(gid) : null;
    return {
      id: gid,
      ts: num(r.ts),
      room_id: String(r.room_id ?? ''),
      room_nick: nickMap.get(String(r.room_id ?? '')) || '',
      item_name: String(r.item_name ?? ''),
      count: num(r.count),
      amount: round2(num(r.amount_fen) / 100),
      kind: isPaid ? ((meta && meta.kind) || 'direct') : 'free',
      activity_name: (meta && meta.activity_name) || '',
    };
  });

  // 弹幕分页 + 可选关键词筛选
  const chatParams = [...baseParams];
  let chatExtraSql = '';
  if (chatBeforeId) {
    chatExtraSql += ' AND id < ?';
    chatParams.push(chatBeforeId);
  }
  if (chatQ) {
    chatExtraSql += " AND content LIKE ? ESCAPE '\\'";
    chatParams.push(`%${escapeLike(chatQ)}%`);
  }
  chatParams.push(chatLimit + 1);
  const rawChats = qAll(
    `SELECT id, ts, room_id, content FROM chats
     WHERE uid = ? AND ts >= ? AND ts < ?${roomSql}${chatExtraSql}
     ORDER BY id DESC LIMIT ?`, ...chatParams
  );
  const hasMoreChats = rawChats.length > chatLimit;
  const slicedChats = hasMoreChats ? rawChats.slice(0, chatLimit) : rawChats;
  const chats = slicedChats.map((r) => ({
    id: num(r.id),
    ts: num(r.ts),
    room_id: String(r.room_id ?? ''),
    room_nick: nickMap.get(String(r.room_id ?? '')) || '',
    content: String(r.content ?? ''),
  }));

  // 活跃过的房间列表 + 全牛牛宇宙跨房分布与成分画像（始终跨 10 房统计当前时间范围）
  const roomRowsAll = getRooms().map(roomBase);
  const roomInfoMap = new Map(roomRowsAll.map((r) => [String(r.room_id), r]));

  const breakChatRows = qAll(
    `SELECT room_id, COUNT(*) AS cnt FROM chats WHERE uid = ? AND ts >= ? AND ts < ? GROUP BY room_id`,
    id, from, to
  );
  const breakGiftRows = qAll(
    `SELECT room_id, COUNT(*) AS cnt FROM gifts WHERE uid = ? AND ts >= ? AND ts < ? GROUP BY room_id`,
    id, from, to
  );
  const breakMap = new Map();
  let uniChats = 0;
  let uniGifts = 0;
  const uniFen = uniOutputFen;
  for (const r of breakChatRows) {
    const rid = String(r.room_id);
    const c = num(r.cnt);
    uniChats += c;
    breakMap.set(rid, { room_id: rid, chats: c, gifts: 0, fen: roomOutputFenMap.get(rid) || 0, spendFen: roomSpendFenMap.get(rid) || 0 });
  }
  for (const r of breakGiftRows) {
    const rid = String(r.room_id);
    const gc = num(r.cnt);
    uniGifts += gc;
    const prev = breakMap.get(rid) || { room_id: rid, chats: 0, gifts: 0, fen: 0, spendFen: 0 };
    prev.gifts = gc;
    prev.fen = roomOutputFenMap.get(rid) || 0;
    prev.spendFen = roomSpendFenMap.get(rid) || 0;
    breakMap.set(rid, prev);
  }

  const roomBreakdown = [...breakMap.values()]
    .map((x) => {
      const info = roomInfoMap.get(x.room_id);
      const chatPct = uniChats > 0 ? round1((x.chats / uniChats) * 100) : 0;
      const amountPct = uniFen > 0 ? round1((x.fen / uniFen) * 100) : 0;
      const sharePct = uniChats > 0 ? chatPct : amountPct;
      return {
        room_id: x.room_id,
        nick: (info && info.nick) || nickMap.get(x.room_id) || x.room_id,
        group: (info && info.group) || 'niuniu',
        group_label: (info && info.group_label) || '牛牛传媒',
        chats: x.chats,
        gifts: x.gifts,
        amount: round2(x.fen / 100),
        spend: round2(x.spendFen / 100),
        chat_pct: chatPct,
        amount_pct: amountPct,
        share_pct: sharePct,
      };
    })
    .sort((a, b) => (b.chats - a.chats) || (b.amount - a.amount));

  const activeRooms = roomBreakdown.map((r) => ({ room_id: r.room_id, nick: r.nick }));

  // 确定性趣味成分标签（最多 3 枚，按稀缺度/趣味优先级排序）
  const tags = [];
  const activeRoomIds = new Set(roomBreakdown.map((r) => r.room_id));
  const hasBossBehind = roomBreakdown.some((r) => r.group === 'boss_behind');
  const hasNiuniu = roomBreakdown.some((r) => r.group === 'niuniu');
  const topChatRoom = roomBreakdown.reduce((best, r) => (!best || r.chats > best.chats ? r : best), null);
  const topRoomChatPct = topChatRoom && uniChats > 0 ? (topChatRoom.chats / uniChats) * 100 : 0;

  if (uniFen >= 10000 && uniChats <= 3) {
    tags.push({ id: 'silent_whale', label: '沉默神豪', desc: `送礼 ¥${round2(uniFen / 100)} 且弹幕 ≤ 3 条`, tone: 'hot' });
  }
  if (activeRoomIds.has('10188') && activeRoomIds.has('116864')) {
    tags.push({ id: 'dual_boss', label: '蛋苏双修', desc: '同时活跃于 DANK1NG 与 Karsamzing苏弟 直播间', tone: 'boss' });
  }
  if (roomBreakdown.length >= 4) {
    tags.push({ id: 'patrol', label: '牛牛巡逻员', desc: `活跃于 ${roomBreakdown.length} 个牛牛宇宙直播间`, tone: 'ok' });
  }
  if (roomBreakdown.length >= 2 && hasBossBehind && hasNiuniu) {
    tags.push({ id: 'cross_faction', label: '两头拱火', desc: '同时在黑心大老板与牛牛传媒直播间串门', tone: 'warn' });
  }
  if (topRoomChatPct >= 90 && uniChats >= 5) {
    tags.push({ id: 'loyalist', label: '死忠纯血', desc: `${topChatRoom.nick} 弹幕占比 ${round1(topRoomChatPct)}%`, tone: 'ink' });
  }
  if (uniChats >= 30 && uniFen === 0) {
    tags.push({ id: 'chatter_dps', label: '弹幕输出手', desc: `输出 ${uniChats} 条弹幕的纯爱战神`, tone: 'muted' });
  }
  const finalTags = tags.slice(0, 3);

  return {
    uid: id,
    nick: prof.nick,
    avatar: prof.avatar,
    room_id: roomId,
    range: { key: range.key, from: range.from, to: range.to, label: range.label },
    chat_q: chatQ,
    stats: {
      amount: round2(scopedOutputFen / 100),
      spend: round2(scopedSpendFen / 100),
      gift_count: giftCount,
      chat_count: chatCount,
    },
    universe_stats: {
      total_chats: uniChats,
      total_gifts: uniGifts,
      total_amount: round2(uniFen / 100),
      active_rooms: roomBreakdown.length,
    },
    rooms: activeRooms,
    room_breakdown: roomBreakdown,
    tags: finalTags,
    gifts,
    has_more_gifts: hasMoreGifts,
    next_gift_before: slicedGifts.length ? num(slicedGifts[slicedGifts.length - 1].id) : null,
    chats,
    has_more_chats: hasMoreChats,
    next_chat_before: slicedChats.length ? num(slicedChats[slicedChats.length - 1].id) : null,
  };
}

// ---------- 弹幕正文检索（FTS5 trigram + 短词安全扫描兜底） ----------
function searchChats(range, rawQ, opts = {}) {
  const q = Array.from(String(rawQ == null ? '' : rawQ).trim()).slice(0, 40).join('');
  const roomId = opts.roomId || null;
  const limit = clampInt(opts.limit, 50, 1, 100);
  const beforeId = parsePositiveInt(opts.beforeId);
  const rangeOut = { key: range.key, from: range.from, to: range.to, label: range.label };
  if (!q) {
    return { range: rangeOut, room_id: roomId, q: '', engine: 'none', items: [], has_more: false, next_before_id: null };
  }

  const { from, to } = range;
  const useUsers = hasUsersTable();
  const nickMap = roomNickMap();
  const charLen = Array.from(q).length;
  const useFts = hasFtsTable() && charLen >= 3;

  const userJoin = useUsers ? 'LEFT JOIN users u ON u.uid = c.uid' : '';
  const nickExpr = useUsers ? "COALESCE(NULLIF(u.nick, ''), NULLIF(c.nick, ''), '匿名')" : "COALESCE(NULLIF(c.nick, ''), '匿名')";
  const avatarExpr = useUsers ? "COALESCE(NULLIF(u.avatar, ''), c.avatar, '')" : "COALESCE(c.avatar, '')";

  let rawRows = [];
  let engine = 'scan';

  if (useFts) {
    engine = 'fts5';
    const ftsPhrase = '"' + q.replace(/"/g, '""') + '"';
    const params = [ftsPhrase, from, to];
    let whereExtra = '';
    if (roomId) {
      whereExtra += ' AND c.room_id = ?';
      params.push(roomId);
    }
    if (beforeId) {
      whereExtra += ' AND c.id < ?';
      params.push(beforeId);
    }
    params.push(limit + 1);
    rawRows = qAll(
      `SELECT c.id, c.ts, c.room_id, c.uid, ${nickExpr} AS nick, ${avatarExpr} AS avatar, c.content
       FROM chats_fts f
       JOIN chats c ON c.id = f.rowid
       ${userJoin}
       WHERE f.content MATCH ? AND c.ts >= ? AND c.ts < ?${whereExtra}
       ORDER BY c.id DESC
       LIMIT ?`,
      ...params
    );
  } else {
    // 1~2 字短词无法走 trigram 倒排：限制在最近 150,000 行窗口内扫描，防止拖慢单线程
    engine = 'scan';
    const pattern = `%${escapeLike(q)}%`;
    const params = [];
    let roomCond = '';
    if (roomId) {
      roomCond = 'room_id = ? AND ';
      params.push(roomId);
    }
    params.push(from, to);
    let cursorCond = '';
    if (beforeId) {
      cursorCond = ' AND id < ?';
      params.push(beforeId);
    }
    params.push(pattern, limit + 1);
    rawRows = qAll(
      `WITH window_chats AS (
         SELECT id, ts, room_id, uid, nick, avatar, content
         FROM chats
         WHERE ${roomCond}ts >= ? AND ts < ?${cursorCond}
         ORDER BY ts DESC, id DESC
         LIMIT 150000
       )
       SELECT c.id, c.ts, c.room_id, c.uid, ${nickExpr} AS nick, ${avatarExpr} AS avatar, c.content
       FROM window_chats c
       ${userJoin}
       WHERE c.content LIKE ? ESCAPE '\\'
       ORDER BY c.id DESC
       LIMIT ?`,
      ...params
    );
  }

  const hasMore = rawRows.length > limit;
  const sliced = hasMore ? rawRows.slice(0, limit) : rawRows;
  const items = sliced.map((r) => ({
    id: num(r.id),
    ts: num(r.ts),
    room_id: String(r.room_id ?? ''),
    room_nick: nickMap.get(String(r.room_id ?? '')) || '',
    uid: String(r.uid ?? ''),
    nick: String(r.nick ?? '') || '匿名',
    avatar: normalizeAvatar(r.avatar),
    content: String(r.content ?? ''),
  }));

  return {
    range: rangeOut,
    room_id: roomId,
    q,
    engine,
    items,
    has_more: hasMore,
    next_before_id: sliced.length ? num(sliced[sliced.length - 1].id) : null,
  };
}

// ---------- 全宇宙 / 按阵营大哥总榜 ----------
function buildGroupGifters(range, groupFilter, limitRaw) {
  const limit = clampInt(limitRaw, 30, 1, 100);
  const group = String(groupFilter || 'all').trim() || 'all';
  const allRooms = getRooms().map(roomBase);
  const targetRooms = allRooms.filter((r) => matchGroupFilter(r.group, group));
  const rangeOut = { key: range.key, from: range.from, to: range.to, label: range.label };
  if (!targetRooms.length) {
    return { range: rangeOut, group, total_revenue: 0, gifters: [] };
  }

  const roomIds = targetRooms.map((r) => String(r.room_id));
  const nickMap = new Map(allRooms.map((r) => [String(r.room_id), String(r.nick || r.room_id)]));
  const ph = roomIds.map(() => '?').join(',');
  const { from, to } = range;
  const useUsers = hasUsersTable();

  const paidRows = queryPaidGifts(`room_id IN (${ph}) AND ts >= ? AND ts < ?`, ...roomIds, from, to);
  const attributed = attributeGifts(paidRows);
  let totalOutputFen = 0;
  const byUid = new Map();
  for (const a of attributed) {
    totalOutputFen += a.outputFen;
    const uid = String(a.row.uid ?? '').trim();
    if (!uid) continue;
    let st = byUid.get(uid);
    if (!st) {
      st = {
        uid,
        nick: '',
        avatar: '',
        outputFen: 0,
        spendFen: 0,
        paidCnt: 0,
        byRoom: new Map(),
      };
      byUid.set(uid, st);
    }
    if (!st.nick && a.row.nick) st.nick = String(a.row.nick);
    if (!st.avatar && a.row.avatar) st.avatar = normalizeAvatar(a.row.avatar);
    st.outputFen += a.outputFen;
    st.spendFen += a.spendFen;
    st.paidCnt += 1;
    const rid = String(a.row.room_id ?? '');
    if (rid && a.outputFen > 0) {
      st.byRoom.set(rid, (st.byRoom.get(rid) || 0) + a.outputFen);
    }
  }

  const ranked = [...byUid.values()]
    .filter((x) => x.outputFen > 0)
    .sort((a, b) => (b.outputFen - a.outputFen) || (b.paidCnt - a.paidCnt))
    .slice(0, limit);

  // 若付费产出人数不足 limit，补齐当期送礼次数最多的免费水友
  if (ranked.length < limit) {
    const have = new Set(ranked.map((x) => x.uid));
    const freeRows = qAll(
      `SELECT uid, MAX(NULLIF(nick, '')) AS nick, COALESCE(MAX(NULLIF(avatar, '')), '') AS avatar, COUNT(*) AS cnt
       FROM gifts
       WHERE room_id IN (${ph}) AND ts >= ? AND ts < ? AND uid IS NOT NULL AND uid <> ''
       GROUP BY uid ORDER BY cnt DESC LIMIT ?`,
      ...roomIds, from, to, limit + have.size
    );
    for (const fr of freeRows) {
      if (ranked.length >= limit) break;
      const uid = String(fr.uid ?? '');
      if (!uid || have.has(uid)) continue;
      have.add(uid);
      ranked.push({
        uid,
        nick: String(fr.nick ?? '') || '匿名',
        avatar: normalizeAvatar(fr.avatar),
        outputFen: 0,
        spendFen: (byUid.get(uid) && byUid.get(uid).spendFen) || 0,
        paidCnt: 0,
        byRoom: new Map(),
        cnt: num(fr.cnt),
      });
    }
  }

  const topUids = ranked.map((r) => r.uid);
  const cntMap = new Map();
  if (topUids.length) {
    const uph = topUids.map(() => '?').join(',');
    for (const cr of qAll(
      `SELECT uid, COUNT(*) AS cnt FROM gifts
       WHERE uid IN (${uph}) AND room_id IN (${ph}) AND ts >= ? AND ts < ?
       GROUP BY uid`,
      ...topUids, ...roomIds, from, to
    )) {
      cntMap.set(String(cr.uid), num(cr.cnt));
    }
  }
  const profMap = getUserProfileMap(topUids);

  const gifters = ranked.map((r) => {
    const p = profMap.get(r.uid);
    const rooms = [...r.byRoom.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([rid, fen]) => ({
        room_id: rid,
        nick: nickMap.get(rid) || rid,
        amount: round2(fen / 100),
      }));
    return {
      uid: r.uid,
      nick: (p && p.nick) || r.nick || '匿名',
      avatar: (p && p.avatar) || r.avatar,
      amount: round2(r.outputFen / 100),
      spend: round2(r.spendFen / 100),
      count: cntMap.get(r.uid) || r.cnt || r.paidCnt || 0,
      rooms,
    };
  });

  return {
    range: rangeOut,
    group,
    total_revenue: round2(totalOutputFen / 100),
    gifters,
  };
}

// ---------- 高光名场面雷达（弹幕密度尖峰检测 + 热词 + 时间片弹幕回放） ----------
function computeMedian(sortedNums) {
  if (!sortedNums.length) return 0;
  const mid = Math.floor(sortedNums.length / 2);
  if (sortedNums.length % 2 === 1) return sortedNums[mid];
  return (sortedNums[mid - 1] + sortedNums[mid]) / 2;
}

function buildHighlights(range, opts = {}) {
  const roomId = opts.roomId || null;
  const limit = clampInt(opts.limit, 30, 1, 80);
  const sortMode = opts.sort === 'peak' ? 'peak' : 'time';
  const spanMs = Math.max(0, range.to - range.from);
  const isSingleDay = range.key === 'today' || range.key === 'yesterday' || spanMs <= DAY_MS * 1.5;
  const bucketMs = isSingleDay ? 60 * 1000 : 5 * 60 * 1000;
  const mergeGapBuckets = 2; // 相邻 2 个桶内的连续尖峰合并（1m 桶为 2 分钟，5m 桶为 10 分钟）
  const minThreshold = 30;
  const rangeOut = { key: range.key, from: range.from, to: range.to, label: range.label };

  const allRooms = getRooms().map(roomBase);
  const roomMap = new Map(allRooms.map((r) => [String(r.room_id), r]));

  const params = [range.from, bucketMs, range.from, range.to];
  let roomWhere = '';
  if (roomId) {
    roomWhere = ' AND room_id = ?';
    params.push(roomId);
  }

  const bucketRows = qAll(
    `SELECT room_id, CAST((ts - ?) / ? AS INTEGER) AS b, COUNT(*) AS c
     FROM chats
     WHERE ts >= ? AND ts < ?${roomWhere}
     GROUP BY room_id, b
     ORDER BY room_id ASC, b ASC`,
    ...params
  );

  const byRoom = new Map();
  for (const row of bucketRows) {
    const rid = String(row.room_id);
    const b = num(row.b);
    const c = num(row.c);
    if (b < 0 || c <= 0) continue;
    if (!byRoom.has(rid)) byRoom.set(rid, []);
    byRoom.get(rid).push({ b, c });
  }

  const events = [];
  for (const [rid, list] of byRoom.entries()) {
    const countsSorted = list.map((x) => x.c).sort((a, b) => a - b);
    const median = computeMedian(countsSorted);
    const baseline = Math.max(5, median);
    const threshold = Math.max(minThreshold, baseline * 3.5);

    const spikes = list.filter((x) => x.c >= threshold);
    if (!spikes.length) continue;

    // 合并相邻尖峰
    let cur = null;
    const flushCur = () => {
      if (!cur) return;
      const info = roomMap.get(rid) || {
        room_id: rid, nick: rid, avatar_proxy: '', group: 'niuniu', group_label: '牛牛传媒', role: '主播',
      };
      const peakStart = range.from + cur.peakB * bucketMs;
      const peakTs = peakStart + Math.floor(bucketMs / 2);
      events.push({
        id: `${rid}:${peakTs}`,
        room_id: rid,
        nick: info.nick,
        avatar_proxy: info.avatar_proxy,
        group: info.group,
        group_label: info.group_label,
        role: info.role,
        ts: peakTs,
        bucket_start: range.from + cur.firstB * bucketMs,
        bucket_end: range.from + (cur.lastB + 1) * bucketMs,
        count: cur.peakC,
        total_count: cur.totalC,
        baseline: round1(baseline),
        multiplier: round1(cur.peakC / baseline),
        duration_sec: Math.round(((cur.lastB - cur.firstB + 1) * bucketMs) / 1000),
      });
      cur = null;
    };

    for (const sp of spikes) {
      if (!cur) {
        cur = { firstB: sp.b, lastB: sp.b, peakB: sp.b, peakC: sp.c, totalC: sp.c };
      } else if (sp.b - cur.lastB <= mergeGapBuckets) {
        cur.lastB = sp.b;
        cur.totalC += sp.c;
        if (sp.c > cur.peakC) {
          cur.peakC = sp.c;
          cur.peakB = sp.b;
        }
      } else {
        flushCur();
        cur = { firstB: sp.b, lastB: sp.b, peakB: sp.b, peakC: sp.c, totalC: sp.c };
      }
    }
    flushCur();
  }

  const totalFound = events.length;
  if (sortMode === 'peak') {
    events.sort((a, b) => (b.multiplier - a.multiplier) || (b.count - a.count) || (b.ts - a.ts));
  } else {
    events.sort((a, b) => (b.ts - a.ts) || (b.count - a.count));
  }

  const sliced = events.slice(0, limit);
  const kwStmt = db.prepare(
    `SELECT content FROM chats WHERE room_id = ? AND ts >= ? AND ts <= ? ORDER BY id ASC LIMIT 450`
  );
  const items = sliced.map((ev) => {
    const winFrom = ev.ts - 60 * 1000;
    const winTo = ev.ts + 60 * 1000;
    const msgs = kwStmt.all(ev.room_id, winFrom, winTo).map((r) => String(r.content ?? ''));
    const keywords = extractTopKeywords(msgs, 3);
    const sample = msgs.find((m) => {
      const t = m.trim();
      return t.length >= 4 && t.length <= 42;
    }) || (msgs[0] || '');
    return { ...ev, keywords, sample };
  });

  return {
    range: rangeOut,
    room_id: roomId,
    sort: sortMode,
    bucket_sec: Math.round(bucketMs / 1000),
    total: totalFound,
    items,
  };
}

function buildHighlightReplay(roomId, tsMs, windowSecRaw) {
  const row = qGet('SELECT * FROM rooms WHERE room_id = ?', roomId);
  if (!row) return null;
  const windowSec = clampInt(windowSecRaw, 60, 15, 300);
  const from = Math.max(0, tsMs - windowSec * 1000);
  const to = tsMs + windowSec * 1000;
  const useUsers = hasUsersTable();
  const totalRow = qGet(
    'SELECT COUNT(*) AS c FROM chats WHERE room_id = ? AND ts >= ? AND ts <= ?',
    roomId, from, to
  );
  const rawChats = qAll(
    useUsers
      ? `SELECT c.id, c.ts, c.uid,
                COALESCE(NULLIF(u.nick, ''), NULLIF(c.nick, ''), '匿名') AS nick,
                COALESCE(NULLIF(u.avatar, ''), c.avatar, '') AS avatar,
                c.content
         FROM chats c
         LEFT JOIN users u ON u.uid = c.uid
         WHERE c.room_id = ? AND c.ts >= ? AND c.ts <= ?
         ORDER BY c.ts ASC, c.id ASC
         LIMIT 201`
      : `SELECT id, ts, uid, nick, avatar, content
         FROM chats
         WHERE room_id = ? AND ts >= ? AND ts <= ?
         ORDER BY ts ASC, id ASC
         LIMIT 201`,
    roomId, from, to
  );
  const truncated = rawChats.length > 200;
  const sliced = truncated ? rawChats.slice(0, 200) : rawChats;
  const chats = sliced.map((r) => ({
    id: num(r.id),
    ts: num(r.ts),
    uid: String(r.uid ?? ''),
    nick: String(r.nick ?? '') || '匿名',
    avatar: normalizeAvatar(r.avatar),
    content: String(r.content ?? ''),
  }));
  const keywords = extractTopKeywords(chats.map((c) => c.content), 5);
  return {
    room: roomBase(row),
    ts: tsMs,
    window_sec: windowSec,
    from,
    to,
    total_in_window: num(totalRow && totalRow.c),
    truncated,
    keywords,
    chats,
  };
}

// ---------- 出勤热力日历与 10×24 昼夜作息矩阵（严格按 Asia/Shanghai UTC+8 切分） ----------
const SH_OFFSET_MS = 8 * HOUR_MS;
function shYmd(tsMs) {
  const d = new Date(tsMs + SH_OFFSET_MS);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}
function shDayStartMs(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return 0;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - SH_OFFSET_MS;
}

function buildAttendance(roomFilter, daysRaw) {
  const days = clampInt(daysRaw, 60, 7, 180);
  const allRooms = getRooms().map(roomBase);
  const targetRooms = roomFilter
    ? allRooms.filter((r) => String(r.room_id) === String(roomFilter))
    : allRooms;
  if (roomFilter && !targetRooms.length) return null;

  const now = Date.now();
  const todayYmd = shYmd(now);
  const todayStart = shDayStartMs(todayYmd);
  const dayLabels = [];
  for (let i = days - 1; i >= 0; i--) {
    dayLabels.push(shYmd(todayStart - i * DAY_MS + 1000));
  }
  const windowStart = shDayStartMs(dayLabels[0]);
  const windowEnd = now;

  const params = [windowEnd, windowStart];
  let roomWhere = '';
  if (roomFilter) {
    roomWhere = ' AND room_id = ?';
    params.push(String(roomFilter));
  }
  const sessions = qAll(
    `SELECT room_id, start_ts, end_ts
     FROM live_sessions
     WHERE start_ts < ? AND (end_ts IS NULL OR end_ts > ?)${roomWhere}`,
    ...params
  );

  // Also grab each room's absolute latest session end_ts for accurate absent_days even if > window
  const latestRows = qAll(
    roomFilter
      ? `SELECT room_id, MAX(COALESCE(end_ts, ?)) AS last_ts FROM live_sessions WHERE room_id = ? GROUP BY room_id`
      : `SELECT room_id, MAX(COALESCE(end_ts, ?)) AS last_ts FROM live_sessions GROUP BY room_id`,
    ...(roomFilter ? [now, String(roomFilter)] : [now])
  );
  const latestMap = new Map(latestRows.map((r) => [String(r.room_id), num(r.last_ts)]));

  const dayMsByRoom = new Map();
  const hourMsByRoom = new Map();
  for (const rm of targetRooms) {
    const rid = String(rm.room_id);
    const dm = new Map();
    for (const d of dayLabels) dm.set(d, 0);
    dayMsByRoom.set(rid, dm);
    hourMsByRoom.set(rid, new Array(24).fill(0));
  }

  for (const sess of sessions) {
    const rid = String(sess.room_id);
    const dm = dayMsByRoom.get(rid);
    const hm = hourMsByRoom.get(rid);
    if (!dm || !hm) continue;
    let cur = Math.max(windowStart, num(sess.start_ts));
    const end = Math.min(windowEnd, sess.end_ts == null ? now : num(sess.end_ts));
    if (end <= cur) continue;

    while (cur < end) {
      const shCur = cur + SH_OFFSET_MS;
      const nextHourSh = (Math.floor(shCur / HOUR_MS) + 1) * HOUR_MS;
      const nextBoundary = nextHourSh - SH_OFFSET_MS;
      const segEnd = Math.min(end, nextBoundary);
      const dur = segEnd - cur;
      if (dur > 0) {
        const dt = new Date(shCur);
        const ymd = `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
        const hr = dt.getUTCHours();
        if (dm.has(ymd)) dm.set(ymd, dm.get(ymd) + dur);
        hm[hr] += dur;
      }
      cur = segEnd;
    }
  }

  const roomsOut = targetRooms.map((rm) => {
    const rid = String(rm.room_id);
    const dm = dayMsByRoom.get(rid);
    const hm = hourMsByRoom.get(rid);
    let totalMs = 0;
    let liveDays = 0;
    const daily = dayLabels.map((day) => {
      const ms = dm.get(day) || 0;
      totalMs += ms;
      const sec = Math.round(ms / 1000);
      if (sec > 0) liveDays++;
      return { day, seconds: sec, hours: round2(sec / 3600) };
    });

    // streak_days: consecutive days ending today (or yesterday if today not live yet)
    let streak = 0;
    let idx = daily.length - 1;
    if (idx >= 0 && daily[idx].seconds === 0 && idx - 1 >= 0 && daily[idx - 1].seconds > 0) {
      idx = idx - 1;
    }
    while (idx >= 0 && daily[idx].seconds > 0) {
      streak++;
      idx--;
    }

    // absent_days
    let absentDays = null;
    if (rm.live_status === 'ON' || (daily.length && daily[daily.length - 1].seconds > 0)) {
      absentDays = 0;
    } else {
      const lastTs = latestMap.get(rid) || 0;
      if (lastTs > 0) {
        const lastYmd = shYmd(lastTs);
        const diffDays = Math.round((todayStart - shDayStartMs(lastYmd)) / DAY_MS);
        absentDays = Math.max(0, diffDays);
      }
    }

    const hourlyMinutes = hm.map((ms) => Math.round(ms / 60000));
    let peakHour = null;
    let peakMin = 0;
    let nightMin = 0;
    let morningMin = 0;
    let primeMin = 0;
    let sumMin = 0;
    for (let h = 0; h < 24; h++) {
      const m = hourlyMinutes[h];
      sumMin += m;
      if (m > peakMin) { peakMin = m; peakHour = h; }
      if (h >= 22 || h <= 5) nightMin += m;
      if (h >= 6 && h <= 13) morningMin += m;
      if (h >= 18 && h <= 23) primeMin += m;
    }
    let chronotype = '休假中';
    if (sumMin > 0) {
      if (nightMin / sumMin >= 0.45) chronotype = '深夜战神';
      else if (morningMin / sumMin >= 0.4) chronotype = '早起卷王';
      else if (primeMin / sumMin >= 0.45) chronotype = '黄金档主力';
      else chronotype = '全天候劳模';
    }

    const totalSec = Math.round(totalMs / 1000);
    return {
      ...rm,
      total_seconds: totalSec,
      total_hours: round2(totalSec / 3600),
      live_days: liveDays,
      streak_days: streak,
      absent_days: absentDays,
      peak_hour: peakHour,
      chronotype,
      hourly_minutes: hourlyMinutes,
      daily,
    };
  });

  roomsOut.sort((a, b) => (b.total_seconds - a.total_seconds) || (b.live_days - a.live_days));

  const out = {
    days,
    from: windowStart,
    to: windowEnd,
    collection_started_at: getCollectionStartedAt(),
    day_labels: dayLabels,
    rooms: roomsOut,
  };
  if (roomFilter) out.room = roomsOut[0];
  return out;
}

// ---------- 双主播同周期 PK 对比 ----------
function computeSharedUsers(roomA, roomB, from, to) {
  const row = qGet(
    `WITH u_a AS (
       SELECT uid FROM chats WHERE room_id = ? AND ts >= ? AND ts < ? AND uid IS NOT NULL AND uid <> ''
       UNION
       SELECT uid FROM gifts WHERE room_id = ? AND ts >= ? AND ts < ? AND uid IS NOT NULL AND uid <> ''
     ),
     u_b AS (
       SELECT uid FROM chats WHERE room_id = ? AND ts >= ? AND ts < ? AND uid IS NOT NULL AND uid <> ''
       UNION
       SELECT uid FROM gifts WHERE room_id = ? AND ts >= ? AND ts < ? AND uid IS NOT NULL AND uid <> ''
     )
     SELECT COUNT(*) AS c FROM u_a INNER JOIN u_b ON u_a.uid = u_b.uid`,
    roomA, from, to, roomA, from, to,
    roomB, from, to, roomB, from, to
  );
  return num(row && row.c);
}

function buildPk(roomIdA, roomIdB, range) {
  const rowA = qGet('SELECT * FROM rooms WHERE room_id = ?', roomIdA);
  const rowB = qGet('SELECT * FROM rooms WHERE room_id = ?', roomIdB);
  if (!rowA || !rowB) return null;

  const baseA = roomBase(rowA);
  const baseB = roomBase(rowB);
  const statsA = { ...computeRoomStats(roomIdA, range.from, range.to), online_now: baseA.online_now };
  const statsB = { ...computeRoomStats(roomIdB, range.from, range.to), online_now: baseB.online_now };

  const enrich = (st) => {
    const hrs = st.live_seconds / 3600;
    return {
      ...st,
      revenue_per_hour: st.live_seconds >= 60 ? round2(st.revenue / hrs) : 0,
      chats_per_hour: st.live_seconds >= 60 ? Math.round(st.chats / hrs) : 0,
    };
  };
  const sA = enrich(statsA);
  const sB = enrich(statsB);

  const sharedUsers = computeSharedUsers(roomIdA, roomIdB, range.from, range.to);
  const unionUsers = Math.max(0, sA.active_users + sB.active_users - sharedUsers);

  const trendA = buildTrend(roomIdA, range);
  const trendB = buildTrend(roomIdB, range);
  const trend = trendA.map((pt, idx) => {
    const pb = trendB[idx] || { revenue: 0, chats: 0 };
    return {
      t: pt.t,
      a_revenue: pt.revenue,
      a_chats: pt.chats,
      b_revenue: pb.revenue,
      b_chats: pb.chats,
    };
  });

  return {
    range: { key: range.key, from: range.from, to: range.to, label: range.label },
    a: { room: baseA, stats: sA },
    b: { room: baseB, stats: sB },
    overlap: {
      shared_users: sharedUsers,
      pct_of_a: sA.active_users > 0 ? round1((sharedUsers / sA.active_users) * 100) : 0,
      pct_of_b: sB.active_users > 0 ? round1((sharedUsers / sB.active_users) * 100) : 0,
      jaccard_pct: unionUsers > 0 ? round1((sharedUsers / unionUsers) * 100) : 0,
    },
    trend,
  };
}

// ---------- 牛牛每日晚报（兼容实时明细与 daily_room_stats 长期归档） ----------
function bossStaffSummaryFromRooms(rooms) {
  const behind = { nick: 'DANK1NG', revenue: 0, chats: 0, live: 0 };
  const boss = { nick: 'Karsamzing苏弟', revenue: 0, chats: 0, live: 0 };
  const staff = { count: 0, revenue: 0, chats: 0, live: 0 };
  for (const r of rooms) {
    const rev = num(r.revenue);
    const ch = num(r.chats);
    const on = r.live_seconds > 0 ? 1 : 0;
    if (r.group === 'boss_behind') {
      behind.nick = r.nick || behind.nick;
      behind.revenue += rev;
      behind.chats += ch;
      behind.live += on;
    } else if (r.group === 'boss_niuniu') {
      boss.nick = r.nick || boss.nick;
      boss.revenue += rev;
      boss.chats += ch;
      boss.live += on;
    } else {
      staff.count++;
      staff.revenue += rev;
      staff.chats += ch;
      staff.live += on;
    }
  }
  behind.revenue = round2(behind.revenue);
  boss.revenue = round2(boss.revenue);
  staff.revenue = round2(staff.revenue);
  const total = behind.revenue + boss.revenue + staff.revenue;
  behind.share_pct = total > 0 ? round1((behind.revenue / total) * 100) : 0;
  boss.share_pct = total > 0 ? round1((boss.revenue / total) * 100) : 0;
  staff.share_pct = total > 0 ? round1((staff.revenue / total) * 100) : 0;

  let headline = '全员蓄力中，等待开播整活';
  if (total > 0) {
    if (behind.revenue > boss.revenue + staff.revenue) headline = '黑心大老板降维打击，全员瑟瑟发抖';
    else if (staff.revenue > boss.revenue && staff.revenue >= behind.revenue) headline = '牛牛员工倒反天罡，正在反向养老板！';
    else if (boss.revenue >= staff.revenue && boss.revenue > 0) headline = '苏老板亲自下场扛 KPI，带头冲锋';
    else headline = '幕后资方与牛牛传媒势均力敌，全员发力中';
  } else if (staff.live > 0 && boss.live === 0 && behind.live === 0) {
    headline = '两位老板休假摸鱼，全靠牛牛员工撑场';
  }
  return { behind, boss, staff, headline };
}

function buildDigest(rawDate) {
  const now = Date.now();
  const todayStr = shYmd(now);
  let dateStr = String(rawDate || '').trim() || todayStr;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const parsed = parseDateParam(dateStr);
  if (!parsed) return null;

  const dayStart = shDayStartMs(dateStr);
  const dayEnd = dayStart + DAY_MS;
  const isToday = dateStr === todayStr;
  const startedAt = getCollectionStartedAt();
  const minStartDate = startedAt ? shYmd(startedAt) : todayStr;
  let minDate = minStartDate;
  if (hasDailyStatsTable()) {
    const earliest = qGet('SELECT MIN(day) AS d FROM daily_room_stats');
    if (earliest && earliest.d && String(earliest.d) < minDate) minDate = String(earliest.d);
  }

  const allRooms = getRooms().map(roomBase);
  const roomMap = new Map(allRooms.map((r) => [String(r.room_id), r]));
  const useUsers = hasUsersTable();

  // 先查明细层是否有数据
  const maps = collectOverviewMaps(dayStart, Math.min(dayEnd, now));
  let rawAny = false;
  for (const r of allRooms) {
    const rid = r.room_id;
    if (num(maps.chatMap.get(rid)?.c) > 0 || num(maps.giftMap.get(rid)?.c) > 0 || num(maps.liveMap.get(rid)?.sec) > 0) {
      rawAny = true;
      break;
    }
  }

  // 若明细无数据，检查永久留存的 daily_room_stats 汇总表
  let rollupRows = [];
  if (!rawAny && hasDailyStatsTable()) {
    rollupRows = qAll('SELECT * FROM daily_room_stats WHERE day = ?', dateStr);
  }

  if (!rawAny && !rollupRows.length) {
    const beforeStart = startedAt > 0 && dayEnd <= startedAt;
    return {
      date: dateStr,
      is_today: isToday,
      has_data: false,
      before_start: beforeStart,
      source: 'none',
      collection_started_at: startedAt,
      available_range: { min_date: minDate, max_date: todayStr },
      generated_at: now,
    };
  }

  const source = rawAny ? 'live' : 'rollup';
  let ranking = [];
  let totals = { revenue: 0, chats: 0, active_users: 0, gift_users: 0, gift_count: 0, live_seconds: 0, live_rooms_count: 0 };
  let topChatter = null;
  let topSingleGift = null;
  let topGifter = null;
  let hotKeywords = [];
  let highlights = [];

  if (source === 'live') {
    let totalFen = 0;
    let totalGiftFen = 0;
    ranking = allRooms.map((base) => {
      const ch = maps.chatMap.get(base.room_id);
      const gf = maps.giftMap.get(base.room_id);
      const ac = maps.activeMap.get(base.room_id);
      const lv = maps.liveMap.get(base.room_id);
      const rv = maps.revMaps.resolveRoom(base.room_id);
      const fen = rv.primaryFen;
      const liveSec = Math.max(0, Math.round(num(lv && lv.sec) / 1000));
      totalFen += fen;
      totalGiftFen += rv.giftFen;
      totals.chats += num(ch && ch.c);
      totals.gift_count += num(gf && gf.c);
      totals.live_seconds += liveSec;
      if (liveSec > 0 || num(ch && ch.c) > 0) totals.live_rooms_count++;
      return {
        room_id: base.room_id,
        nick: base.nick,
        avatar_proxy: base.avatar_proxy,
        group: base.group,
        group_label: base.group_label,
        role: base.role,
        revenue: round2(fen / 100),
        gift_revenue: round2(rv.giftFen / 100),
        revenue_source: rv.source,
        chats: num(ch && ch.c),
        active_users: num(ac && ac.u),
        gift_count: num(gf && gf.c),
        live_seconds: liveSec,
      };
    });
    totals.revenue = round2(totalFen / 100);
    totals.gift_revenue = round2(totalGiftFen / 100);
    totals.revenue_source = maps.revMaps.source;
    // 全站去重活跃/送礼人数
    const uniActive = qGet(
      `SELECT COUNT(DISTINCT uid) AS u FROM (
         SELECT uid FROM chats WHERE ts >= ? AND ts < ? AND uid IS NOT NULL AND uid <> ''
         UNION
         SELECT uid FROM gifts WHERE ts >= ? AND ts < ? AND uid IS NOT NULL AND uid <> ''
       )`,
      dayStart, dayEnd, dayStart, dayEnd
    );
    const uniGiftU = qGet(
      `SELECT COUNT(DISTINCT uid) AS u FROM gifts WHERE ts >= ? AND ts < ? AND uid IS NOT NULL AND uid <> ''`,
      dayStart, dayEnd
    );
    totals.active_users = num(uniActive && uniActive.u);
    totals.gift_users = num(uniGiftU && uniGiftU.u);

    // 话痨王
    const tcRow = qGet(
      useUsers
        ? `SELECT c.uid, COALESCE(NULLIF(u.nick, ''), MAX(NULLIF(c.nick, '')), '匿名') AS nick,
                  COALESCE(NULLIF(u.avatar, ''), MAX(NULLIF(c.avatar, '')), '') AS avatar,
                  COUNT(*) AS cnt
           FROM chats c LEFT JOIN users u ON u.uid = c.uid
           WHERE c.ts >= ? AND c.ts < ? AND c.uid IS NOT NULL AND c.uid <> ''
           GROUP BY c.uid ORDER BY cnt DESC LIMIT 1`
        : `SELECT uid, MAX(nick) AS nick, COALESCE(MAX(NULLIF(avatar, '')), '') AS avatar, COUNT(*) AS cnt
           FROM chats WHERE ts >= ? AND ts < ? AND uid IS NOT NULL AND uid <> ''
           GROUP BY uid ORDER BY cnt DESC LIMIT 1`,
      dayStart, dayEnd
    );
    if (tcRow && num(tcRow.cnt) > 0) {
      const topRm = qGet(
        `SELECT room_id, COUNT(*) AS c FROM chats WHERE uid = ? AND ts >= ? AND ts < ? GROUP BY room_id ORDER BY c DESC LIMIT 1`,
        String(tcRow.uid), dayStart, dayEnd
      );
      const rmInfo = topRm ? roomMap.get(String(topRm.room_id)) : null;
      topChatter = {
        uid: String(tcRow.uid),
        nick: String(tcRow.nick || '匿名'),
        avatar: normalizeAvatar(tcRow.avatar),
        chats: num(tcRow.cnt),
        top_room_id: topRm ? String(topRm.room_id) : '',
        top_room_nick: rmInfo ? rmInfo.nick : '',
      };
    }

    // 最大单笔豪礼 & 当日全宇宙榜一大哥（均按盲盒归因后真实产出统计，排除门票双算）
    const dayPaidGifts = queryPaidGifts('ts >= ? AND ts < ?', dayStart, dayEnd);
    const dayAttributed = attributeGifts(dayPaidGifts);
    let bestSingle = null;
    const digestByUid = new Map();
    for (const a of dayAttributed) {
      if (a.outputFen > 0) {
        if (
          !bestSingle ||
          a.outputFen > bestSingle.outputFen ||
          (a.outputFen === bestSingle.outputFen && num(a.row.ts) < num(bestSingle.row.ts))
        ) {
          bestSingle = a;
        }
        const u = String(a.row.uid ?? '').trim();
        if (u) {
          let st = digestByUid.get(u);
          if (!st) {
            st = { uid: u, outputFen: 0, nick: '', avatar: '' };
            digestByUid.set(u, st);
          }
          st.outputFen += a.outputFen;
          if (!st.nick && a.row.nick) st.nick = String(a.row.nick);
          if (!st.avatar && a.row.avatar) st.avatar = normalizeAvatar(a.row.avatar);
        }
      }
    }
    let bestGifter = null;
    for (const st of digestByUid.values()) {
      if (!bestGifter || st.outputFen > bestGifter.outputFen) bestGifter = st;
    }
    const digestProfUids = [];
    if (bestSingle && bestSingle.row.uid) digestProfUids.push(String(bestSingle.row.uid));
    if (bestGifter && bestGifter.uid) digestProfUids.push(bestGifter.uid);
    const digestProfMap = getUserProfileMap(digestProfUids);

    if (bestSingle) {
      const r = bestSingle.row;
      const uid = String(r.uid || '');
      const p = uid ? digestProfMap.get(uid) : null;
      const rmInfo = roomMap.get(String(r.room_id));
      topSingleGift = {
        ts: num(r.ts),
        uid,
        nick: (p && p.nick) || String(r.nick || '匿名'),
        avatar: (p && p.avatar) || normalizeAvatar(r.avatar),
        room_id: String(r.room_id),
        room_nick: rmInfo ? rmInfo.nick : String(r.room_id),
        item_name: String(r.item_name || '礼物'),
        count: num(r.count),
        amount: round2(bestSingle.outputFen / 100),
      };
    }

    if (bestGifter && bestGifter.outputFen > 0) {
      const p = digestProfMap.get(bestGifter.uid);
      const cntRow = qGet(
        `SELECT COUNT(*) AS cnt FROM gifts WHERE uid = ? AND ts >= ? AND ts < ?`,
        bestGifter.uid, dayStart, dayEnd
      );
      topGifter = {
        uid: bestGifter.uid,
        nick: (p && p.nick) || bestGifter.nick || '匿名',
        avatar: (p && p.avatar) || bestGifter.avatar,
        amount: round2(bestGifter.outputFen / 100),
        count: num(cntRow && cntRow.cnt),
      };
    }

    // 全宇宙 Top 5 弹幕热词（安全抽样最多 4500 条）
    const sampleMsgs = qAll(
      `SELECT content FROM chats WHERE ts >= ? AND ts < ? ORDER BY id DESC LIMIT 4500`,
      dayStart, dayEnd
    ).map((r) => String(r.content ?? ''));
    hotKeywords = extractTopKeywords(sampleMsgs, 5);

    // 当日 Top 3 高光名场面
    const hlRes = buildHighlights(
      { key: 'custom', from: dayStart, to: Math.min(dayEnd, now), label: dateStr, closed: !isToday },
      { limit: 3, sort: 'peak' }
    );
    highlights = hlRes.items || [];
  } else {
    // 长期归档回退（超过 60 天明细被清理后，依然可从 daily_room_stats 完整生成历史晚报）
    const rMap = new Map(rollupRows.map((r) => [String(r.room_id), r]));
    let totalFen = 0;
    let bestGifterUid = '';
    let bestGifterFen = 0;
    const kwPool = [];
    ranking = allRooms.map((base) => {
      const rr = rMap.get(String(base.room_id));
      const expFen = num(rr && rr.exp_revenue_fen);
      const giftFen = num(rr && rr.revenue_fen);
      const fen = expFen > 0 ? expFen : giftFen;
      const chats = num(rr && rr.chats);
      const liveSec = num(rr && rr.live_seconds);
      totalFen += fen;
      totals.chats += chats;
      totals.active_users += num(rr && rr.active_users);
      totals.gift_users += num(rr && rr.gift_users);
      totals.gift_count += num(rr && rr.gift_count);
      totals.live_seconds += liveSec;
      if (liveSec > 0 || chats > 0) totals.live_rooms_count++;
      if (rr && rr.top_gifter_uid && num(rr.top_gifter_fen) > bestGifterFen) {
        bestGifterFen = num(rr.top_gifter_fen);
        bestGifterUid = String(rr.top_gifter_uid);
      }
      if (rr && rr.top_keyword) kwPool.push(String(rr.top_keyword));
      return {
        room_id: base.room_id,
        nick: base.nick,
        avatar_proxy: base.avatar_proxy,
        group: base.group,
        group_label: base.group_label,
        role: base.role,
        revenue: round2(fen / 100),
        chats,
        active_users: num(rr && rr.active_users),
        gift_count: num(rr && rr.gift_count),
        live_seconds: liveSec,
      };
    });
    totals.revenue = round2(totalFen / 100);
    if (bestGifterUid) {
      const prof = getLatestUserProfile(bestGifterUid, 0, now, null);
      topGifter = {
        uid: bestGifterUid,
        nick: prof.nick,
        avatar: prof.avatar,
        amount: round2(bestGifterFen / 100),
        count: 0,
      };
    }
    hotKeywords = [...new Set(kwPool)].slice(0, 5).map((text) => ({ text, count: 0 }));
  }

  ranking.sort((a, b) => (b.revenue - a.revenue) || (b.chats - a.chats));
  const topRevenue = ranking.find((r) => r.revenue > 0) || ranking[0] || null;
  const longestLive = [...ranking].sort((a, b) => b.live_seconds - a.live_seconds).find((r) => r.live_seconds > 0) || null;
  const bossVsStaff = bossStaffSummaryFromRooms(ranking);

  return {
    date: dateStr,
    is_today: isToday,
    has_data: true,
    before_start: false,
    source,
    collection_started_at: startedAt,
    available_range: { min_date: minDate, max_date: todayStr },
    generated_at: now,
    totals,
    boss_vs_staff: bossVsStaff,
    awards: {
      top_revenue: topRevenue,
      longest_live: longestLive ? { ...longestLive, hours: round2(longestLive.live_seconds / 3600) } : null,
      top_chatter: topChatter,
      top_single_gift: topSingleGift,
      top_gifter: topGifter,
      hot_keywords: hotKeywords,
    },
    highlights,
    ranking,
  };
}

// ---------- 大哥消费总榜、个人消费档案与新活动嗅探 ----------
function queryPaidGiftsForSpending({ from, to, roomIds = null, uid = null }) {
  const useUsers = hasUsersTable();
  const payIdExpr = hasGiftsPayIdCol() ? ', g.pay_id' : '';
  const where = ['g.ts >= ?', 'g.ts < ?', 'g.amount_fen > 0'];
  const params = [from, to];
  if (uid) {
    where.push('g.uid = ?');
    params.push(String(uid));
  } else {
    where.push("g.uid IS NOT NULL AND g.uid <> ''");
  }
  if (Array.isArray(roomIds) && roomIds.length) {
    const ph = roomIds.map(() => '?').join(',');
    where.push(`g.room_id IN (${ph})`);
    params.push(...roomIds);
  }
  const sql = useUsers
    ? `SELECT g.id, g.ts, g.room_id, g.uid,
              COALESCE(NULLIF(u.nick, ''), NULLIF(g.nick, ''), '匿名') AS nick,
              COALESCE(NULLIF(u.avatar, ''), g.avatar, '') AS avatar,
              g.item_id, g.item_name, g.count, g.amount_fen${payIdExpr}
       FROM gifts g
       LEFT JOIN users u ON u.uid = g.uid
       WHERE ${where.join(' AND ')}
       ORDER BY g.ts ASC, g.id ASC`
    : `SELECT g.id, g.ts, g.room_id, g.uid,
              COALESCE(NULLIF(g.nick, ''), '匿名') AS nick,
              COALESCE(g.avatar, '') AS avatar,
              g.item_id, g.item_name, g.count, g.amount_fen${payIdExpr}
       FROM gifts g
       WHERE ${where.join(' AND ')}
       ORDER BY g.ts ASC, g.id ASC`;
  return qAll(sql, ...params).map((r) => ({
    ...r,
    avatar: normalizeAvatar(r.avatar),
  }));
}

function buildConsumers(range, opts = {}) {
  const group = String(opts.group || 'all').trim() || 'all';
  const allRooms = getRooms().map(roomBase);
  const targetRooms = allRooms.filter((r) => matchGroupFilter(r.group, group));
  const rangeOut = { key: range.key, from: range.from, to: range.to, label: range.label };
  if (!targetRooms.length) {
    return {
      range: rangeOut,
      group,
      summary: { total_spend: 0, total_output: 0, total_pnl: 0, ticket_spend: 0, prize_output: 0, overall_roi_pct: null, spender_count: 0, luckiest: null, unluckiest: null },
      pagination: { page: 1, page_size: 50, total: 0, total_pages: 1 },
      catalog_activities: loadLotteryCatalog().activities.map((a) => ({ id: a.id, name: a.name })),
      items: [],
    };
  }
  const roomIds = group === 'all' ? null : targetRooms.map((r) => String(r.room_id));
  const nickMap = new Map(allRooms.map((r) => [String(r.room_id), String(r.nick || r.room_id)]));
  const qStr = String(opts.q || '').trim();
  const rows = queryPaidGiftsForSpending({ from: range.from, to: range.to, roomIds });
  let agg = aggregateConsumers(rows, {
    roomNickMap: nickMap,
    q: qStr,
    sort: opts.sort,
    page: opts.page,
    pageSize: opts.pageSize,
  });
  let fallbackRange = null;
  if (qStr && agg.pagination.total === 0 && (range.key === 'today' || range.key === 'yesterday')) {
    for (const fbKey of ['7d', '30d']) {
      const fb = getRange(fbKey, null, null, false);
      const fbRows = queryPaidGiftsForSpending({ from: fb.from, to: fb.to, roomIds });
      const fbAgg = aggregateConsumers(fbRows, {
        roomNickMap: nickMap,
        q: qStr,
        sort: opts.sort,
        page: opts.page,
        pageSize: opts.pageSize,
      });
      if (fbAgg.pagination.total > 0) {
        agg = fbAgg;
        fallbackRange = {
          key: fb.key,
          label: fb.label,
          from: fb.from,
          to: fb.to,
          requested_key: range.key,
          requested_label: range.label,
        };
        break;
      }
    }
  }
  return {
    range: rangeOut,
    fallback_range: fallbackRange,
    group,
    sort: opts.sort || 'spend',
    q: qStr,
    collection_started_at: getCollectionStartedAt(),
    retention_days: getRetentionDays(),
    generated_at: Date.now(),
    ...agg,
  };
}

function buildConsumerDetail(uid, range, opts = {}) {
  const id = String(uid || '').trim();
  if (!id) return null;
  const group = String(opts.group || 'all').trim() || 'all';
  const allRooms = getRooms().map(roomBase);
  const roomInfoMap = new Map(allRooms.map((r) => [String(r.room_id), r]));
  const targetRooms = allRooms.filter((r) => matchGroupFilter(r.group, group));
  const roomIds = group === 'all' ? null : targetRooms.map((r) => String(r.room_id));

  const rows = queryPaidGiftsForSpending({ from: range.from, to: range.to, roomIds, uid: id });
  const userKnown = hasUsersTable() && !!qGet('SELECT 1 AS ok FROM users WHERE uid = ?', id);
  const anyEver = rows.length > 0 || userKnown || !!qGet('SELECT 1 AS ok FROM chats WHERE uid = ? LIMIT 1', id);
  if (!anyEver) return null;

  const prof = getLatestUserProfile(id, range.from, range.to, null);
  const detail = aggregateConsumerDetail(rows, { roomInfoMap, sort: opts.sort });

  // 附带牛牛宇宙跨房成分与趣味标签（复用用户弹窗相同口径）
  const userFull = buildUserDetail(id, range, { chatLimit: 1, giftLimit: 1 });
  return {
    uid: id,
    nick: (userFull && userFull.nick) || prof.nick,
    avatar: (userFull && userFull.avatar) || prof.avatar,
    group,
    sort: opts.sort || 'spend',
    range: { key: range.key, from: range.from, to: range.to, label: range.label },
    collection_started_at: getCollectionStartedAt(),
    retention_days: getRetentionDays(),
    generated_at: Date.now(),
    universe_stats: userFull ? userFull.universe_stats : null,
    room_breakdown: userFull ? userFull.room_breakdown : [],
    tags: userFull ? userFull.tags : [],
    ...detail,
  };
}

function buildLotteryDiscover(range) {
  const rows = queryPaidGiftsForSpending({ from: range.from, to: range.to });
  return {
    range: { key: range.key, from: range.from, to: range.to, label: range.label },
    catalog_activities: loadLotteryCatalog().activities,
    candidates: discoverUncatalogedPairs(rows),
  };
}

// ---------- 健康检查 ----------
function buildHealth() {
  const now = Date.now();
  const rooms = num(qGet('SELECT COUNT(*) AS c FROM rooms').c);
  const heartbeat = num(getMeta('collector_heartbeat'));
  const collectorLagMs = heartbeat > 0 ? Math.max(0, now - heartbeat) : null;
  const collectorOk = collectorLagMs !== null && collectorLagMs < 120 * 1000;
  let dbBytes = 0;
  let walBytes = 0;
  try { dbBytes = fs.statSync(DB_PATH).size; } catch {}
  try { walBytes = fs.statSync(DB_PATH + '-wal').size; } catch {}
  const usersCount = hasUsersTable() ? num(qGet('SELECT COUNT(*) AS c FROM users').c) : null;
  return {
    ok: true,
    status: collectorOk ? 'healthy' : 'degraded',
    collector_ok: collectorOk,
    collector_heartbeat: heartbeat || null,
    collector_lag_ms: collectorLagMs,
    started_at: getCollectionStartedAt(),
    retention_days: getRetentionDays(),
    rooms,
    users: usersCount,
    fts5: hasFtsTable(),
    db_bytes: dbBytes,
    wal_bytes: walBytes,
    now,
  };
}

// ---------- 全站头像同源缓存代理（主播 + 全部水友，HTTP/2 秒开 + 24h immutable 强缓存） ----------
const ALLOWED_AVATAR_HOSTS = new Set([
  'huyaimg.msstatic.com',
  'diy-assets.msstatic.com',
  'livewebbs2.msstatic.com',
  'downhdlogo.yy.com',
  'thirdwx.qlogo.cn',
  'thirdqq.qlogo.cn',
]);
const AVATAR_TTL_MS = 6 * HOUR_MS;
const AVATAR_CACHE_MAX_BYTES = 24 * 1024 * 1024; // 严格上限 24MB（约 4000 个头像）
const AVATAR_MAX_ITEM_BYTES = 256 * 1024;
const AVATAR_UPSTREAM_CONCURRENCY = 16;

const avatarCache = new Map(); // url -> { buf, ct, etag, fetchedAt }
let avatarCacheBytes = 0;
const avatarInflight = new Map();
let upstreamActive = 0;
const upstreamQueue = [];

function validateAvatarUrl(raw) {
  let s = String(raw || '').trim();
  if (!s) return null;
  if (/^http:\/\//i.test(s)) s = 'https://' + s.slice(7);
  let u;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  if (!ALLOWED_AVATAR_HOSTS.has(u.hostname.toLowerCase())) return null;
  return u.toString();
}

function putAvatarCache(url, entry) {
  const prev = avatarCache.get(url);
  if (prev) {
    avatarCacheBytes -= prev.buf.length;
    avatarCache.delete(url);
  }
  avatarCache.set(url, entry);
  avatarCacheBytes += entry.buf.length;
  while (avatarCacheBytes > AVATAR_CACHE_MAX_BYTES && avatarCache.size > 1) {
    const oldestKey = avatarCache.keys().next().value;
    const oldest = avatarCache.get(oldestKey);
    avatarCache.delete(oldestKey);
    if (oldest) avatarCacheBytes -= oldest.buf.length;
  }
}

function runUpstreamSlot(fn) {
  return new Promise((resolve) => {
    const start = () => {
      upstreamActive++;
      Promise.resolve().then(fn).then(
        (v) => { upstreamActive--; pumpUpstream(); resolve(v); },
        () => { upstreamActive--; pumpUpstream(); resolve(null); }
      );
    };
    if (upstreamActive < AVATAR_UPSTREAM_CONCURRENCY) start();
    else if (upstreamQueue.length < 200) upstreamQueue.push(start);
    else resolve(null);
  });
}

function pumpUpstream() {
  while (upstreamActive < AVATAR_UPSTREAM_CONCURRENCY && upstreamQueue.length > 0) {
    const next = upstreamQueue.shift();
    if (next) next();
  }
}

function fetchAvatarByUrl(rawUrl) {
  const url = validateAvatarUrl(rawUrl);
  if (!url) return Promise.resolve(null);
  const existing = avatarInflight.get(url);
  if (existing) return existing;
  const p = runUpstreamSlot(async () => {
    try {
      const r = await fetch(url, {
        redirect: 'manual',
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
        signal: AbortSignal.timeout(6000),
      });
      if (!r.ok) return null;
      const ct = String(r.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
      if (!ct.startsWith('image/')) return null;
      const buf = Buffer.from(await r.arrayBuffer());
      if (!buf.length || buf.length > AVATAR_MAX_ITEM_BYTES) return null;
      const etag = '"' + crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16) + '"';
      const entry = { buf, ct, etag, fetchedAt: Date.now() };
      putAvatarCache(url, entry);
      return entry;
    } catch {
      return avatarCache.get(url) || null;
    } finally {
      avatarInflight.delete(url);
    }
  });
  avatarInflight.set(url, p);
  return p;
}

async function fetchRoomAvatar(roomId) {
  const row = qGet('SELECT avatar FROM rooms WHERE room_id = ?', roomId);
  const url = normalizeAvatar(row && row.avatar);
  if (!url) return null;
  const hit = avatarCache.get(url);
  if (hit && Date.now() - hit.fetchedAt <= AVATAR_TTL_MS) return hit;
  return fetchAvatarByUrl(url);
}

async function warmRoomAvatars() {
  try {
    const rooms = getRooms();
    let ok = 0;
    await Promise.all([
      ...rooms.map(async (r) => {
        const e = await fetchRoomAvatar(String(r.room_id));
        if (e) ok++;
      }),
      fetchAvatarByUrl('https://diy-assets.msstatic.com/cqhfolder/NewDefault.png'),
    ]);
    log(`[avatar] warmed ${ok}/${rooms.length} room avatars + default (cache=${avatarCache.size}, ${(avatarCacheBytes / 1024).toFixed(0)}KB)`);
  } catch (e) {
    log(`[avatar] warm error: ${e.message}`);
  }
}

function sendAvatarEntry(req, res, entry) {
  if (!entry) {
    res.writeHead(404, { 'Cache-Control': 'public, max-age=60' });
    res.end();
    return;
  }
  const headers = {
    'Content-Type': entry.ct,
    'Cache-Control': 'public, max-age=86400, immutable',
    'ETag': entry.etag,
  };
  const rawHash = entry.etag.slice(1, -1);
  const inm = String(req.headers['if-none-match'] || '').trim();
  if (inm && inm.split(',').some((t) => {
    const clean = t.trim().replace(/^W\//, '').replace(/^"|"$/g, '').replace(/-(?:zstd|gzip|br|deflate)$/i, '');
    return clean === rawHash;
  })) {
    res.writeHead(304, headers);
    res.end();
    return;
  }
  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : entry.buf);
}

// ---------- HTTP ----------
const ASSET_MIME = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};
const assetFileCache = new Map();
const PUBLIC_DIR = path.join(__dirname, 'public');
const STARS_DIR = fs.existsSync(path.join(__dirname, 'stars'))
  ? path.join(__dirname, 'stars')
  : path.join(PUBLIC_DIR, 'stars');
function getPublicFileEntry(baseDir, relPath) {
  const clean = String(relPath || '').replace(/^\/+/, '');
  if (!clean || clean.includes('..') || clean.includes('\\')) return null;
  const full = path.resolve(baseDir, clean);
  if (!full.startsWith(baseDir + path.sep)) return null;
  let st;
  try { st = fs.statSync(full); } catch { return null; }
  if (!st.isFile()) return null;
  const cached = assetFileCache.get(full);
  if (cached && cached.mtimeMs === st.mtimeMs) return cached;
  const buf = fs.readFileSync(full);
  const hash = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 10);
  const ext = path.extname(full).toLowerCase();
  const entry = {
    mtimeMs: st.mtimeMs,
    buf,
    hash,
    etag: `"${hash}"`,
    ct: ASSET_MIME[ext] || 'application/octet-stream',
  };
  assetFileCache.set(full, entry);
  return entry;
}
function getAssetEntry(relPath) {
  return getPublicFileEntry(ASSETS_DIR, relPath);
}

const pageHtmlCache = new Map();
function getPageHtml(filename, vars) {
  const norm = String(filename || '').replace(/\\/g, '/');
  const full = norm.startsWith('stars/')
    ? path.join(STARS_DIR, norm.slice('stars/'.length))
    : path.join(PUBLIC_DIR, norm);
  const st = fs.statSync(full);
  const resolved = {};
  let sig = `${st.mtimeMs}`;
  for (const [token, assetRel] of Object.entries(vars || {})) {
    const e = assetRel.startsWith('stars/')
      ? getPublicFileEntry(STARS_DIR, assetRel.slice('stars/'.length))
      : getAssetEntry(assetRel);
    const h = e ? e.hash : '0';
    resolved[token] = h;
    sig += `:${token}=${h}`;
  }
  const prev = pageHtmlCache.get(filename);
  if (prev && prev.sig === sig) return prev;
  let text = fs.readFileSync(full, 'utf8');
  for (const [token, h] of Object.entries(resolved)) {
    text = text.split(token).join(h);
  }
  const buf = Buffer.from(text, 'utf8');
  const etag = '"' + crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16) + '"';
  const entry = { sig, buf, etag };
  pageHtmlCache.set(filename, entry);
  return entry;
}

function sendHtmlPage(req, res, filename, vars) {
  let entry;
  try {
    entry = getPageHtml(filename, vars);
  } catch {
    sendJson(res, 500, { error: `${filename} missing` });
    return;
  }
  const headers = {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-cache',
    'ETag': entry.etag,
  };
  const rawHash = entry.etag.slice(1, -1);
  const inm = String(req.headers['if-none-match'] || '').trim();
  if (inm && inm.split(',').some((t) => {
    const clean = t.trim().replace(/^W\//, '').replace(/^"|"$/g, '').replace(/-(?:zstd|gzip|br|deflate)$/i, '');
    return clean === rawHash;
  })) {
    res.writeHead(304, headers);
    res.end();
    return;
  }
  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : entry.buf);
}

const cosmos = createCosmosService({
  dataDir: DATA_DIR,
  log,
  getLiveOverviewToday: () => {
    const range = getRange('today', '', '', false);
    const cacheKey = `cosmos_ov:${range.from}`;
    const raw = cachedJson(cacheKey, 15000, () => buildOverview(range, { compare: false }));
    return JSON.parse(raw);
  },
  getLivePulse: () => {
    const range = getRange('today', '', '', false);
    const cacheKey = `cosmos_pulse:${range.from}`;
    const raw = cachedJson(cacheKey, 10000, () => {
      try {
        const useUsers = hasUsersTable();
        const chatRows = qAll(
          useUsers
            ? `SELECT c.room_id, c.ts, COALESCE(NULLIF(u.nick, ''), NULLIF(c.nick, ''), '水友') AS nick, c.content
               FROM chats c LEFT JOIN users u ON u.uid = c.uid
               WHERE c.ts >= ? AND length(c.content) BETWEEN 2 AND 36
               ORDER BY c.ts DESC LIMIT 160`
            : `SELECT room_id, ts, COALESCE(NULLIF(nick, ''), '水友') AS nick, content
               FROM chats WHERE ts >= ? AND length(content) BETWEEN 2 AND 36
               ORDER BY ts DESC LIMIT 160`,
          range.from
        );
        const seenChat = new Set();
        const byRoom = new Map();
        for (const r of chatRows) {
          const txt = String(r.content || '').trim();
          if (!txt || /^[\s\p{P}\p{S}]+$/u.test(txt)) continue;
          const rid = String(r.room_id);
          const k = `${rid}|${txt}`;
          if (seenChat.has(k)) continue;
          seenChat.add(k);
          let arr = byRoom.get(rid);
          if (!arr) { arr = []; byRoom.set(rid, arr); }
          if (arr.length < 6) {
            arr.push({ room_id: rid, ts: num(r.ts), nick: String(r.nick || '水友'), content: txt });
          }
        }
        // Round-robin interleave across active rooms so multiple stars get concurrent bubbles
        const chats = [];
        const roomBuckets = [...byRoom.values()];
        let round = 0;
        while (chats.length < 32) {
          let added = false;
          for (const bucket of roomBuckets) {
            if (round < bucket.length) {
              chats.push(bucket[round]);
              added = true;
              if (chats.length >= 32) break;
            }
          }
          if (!added) break;
          round++;
        }
        const giftRows = qAll(
          useUsers
            ? `SELECT g.room_id, g.ts, COALESCE(NULLIF(u.nick, ''), NULLIF(g.nick, ''), '神秘大哥') AS nick, g.item_name, g.count, g.amount_fen
               FROM gifts g LEFT JOIN users u ON u.uid = g.uid
               WHERE g.ts >= ? AND g.amount_fen >= 600
               ORDER BY g.ts DESC LIMIT 12`
            : `SELECT room_id, ts, COALESCE(NULLIF(nick, ''), '神秘大哥') AS nick, item_name, count, amount_fen
               FROM gifts WHERE ts >= ? AND amount_fen >= 600
               ORDER BY ts DESC LIMIT 12`,
          range.from
        );
        const gifts = giftRows.map((r) => ({
          room_id: String(r.room_id),
          ts: num(r.ts),
          nick: String(r.nick || '神秘大哥'),
          item_name: String(r.item_name || '礼物'),
          count: num(r.count) || 1,
          amount: round2(num(r.amount_fen) / 100),
        }));
        return { chats, gifts };
      } catch {
        return { chats: [], gifts: [] };
      }
    });
    return JSON.parse(raw);
  },
  getUserChatCountInRoom: (uid, roomId) => {
    try {
      const r = qGet('SELECT COUNT(*) AS c FROM chats WHERE uid = ? AND room_id = ?', String(uid), String(roomId));
      return num(r && r.c);
    } catch {
      return 0;
    }
  },
  checkRateLimit,
  getClientIp,
});

function sendJson(res, status, body, extraHeaders = null) {
  const payload = typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...(extraHeaders || {}),
  });
  res.end(payload);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    let pathname = url.pathname;
    if (pathname === '/api/v1' || pathname.startsWith('/api/v1/')) {
      pathname = '/api' + pathname.slice('/api/v1'.length);
    }

    // 牛牛宇宙社区与多管理员 API + 上传文件托管（支持 GET/HEAD/POST）
    const cosmosHandled = await cosmos.handleRequest(req, res, url, pathname, sendJson);
    if (cosmosHandled) return;

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { error: 'method not allowed' });
      return;
    }

    if (pathname === '/data/') {
      res.writeHead(302, { Location: '/data' + (url.search || '') });
      res.end();
      return;
    }

    if (pathname === '/' || pathname === '/cosmos.html') {
      sendHtmlPage(req, res, 'cosmos.html', {
        __V_COSMOS_CSS__: 'cosmos.css',
        __V_COSMOS_JS__: 'cosmos.js',
        __V_COSMOS_BG__: 'cosmos-bg.jpg',
        __V_LOGO__: 'logo.png',
      });
      return;
    }

    if (pathname === '/data' || pathname === '/index.html') {
      sendHtmlPage(req, res, 'index.html', {
        __V_CSS__: 'app.css',
        __V_JS__: 'app.js',
        __V_LOGO__: 'logo.png',
      });
      return;
    }

    const mStar = pathname.match(/^\/star\/([a-z0-9_-]+)\/?$/i);
    if (mStar) {
      const slug = mStar[1].toLowerCase();
      // DANK1NG & Karsamzing苏弟 直接跳转虎牙直播间
      if (slug === 'dank1ng') {
        res.writeHead(302, { Location: 'https://www.huya.com/10188' });
        res.end();
        return;
      }
      if (slug === 'sudi') {
        res.writeHead(302, { Location: 'https://www.huya.com/116864' });
        res.end();
        return;
      }
      const customHtml = path.join(STARS_DIR, slug, 'index.html');
      if (fs.existsSync(customHtml)) {
        sendHtmlPage(req, res, path.join('stars', slug, 'index.html'), {
          __V_CSS__: `stars/${slug}/style.css`,
          __V_JS__: `stars/${slug}/app.js`,
          __V_LOGO__: 'logo.png',
        });
        return;
      }
      sendHtmlPage(req, res, 'star.html', {
        __V_STAR_CSS__: 'star.css',
        __V_STAR_JS__: 'star.js',
        __V_LOGO__: 'logo.png',
      });
      return;
    }

    if (pathname.startsWith('/stars/')) {
      const entry = getPublicFileEntry(STARS_DIR, pathname.slice('/stars/'.length));
      if (!entry) {
        res.writeHead(404, { 'Cache-Control': 'no-store' });
        res.end();
        return;
      }
      const hasVer = Boolean(url.searchParams.get('v'));
      const headers = {
        'Content-Type': entry.ct,
        'Cache-Control': hasVer ? 'public, max-age=31536000, immutable' : 'public, max-age=300, must-revalidate',
        'ETag': entry.etag,
      };
      res.writeHead(200, headers);
      res.end(req.method === 'HEAD' ? undefined : entry.buf);
      return;
    }

    if (pathname === '/admin' || pathname === '/admin/') {
      sendHtmlPage(req, res, 'admin.html', {
        __V_ADMIN_CSS__: 'admin.css',
        __V_ADMIN_JS__: 'admin.js',
        __V_LOGO__: 'logo.png',
      });
      return;
    }

    if (pathname.startsWith('/assets/')) {
      const entry = getAssetEntry(pathname.slice('/assets/'.length));
      if (!entry) {
        res.writeHead(404, { 'Cache-Control': 'no-store' });
        res.end();
        return;
      }
      const hasVer = Boolean(url.searchParams.get('v'));
      const headers = {
        'Content-Type': entry.ct,
        'Cache-Control': hasVer ? 'public, max-age=31536000, immutable' : 'public, max-age=300, must-revalidate',
        'ETag': entry.etag,
      };
      const rawHash = entry.etag.slice(1, -1);
      const inm = String(req.headers['if-none-match'] || '').trim();
      if (inm && inm.split(',').some((t) => {
        const clean = t.trim().replace(/^W\//, '').replace(/^"|"$/g, '').replace(/-(?:zstd|gzip|br|deflate)$/i, '');
        return clean === rawHash;
      })) {
        res.writeHead(304, headers);
        res.end();
        return;
      }
      res.writeHead(200, headers);
      res.end(req.method === 'HEAD' ? undefined : entry.buf);
      return;
    }

    if (pathname === '/api/health') {
      sendJson(res, 200, buildHealth());
      return;
    }

    if (pathname === '/api/avatar') {
      const ipAv = getClientIp(req);
      if (!checkRateLimit(ipAv, 'avatar', 600, 60 * 1000)) {
        res.writeHead(429, { 'Retry-After': '5' });
        res.end();
        return;
      }
      const targetUrl = validateAvatarUrl(url.searchParams.get('u'));
      if (!targetUrl) {
        res.writeHead(403, { 'Cache-Control': 'public, max-age=300' });
        res.end();
        return;
      }
      const hit = avatarCache.get(targetUrl);
      if (hit) {
        avatarCache.delete(targetUrl);
        avatarCache.set(targetUrl, hit);
        if (Date.now() - hit.fetchedAt > AVATAR_TTL_MS) { fetchAvatarByUrl(targetUrl); }
        sendAvatarEntry(req, res, hit);
        return;
      }
      fetchAvatarByUrl(targetUrl).then((e) => sendAvatarEntry(req, res, e)).catch(() => sendAvatarEntry(req, res, null));
      return;
    }

    const ma = pathname.match(/^\/api\/room-avatar\/([^/]+)$/);
    if (ma) {
      const roomId = decodeURIComponent(ma[1]);
      fetchRoomAvatar(roomId).then((e) => sendAvatarEntry(req, res, e)).catch(() => sendAvatarEntry(req, res, null));
      return;
    }

    const ip = getClientIp(req);
    if (!checkRateLimit(ip, 'api', 180, 60 * 1000)) {
      sendJson(res, 429, { error: 'too many requests' }, { 'Retry-After': '10' });
      return;
    }

    if (pathname === '/api/overview') {
      const range = rangeFromSearchParams(url.searchParams);
      const compare = wantCompare(url.searchParams);
      const ttl = range.closed ? 300000 : 12000;
      const cacheKey = `overview:${range.key}:${range.from}:${range.closed ? range.to : ''}:${compare ? 1 : 0}`;
      const payload = cachedJson(cacheKey, ttl, () => buildOverview(range, { compare }));
      sendJson(res, 200, payload);
      return;
    }

    if (pathname === '/api/group/gifters') {
      const range = rangeFromSearchParams(url.searchParams);
      const group = String(url.searchParams.get('group') || 'all').trim() || 'all';
      const limit = url.searchParams.get('limit');
      const ttl = range.closed ? 60000 : 8000;
      const cacheKey = `grp_gifters:${group}:${range.key}:${range.from}:${range.closed ? range.to : ''}:${limit || 30}`;
      const payload = cachedJson(cacheKey, ttl, () => buildGroupGifters(range, group, limit));
      sendJson(res, 200, payload);
      return;
    }

    if (pathname === '/api/highlights') {
      const range = rangeFromSearchParams(url.searchParams);
      const room = String(url.searchParams.get('room') || '').trim();
      const roomFilter = room && room !== 'all' ? room : null;
      const limit = url.searchParams.get('limit');
      const sort = url.searchParams.get('sort') === 'peak' ? 'peak' : 'time';
      const ttl = range.closed ? 600000 : 30000;
      const cacheKey = `highlights:${range.key}:${range.from}:${range.closed ? range.to : ''}:${roomFilter || 'all'}:${limit || 30}:${sort}`;
      const payload = cachedJson(cacheKey, ttl, () => buildHighlights(range, { roomId: roomFilter, limit, sort }));
      sendJson(res, 200, payload);
      return;
    }

    if (pathname === '/api/highlights/replay') {
      const room = String(url.searchParams.get('room') || '').trim();
      const tsMs = parsePositiveInt(url.searchParams.get('ts'));
      if (!room || !tsMs) {
        sendJson(res, 400, { error: 'room and ts are required' });
        return;
      }
      const winSec = url.searchParams.get('window_sec');
      const replay = buildHighlightReplay(room, tsMs, winSec);
      if (!replay) {
        sendJson(res, 404, { error: 'room not found' });
        return;
      }
      sendJson(res, 200, replay);
      return;
    }

    if (pathname === '/api/attendance') {
      const room = String(url.searchParams.get('room') || '').trim();
      const roomFilter = room && room !== 'all' ? room : null;
      const days = clampInt(url.searchParams.get('days'), 60, 7, 180);
      const cacheKey = `attendance:${roomFilter || 'all'}:${days}`;
      const payload = cachedJson(cacheKey, 30000, () => buildAttendance(roomFilter, days));
      if (payload === 'null') {
        apiCache.delete(cacheKey);
        sendJson(res, 404, { error: 'room not found' });
        return;
      }
      sendJson(res, 200, payload);
      return;
    }

    if (pathname === '/api/pk') {
      const a = String(url.searchParams.get('a') || '').trim();
      const b = String(url.searchParams.get('b') || '').trim();
      if (!a || !b) {
        sendJson(res, 400, { error: 'a and b room_id are required' });
        return;
      }
      if (a === b) {
        sendJson(res, 400, { error: 'cannot compare the same room with itself' });
        return;
      }
      const range = rangeFromSearchParams(url.searchParams);
      const ttl = range.closed ? 60000 : 15000;
      const cacheKey = `pk:${a}:${b}:${range.key}:${range.from}:${range.closed ? range.to : ''}`;
      const payload = cachedJson(cacheKey, ttl, () => buildPk(a, b, range));
      if (payload === 'null') {
        apiCache.delete(cacheKey);
        sendJson(res, 404, { error: 'room not found' });
        return;
      }
      sendJson(res, 200, payload);
      return;
    }

    if (pathname === '/api/digest') {
      const dateParam = String(url.searchParams.get('date') || '').trim();
      const todayStr = shYmd(Date.now());
      const targetDate = dateParam || todayStr;
      const ttl = targetDate === todayStr ? 30000 : 300000;
      const cacheKey = `digest:${targetDate}`;
      const payload = cachedJson(cacheKey, ttl, () => buildDigest(targetDate));
      if (payload === 'null') {
        apiCache.delete(cacheKey);
        sendJson(res, 400, { error: 'invalid date format, expected YYYY-MM-DD' });
        return;
      }
      sendJson(res, 200, payload);
      return;
    }

    if (pathname === '/api/consumers') {
      const range = rangeFromSearchParams(url.searchParams, true);
      const group = String(url.searchParams.get('group') || 'all').trim() || 'all';
      const q = Array.from(String(url.searchParams.get('q') || '').trim()).slice(0, 30).join('');
      const sortRaw = String(url.searchParams.get('sort') || 'spend').trim();
      const sort = ['spend', 'output', 'profit', 'loss'].includes(sortRaw) ? sortRaw : 'spend';
      const page = clampInt(url.searchParams.get('page'), 1, 1, 500);
      const pageSize = clampInt(url.searchParams.get('page_size'), 50, 1, 100);
      if (q) {
        if (!checkRateLimit(ip, 'search', 60, 60 * 1000)) {
          sendJson(res, 429, { error: 'search rate limit exceeded' }, { 'Retry-After': '10' });
          return;
        }
        sendJson(res, 200, buildConsumers(range, { group, q, sort, page, pageSize }));
        return;
      }
      const ttl = range.closed ? 300000 : 20000;
      const cacheKey = `consumers:${group}:${sort}:${page}:${pageSize}:${range.key}:${range.from}:${range.closed ? range.to : ''}`;
      const payload = cachedJson(cacheKey, ttl, () => buildConsumers(range, { group, q: '', sort, page, pageSize }));
      sendJson(res, 200, payload);
      return;
    }

    const mc = pathname.match(/^\/api\/consumer\/([^/]+)$/);
    if (mc) {
      let uid;
      try { uid = decodeURIComponent(mc[1]); } catch { uid = mc[1]; }
      const range = rangeFromSearchParams(url.searchParams, true);
      const group = String(url.searchParams.get('group') || 'all').trim() || 'all';
      const sort = url.searchParams.get('sort') === 'output' ? 'output' : 'spend';
      const ttl = range.closed ? 120000 : 15000;
      const cacheKey = `consumer:${uid}:${group}:${sort}:${range.key}:${range.from}:${range.closed ? range.to : ''}`;
      const payload = cachedJson(cacheKey, ttl, () => buildConsumerDetail(uid, range, { group, sort }));
      if (payload === 'null') {
        apiCache.delete(cacheKey);
        sendJson(res, 404, { error: 'consumer not found' });
        return;
      }
      sendJson(res, 200, payload);
      return;
    }

    if (pathname === '/api/lottery/discover') {
      const range = getRange(url.searchParams.get('range') || '7d', url.searchParams.get('from'), url.searchParams.get('to'), false);
      const cacheKey = `lottery_discover:${range.key}:${range.from}`;
      const payload = cachedJson(cacheKey, 60000, () => buildLotteryDiscover(range));
      sendJson(res, 200, payload);
      return;
    }

    if (pathname === '/api/users') {
      if (!checkRateLimit(ip, 'search', 60, 60 * 1000)) {
        sendJson(res, 429, { error: 'search rate limit exceeded' }, { 'Retry-After': '10' });
        return;
      }
      const range = rangeFromSearchParams(url.searchParams, true);
      const room = String(url.searchParams.get('room') || '').trim() || null;
      sendJson(res, 200, searchUsers(range, url.searchParams.get('q'), room));
      return;
    }

    if (pathname === '/api/chats/search') {
      if (!checkRateLimit(ip, 'search', 60, 60 * 1000)) {
        sendJson(res, 429, { error: 'search rate limit exceeded' }, { 'Retry-After': '10' });
        return;
      }
      const range = rangeFromSearchParams(url.searchParams, true);
      const room = String(url.searchParams.get('room') || '').trim() || null;
      const beforeId = url.searchParams.get('before_id');
      const limit = url.searchParams.get('limit');
      sendJson(res, 200, searchChats(range, url.searchParams.get('q'), { roomId: room, beforeId, limit }));
      return;
    }

    const mu = pathname.match(/^\/api\/user\/([^/]+)$/);
    if (mu) {
      let uid;
      try { uid = decodeURIComponent(mu[1]); } catch { uid = mu[1]; }
      const range = rangeFromSearchParams(url.searchParams, true);
      const room = String(url.searchParams.get('room') || '').trim() || null;
      const detail = buildUserDetail(uid, range, {
        roomId: room,
        chatBeforeId: url.searchParams.get('chat_before_id'),
        giftBeforeId: url.searchParams.get('gift_before_id'),
        chatLimit: url.searchParams.get('chat_limit'),
        giftLimit: url.searchParams.get('gift_limit'),
        chatQ: url.searchParams.get('q'),
      });
      if (!detail) {
        sendJson(res, 404, { error: 'user not found' });
        return;
      }
      sendJson(res, 200, detail);
      return;
    }

    const m = pathname.match(/^\/api\/room\/([^/]+)$/);
    if (m) {
      const roomId = decodeURIComponent(m[1]);
      const range = rangeFromSearchParams(url.searchParams);
      const compare = wantCompare(url.searchParams);
      const ttl = range.closed ? 300000 : 12000;
      const cacheKey = `room:${roomId}:${range.key}:${range.from}:${range.closed ? range.to : ''}:${compare ? 1 : 0}`;
      const payload = cachedJson(cacheKey, ttl, () => buildRoomDetail(roomId, range, { compare }));
      if (payload === 'null') {
        apiCache.delete(cacheKey);
        sendJson(res, 404, { error: 'room not found' });
        return;
      }
      sendJson(res, 200, payload);
      return;
    }

    sendJson(res, 404, { error: 'not found' });
  } catch (e) {
    log(`[http] ${req.url} error: ${e.message}`);
    sendJson(res, 500, { error: 'internal error' });
  }
});

server.requestTimeout = 15000;
server.headersTimeout = 10000;
server.keepAliveTimeout = 65000;

let shuttingDown = false;
function shutdown(sig) {
  if (shuttingDown) return;
  shuttingDown = true;
  log(`[main] ${sig} received, closing http server`);
  clearInterval(rateCleanTimer);
  server.close(() => {
    try { cosmos.close(); } catch {}
    try { db.close(); } catch {}
    process.exit(0);
  });
  setTimeout(() => {
    try { cosmos.close(); } catch {}
    try { db.close(); } catch {}
    process.exit(0);
  }, 5000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

server.listen(PORT, HOST, () => {
  log(`[main] server listening on http://${HOST}:${PORT} db=${DB_PATH} users=${hasUsersTable()} fts5=${hasFtsTable()}`);
  warmRoomAvatars();
  setInterval(warmRoomAvatars, AVATAR_TTL_MS).unref();
});

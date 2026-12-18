// 轻量每日汇总滚存（daily_room_stats）+ 高频弹幕热词提取（零外部依赖，永久留存不随 60 天明细清理删除）
import { attributeGifts } from './spending.mjs';

const STOP_WORDS = new Set([
  '的', '了', '吗', '呢', '吧', '啊', '呀', '哦', '嗯', '哈', '呵', '嘛', '么',
  '我', '你', '他', '她', '它', '们', '这', '那', '是', '在', '有', '不', '就',
  '都', '也', '还', '把', '被', '给', '到', '说', '去', '来', '看', '个', '一',
]);

export function formatYmd(ts) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function dayBoundsMs(dayStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dayStr || '').trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const start = new Date(y, mo - 1, d, 0, 0, 0, 0).getTime();
  const end = new Date(y, mo - 1, d + 1, 0, 0, 0, 0).getTime();
  return { start, end };
}

export function normalizeChatToken(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  // 去掉首尾标点、常见空白及易引起叠压的装饰字符
  s = s.replace(/[\uA980-\uA9DF\u200B-\u200F\uFE0E\uFE0F]/g, '');
  s = s.replace(/[\s~～!！?？.,。，、;；:：'"“”‘’()（）\[\]【】<>《》\-—_+=/\\|]+/g, ' ').trim();
  if (!s) return '';
  // 折叠连续重复字符：如 "哈哈哈哈哈" -> "哈哈", "666666" -> "666", "了了了了了" -> "了了"
  s = s.replace(/(.)\1{2,}/g, (m, ch) => (ch === '6' ? '666' : ch + ch));
  return s;
}

export function extractTopKeywords(messages, topN = 3) {
  if (!Array.isArray(messages) || !messages.length) return [];
  const counts = new Map();
  for (const raw of messages) {
    const norm = normalizeChatToken(raw);
    if (!norm) continue;
    const chars = Array.from(norm);
    if (chars.length === 1 && STOP_WORDS.has(norm)) continue;
    if (chars.length <= 10) {
      const key = norm.toLowerCase();
      const prev = counts.get(key);
      if (prev) prev.count++;
      else counts.set(key, { text: norm, count: 1 });
    } else {
      // 长弹幕切空格短语统计
      for (const part of norm.split(' ')) {
        const pc = Array.from(part);
        if (pc.length < 2 || pc.length > 8) continue;
        const key = part.toLowerCase();
        const prev = counts.get(key);
        if (prev) prev.count++;
        else counts.set(key, { text: part, count: 1 });
      }
    }
  }
  return [...counts.values()]
    .filter((x) => x.count >= 2 && !STOP_WORDS.has(x.text))
    .sort((a, b) => (b.count - a.count) || (b.text.length - a.text.length))
    .slice(0, topN);
}

export function ensureDailyStatsTable(db) {
  db.exec(`
  CREATE TABLE IF NOT EXISTS daily_room_stats (
    day TEXT NOT NULL,
    room_id TEXT NOT NULL,
    revenue_fen INTEGER NOT NULL DEFAULT 0,
    exp_revenue_fen INTEGER NOT NULL DEFAULT 0,
    chats INTEGER NOT NULL DEFAULT 0,
    chat_users INTEGER NOT NULL DEFAULT 0,
    gift_users INTEGER NOT NULL DEFAULT 0,
    active_users INTEGER NOT NULL DEFAULT 0,
    gift_count INTEGER NOT NULL DEFAULT 0,
    peak_online INTEGER NOT NULL DEFAULT 0,
    live_seconds INTEGER NOT NULL DEFAULT 0,
    top_gifter_uid TEXT NOT NULL DEFAULT '',
    top_gifter_fen INTEGER NOT NULL DEFAULT 0,
    top_keyword TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, room_id)
  );
  CREATE INDEX IF NOT EXISTS idx_daily_room_stats_room ON daily_room_stats(room_id, day);
  `);
  const cols = db.prepare('PRAGMA table_info(daily_room_stats)').all();
  if (!cols.some((c) => c.name === 'exp_revenue_fen')) {
    db.exec('ALTER TABLE daily_room_stats ADD COLUMN exp_revenue_fen INTEGER NOT NULL DEFAULT 0');
  }
}

export function getExpFullStartMs(db) {
  try {
    const hasExp = !!db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='exp_samples'").get();
    if (!hasExp) return null;
    const row = db.prepare('SELECT MIN(ts) AS t FROM exp_samples').get();
    const minTs = Number(row && row.t) || 0;
    if (!(minTs > 0)) return null;
    // 取首次采集经验后的下一个东八区 00:00 整点，确保全员 10 房在边界前均已有经验锚点
    const SH = 8 * 3600 * 1000;
    const DAY = 24 * 3600 * 1000;
    const shDay = Math.floor((minTs + SH) / DAY);
    const sameMidnight = shDay * DAY - SH;
    return minTs <= sameMidnight + 60 * 1000 ? sameMidnight : (shDay + 1) * DAY - SH;
  } catch {
    return null;
  }
}

export function computeExpRevenueMap(db, from, to) {
  const out = new Map();
  let hasExp = false;
  try {
    hasExp = !!db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='exp_samples'").get();
  } catch {
    return out;
  }
  if (!hasExp) return out;
  const rows = db.prepare(
    'SELECT room_id, ts, exp FROM exp_samples WHERE ts >= ? AND ts < ? ORDER BY room_id, ts ASC, id ASC'
  ).all(from, to);
  if (!rows.length) return out;

  const anchorStmt = db.prepare(
    'SELECT exp FROM exp_samples WHERE room_id = ? AND ts < ? ORDER BY ts DESC, id DESC LIMIT 1'
  );
  const byRoom = new Map();
  for (const r of rows) {
    const rid = String(r.room_id);
    if (!byRoom.has(rid)) byRoom.set(rid, []);
    byRoom.get(rid).push(Number(r.exp) || 0);
  }
  for (const [rid, exps] of byRoom.entries()) {
    const anchor = anchorStmt.get(rid, from);
    const hasAnchor = !!(anchor && Number(anchor.exp) > 0);
    let prev = hasAnchor ? Number(anchor.exp) : null;
    let deltaExp = 0;
    let points = hasAnchor ? 1 : 0;
    for (const cur of exps) {
      if (!(cur > 0)) continue;
      points++;
      if (prev != null && cur > prev) {
        deltaExp += (cur - prev);
      }
      prev = cur;
    }
    if (points >= 2) {
      out.set(rid, { expRevenueFen: deltaExp * 10, latestExp: prev || 0, points, hasAnchor });
    }
  }
  return out;
}

export function rollupDay(db, dayStr) {
  const bounds = dayBoundsMs(dayStr);
  if (!bounds) return 0;
  const { start: from, end: to } = bounds;
  const now = Date.now();
  const liveTo = Math.min(to, now);
  const rooms = db.prepare('SELECT room_id FROM rooms').all().map((r) => String(r.room_id));
  if (!rooms.length) return 0;

  const chatMap = new Map(
    db.prepare(
      `SELECT room_id, COUNT(*) AS c,
              COUNT(DISTINCT CASE WHEN uid IS NOT NULL AND uid <> '' THEN uid END) AS u
       FROM chats WHERE ts >= ? AND ts < ? GROUP BY room_id`
    ).all(from, to).map((r) => [String(r.room_id), r])
  );
  const giftMap = new Map(
    db.prepare(
      `SELECT room_id, COUNT(*) AS c,
              COUNT(DISTINCT CASE WHEN uid IS NOT NULL AND uid <> '' THEN uid END) AS u,
              COALESCE(SUM(amount_fen), 0) AS fen
       FROM gifts WHERE ts >= ? AND ts < ? GROUP BY room_id`
    ).all(from, to).map((r) => [String(r.room_id), r])
  );
  // 用实际产出修正门票+奖品双算（同时推导各房按真实产出的榜一大哥）
  const giftCols = db.prepare('PRAGMA table_info(gifts)').all();
  const hasPayId = giftCols.some((c) => c.name === 'pay_id');
  const paidGiftRows = db.prepare(
    `SELECT id, ts, room_id, uid, item_id, item_name, count, amount_fen${hasPayId ? ', pay_id' : ''} FROM gifts WHERE ts >= ? AND ts < ? AND amount_fen > 0`
  ).all(from, to);
  const attributed = attributeGifts(paidGiftRows);
  const outputByRoom = new Map();
  const userOutByRoom = new Map();
  for (const a of attributed) {
    if (a.outputFen <= 0) continue;
    const rid = String(a.row.room_id);
    outputByRoom.set(rid, (outputByRoom.get(rid) || 0) + a.outputFen);
    const uid = String(a.row.uid || '').trim();
    if (uid) {
      let um = userOutByRoom.get(rid);
      if (!um) { um = new Map(); userOutByRoom.set(rid, um); }
      um.set(uid, (um.get(uid) || 0) + a.outputFen);
    }
  }
  for (const [rid, gf] of giftMap.entries()) {
    gf.fen = outputByRoom.get(rid) || 0;
  }
  const activeMap = new Map(
    db.prepare(
      `SELECT room_id, COUNT(DISTINCT uid) AS u FROM (
         SELECT room_id, uid FROM chats WHERE ts >= ? AND ts < ? AND uid IS NOT NULL AND uid <> ''
         UNION
         SELECT room_id, uid FROM gifts WHERE ts >= ? AND ts < ? AND uid IS NOT NULL AND uid <> ''
       ) GROUP BY room_id`
    ).all(from, to, from, to).map((r) => [String(r.room_id), r])
  );
  const peakMap = new Map(
    db.prepare(
      `SELECT room_id, MAX(online) AS p FROM online_samples WHERE ts >= ? AND ts < ? GROUP BY room_id`
    ).all(from, to).map((r) => [String(r.room_id), r])
  );
  const liveMap = new Map(
    db.prepare(
      `SELECT room_id, SUM(MAX(0, MIN(COALESCE(end_ts, ?), ?) - MAX(start_ts, ?))) AS sec
       FROM live_sessions
       WHERE start_ts < ? AND (end_ts IS NULL OR end_ts > ?)
       GROUP BY room_id`
    ).all(liveTo, liveTo, from, liveTo, from).map((r) => [String(r.room_id), r])
  );

  const expMap = computeExpRevenueMap(db, from, to);

  const sampleChatsStmt = db.prepare(
    `SELECT content FROM chats WHERE room_id = ? AND ts >= ? AND ts < ? ORDER BY id DESC LIMIT 3000`
  );
  const upsertStmt = db.prepare(`
    INSERT INTO daily_room_stats(
      day, room_id, revenue_fen, exp_revenue_fen, chats, chat_users, gift_users, active_users,
      gift_count, peak_online, live_seconds, top_gifter_uid, top_gifter_fen, top_keyword, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(day, room_id) DO UPDATE SET
      revenue_fen = excluded.revenue_fen,
      exp_revenue_fen = excluded.exp_revenue_fen,
      chats = excluded.chats,
      chat_users = excluded.chat_users,
      gift_users = excluded.gift_users,
      active_users = excluded.active_users,
      gift_count = excluded.gift_count,
      peak_online = excluded.peak_online,
      live_seconds = excluded.live_seconds,
      top_gifter_uid = excluded.top_gifter_uid,
      top_gifter_fen = excluded.top_gifter_fen,
      top_keyword = excluded.top_keyword,
      updated_at = excluded.updated_at
  `);

  let written = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const rid of rooms) {
      const ch = chatMap.get(rid);
      const gf = giftMap.get(rid);
      const ac = activeMap.get(rid);
      const pk = peakMap.get(rid);
      const lv = liveMap.get(rid);
      const ex = expMap.get(rid);
      const chatsCnt = Number(ch && ch.c) || 0;
      const giftCnt = Number(gf && gf.c) || 0;
      const liveSec = Math.max(0, Math.round((Number(lv && lv.sec) || 0) / 1000));
      const peakOn = Number(pk && pk.p) || 0;
      if (!chatsCnt && !giftCnt && !liveSec && !peakOn) continue;

      let topGifterUid = '';
      let topGifterFen = 0;
      const roomUsers = userOutByRoom.get(rid);
      if (roomUsers) {
        for (const [u, f] of roomUsers.entries()) {
          if (f > topGifterFen) { topGifterFen = f; topGifterUid = u; }
        }
      }
      const msgs = chatsCnt > 0 ? sampleChatsStmt.all(rid, from, to).map((x) => x.content) : [];
      const kws = extractTopKeywords(msgs, 1);
      const topKw = kws.length ? kws[0].text : '';

      upsertStmt.run(
        dayStr,
        rid,
        Number(gf && gf.fen) || 0,
        Number(ex && ex.expRevenueFen) || 0,
        chatsCnt,
        Number(ch && ch.u) || 0,
        Number(gf && gf.u) || 0,
        Number(ac && ac.u) || 0,
        giftCnt,
        peakOn,
        liveSec,
        topGifterUid,
        topGifterFen,
        topKw,
        now
      );
      written++;
    }
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch {}
    throw e;
  }
  return written;
}

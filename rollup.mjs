import { AnalysisBusy } from './analysis-control.mjs';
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

export const VERIFICATION_CHAT_SQL_REGEX = '^\\s*牛牛(?:(?:认证|改密)\\s*[0-9]{4,6}(?:[^0-9]|$)|(?:暗号|回家)[\\s：:，,、\\-—]*[一-龥]{2}\\s*[一-龥]{2}\\s*[一-龥]{2})';
export const VERIFICATION_CHAT_RE = /^\s*牛牛(?:(?:认证|改密)\s*\d{4,6}(?:[^0-9]|$)|(?:暗号|回家)[\s：:，,、\-—]*[\u4e00-\u9fa5]{2}\s*[\u4e00-\u9fa5]{2}\s*[\u4e00-\u9fa5]{2})/;

export function isVerificationChat(content) {
  return VERIFICATION_CHAT_RE.test(String(content ?? ''));
}

export function extractTopKeywords(messages, topN = 3) {
  if (!Array.isArray(messages) || !messages.length) return [];
  const counts = new Map();
  for (const raw of messages) {
    if (isVerificationChat(raw)) continue;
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

export async function ensureDailyStatsTable() {
  // 表与索引已由 db.mjs initPgSchema() 统一创建
}

export async function getExpFullStartMs(db) {
  try {
    const row = await db.qGet('SELECT MIN(ts) AS t FROM exp_samples');
    const minTs = Number(row && row.t) || 0;
    if (!(minTs > 0)) return null;
    // 取首次采集经验后的下一个东八区 00:00 整点，确保全员 10 房在边界前均已有经验锚点
    const SH = 8 * 3600 * 1000;
    const DAY = 24 * 3600 * 1000;
    const shDay = Math.floor((minTs + SH) / DAY);
    const sameMidnight = shDay * DAY - SH;
    return minTs <= sameMidnight + 60 * 1000 ? sameMidnight : (shDay + 1) * DAY - SH;
  } catch (err) {
    if (err instanceof AnalysisBusy) throw err;
    return null;
  }
}

export async function computeExpRevenueMap(db, from, to) {
  const out = new Map();
  const rows = await db.qAll(
    'SELECT room_id, ts, exp FROM exp_samples WHERE ts >= ? AND ts < ? ORDER BY room_id, ts ASC, id ASC',
    from, to
  );
  if (!rows.length) return out;

  // 一次批量查出各房间在 from 之前的最后一条经验锚点（PostgreSQL DISTINCT ON）
  const anchors = await db.qAll(
    'SELECT DISTINCT ON (room_id) room_id, exp FROM exp_samples WHERE ts < ? ORDER BY room_id, ts DESC, id DESC',
    from
  );
  const anchorMap = new Map(anchors.map((a) => [String(a.room_id), Number(a.exp) || 0]));

  const byRoom = new Map();
  for (const r of rows) {
    const rid = String(r.room_id);
    if (!byRoom.has(rid)) byRoom.set(rid, []);
    byRoom.get(rid).push(Number(r.exp) || 0);
  }
  for (const [rid, exps] of byRoom.entries()) {
    const anchorVal = anchorMap.get(rid) || 0;
    const hasAnchor = anchorVal > 0;
    let prev = hasAnchor ? anchorVal : null;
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

// Each (room, UID) contributes once to active users, regardless of event count.
// Blank and NULL IDs contribute events, but never people.
export const audienceSql = `/* room-audience */
  SELECT room_id, SUM(chats)::bigint AS c, SUM(gifts)::bigint AS gift_count,
         COUNT(uid) FILTER (WHERE chats > 0) AS u,
         COUNT(uid) FILTER (WHERE gifts > 0) AS gift_users,
         COUNT(uid) AS active_users
  FROM (
    SELECT room_id, NULLIF(uid,'') AS uid,
           COUNT(*) FILTER (WHERE chat) AS chats,
           COUNT(*) FILTER (WHERE NOT chat) AS gifts
    FROM (
      SELECT room_id, uid, true AS chat FROM chats
        WHERE ts >= ? AND ts < ? AND is_verify = 0
      UNION ALL
      SELECT room_id, uid, false AS chat FROM gifts WHERE ts >= ? AND ts < ?
    ) events
    GROUP BY room_id, NULLIF(uid,'')
  ) people GROUP BY room_id`;

export async function roomAudience(db, from, to) {
  const rows = await db.qAll(audienceSql, from, to, from, to);
  const chatMap = new Map(), giftMap = new Map(), activeMap = new Map();
  for (const row of rows) {
    const id = String(row.room_id);
    if (row.c) chatMap.set(id, { room_id:id, c:row.c, u:row.u });
    if (row.gift_count) giftMap.set(id, { room_id:id, c:row.gift_count, u:row.gift_users });
    activeMap.set(id, { room_id:id, u:row.active_users });
  }
  return { chatMap, giftMap, activeMap };
}

export async function highlightSamples(db, events) {
  const samples = events.map(() => []);
  for (let offset = 0; offset < events.length; offset += 20) {
    const batch = events.slice(offset, offset + 20);
    const rows = await db.qAll(`
      SELECT w.n, c.content
      FROM unnest(?::text[], ?::bigint[]) WITH ORDINALITY AS w(room_id, ts, n)
      CROSS JOIN LATERAL (
        SELECT id, content FROM chats
        WHERE room_id = w.room_id AND ts BETWEEN w.ts - 60000 AND w.ts + 60000
          AND is_verify = 0
        ORDER BY id LIMIT 450
      ) c
      ORDER BY w.n, c.id`, batch.map(e => e.room_id), batch.map(e => e.ts));
    for (const row of rows) samples[offset + Number(row.n) - 1].push(String(row.content ?? ''));
  }
  return samples;
}

export async function rollupDay(db, dayStr) {
  const bounds = dayBoundsMs(dayStr);
  if (!bounds) return 0;
  const { start: from, end: to } = bounds;
  const now = Date.now();
  const liveTo = Math.min(to, now);
  const rooms = (await db.qAll('SELECT room_id FROM rooms')).map((r) => String(r.room_id));
  if (!rooms.length) return 0;

  const [{ chatMap, giftMap, activeMap }, paidGiftRows, peakRows, liveRows, expMap] = await Promise.all([
    roomAudience(db, from, to),
    db.qAll(
      `SELECT id, ts, room_id, uid, item_id, item_name, count, amount_fen, pay_id
       FROM gifts WHERE ts >= ? AND ts < ? AND amount_fen > 0`,
      from, to
    ),
    db.qAll(
      `SELECT room_id, MAX(online) AS p FROM online_samples WHERE ts >= ? AND ts < ? GROUP BY room_id`,
      from, to
    ),
    db.qAll(
      `SELECT room_id, SUM(GREATEST(0, LEAST(COALESCE(end_ts, ?), ?) - GREATEST(start_ts, ?))) AS sec
       FROM live_sessions
       WHERE start_ts < ? AND (end_ts IS NULL OR end_ts > ?)
       GROUP BY room_id`,
      liveTo, liveTo, from, liveTo, from
    ),
    computeExpRevenueMap(db, from, to),
  ]);

  const peakMap = new Map(peakRows.map((r) => [String(r.room_id), r]));
  const liveMap = new Map(liveRows.map((r) => [String(r.room_id), r]));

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

  let written = 0;
  await db.withTx(async (tx) => {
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
      const msgs = chatsCnt > 0
        ? (await tx.qAll(
            `SELECT content FROM chats WHERE room_id = ? AND ts >= ? AND ts < ? AND is_verify = 0 ORDER BY ts DESC LIMIT 3000`,
            rid, from, to
          )).map((x) => x.content)
        : [];
      const kws = extractTopKeywords(msgs, 1);
      const topKw = kws.length ? kws[0].text : '';

      await tx.qRun(
        `INSERT INTO daily_room_stats(
           day, room_id, revenue_fen, exp_revenue_fen, chats, chat_users, gift_users, active_users,
           gift_count, peak_online, live_seconds, top_gifter_uid, top_gifter_fen, top_keyword, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(day, room_id) DO UPDATE SET
           revenue_fen = EXCLUDED.revenue_fen,
           exp_revenue_fen = EXCLUDED.exp_revenue_fen,
           chats = EXCLUDED.chats,
           chat_users = EXCLUDED.chat_users,
           gift_users = EXCLUDED.gift_users,
           active_users = EXCLUDED.active_users,
           gift_count = EXCLUDED.gift_count,
           peak_online = EXCLUDED.peak_online,
           live_seconds = EXCLUDED.live_seconds,
           top_gifter_uid = EXCLUDED.top_gifter_uid,
           top_gifter_fen = EXCLUDED.top_gifter_fen,
           top_keyword = EXCLUDED.top_keyword,
           updated_at = EXCLUDED.updated_at`,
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
  });
  return written;
}

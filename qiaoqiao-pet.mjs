// 乔乔猫会员存档。所有时间按北京时间结算，客户端只提交操作。
const hour = 3600000;
const dayMs = 24 * hour;
const shift = 8 * hour;
const dayIndex = (t) => Math.floor((t + shift) / dayMs);
const day = (t) => new Date(t + shift).toISOString().slice(0, 10);
const thresholds = [0, 3, 12, 24, 45, 75, 108, 150, 210, 270];
const unlock = {
  hat: [1, 1, 1, 2, 4, 8],
  eyes: [1, 1, 1, 3, 9],
  neck: [1, 1, 1, 5],
  fur: [1, 1, 1, 2, 6, 7, 10],
};
const rewards = { clip: 3, dy: 3, note: 2, submit: 2 };
const isWatch = (task) => task === 'clip' || task === 'dy';
const integer = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max;
function requirePet(ok, message, status = 400) {
  if (!ok) throw Object.assign(new Error(message), { petStatus: status });
}
function fresh(now) {
  return {
    xp: 0,
    food: 3,
    days: 0,
    began: 0,
    done: {},
    counts: { feed: 0, pat: 0, play: 0 },
    hunger: 65,
    joy: 68,
    last: now,
    date: day(now),
    outfit: { hat: 0, eyes: 0, neck: 0, fur: 0 },
    started: {},
  };
}
function anniversary(t) {
  const d = new Date(t + shift),
    date = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + 3);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(date, last));
  return d.getTime() - shift;
}
function level(s, now) {
  const n = thresholds.filter((x) => s.xp >= x).length;
  return n === 10 && (!s.began || s.days < 90 || now < anniversary(s.began)) ? 9 : n;
}
function advance(s, now) {
  if (s.date !== day(now)) {
    s.date = day(now);
    s.counts = fresh(now).counts;
    s.done = {};
  }
  const hours = Math.floor((now - s.last) / hour);
  if (hours > 0) {
    s.hunger = Math.max(10, s.hunger - 4 * hours);
    s.joy = Math.max(10, s.joy - 3 * hours);
    s.last += hours * hour;
  }
}
function result(id, s, revision, now, earned = 0) {
  const { started, ...state } = s;
  return {
    memberId: id,
    revision,
    state,
    level: level(s, now),
    unlockDate: s.began ? day(anniversary(s.began)) : '',
    earned,
  };
}
function wearable(s, slot, index, now) {
  return (
    Object.hasOwn(unlock, slot) &&
    integer(index, 0, unlock[slot].length - 1) &&
    unlock[slot][index] <= level(s, now)
  );
}
// 仅空存档允许一次导入。旧版无签名，按本地版最早上线日、喂养天数、每日收支约束可继承的数值。
function importLegacy(old, now) {
  requirePet(old && typeof old === 'object' && !Array.isArray(old), '未找到本地存档');
  const s = fresh(now);
  const firstDay = Date.parse('2026-12-19T00:00:00+08:00');
  const available = Math.max(1, dayIndex(now) - dayIndex(firstDay) + 1);
  const today = s.date.split('-').map(Number).join('-');
  const sameDay = old.date === today || old.date === s.date;
  if (sameDay) {
    for (const task of Object.keys(rewards)) if (old.done?.[task] === true) s.done[task] = true;
    for (const k of Object.keys(s.counts)) if (integer(old.counts?.[k], 0, 3)) s.counts[k] = old.counts[k];
  }
  if (old.food !== undefined) {
    const { days, xp, food, began } = old;
    const meals = s.counts.feed;
    const previousDays = days - (meals ? 1 : 0);
    const maxIncome = (available - 1) * 10 + Object.keys(s.done).reduce((sum, k) => sum + rewards[k], 0);
    requirePet(
      integer(days, 0, available) &&
        integer(xp, 0, 270) &&
        integer(food, 0, 3 + maxIncome - xp) &&
        (days === 0
          ? began === 0
          : integer(began, firstDay, now) && days <= dayIndex(now) - dayIndex(began) + 1) &&
        previousDays >= 0 &&
        previousDays < available &&
        xp >= Math.min(270, previousDays + meals) &&
        xp <= 3 * previousDays + meals,
      '本地存档日期或收支异常，未覆盖云端进度。',
    );
    Object.assign(s, { days, xp, food, began });
  } else s.counts.feed = 0;
  for (const k of ['hunger', 'joy']) if (integer(old[k], 10, 100)) s[k] = old[k];
  for (const slot of Object.keys(unlock)) {
    const index = old.outfit?.[slot];
    if (wearable(s, slot, index, now)) s.outfit[slot] = index;
  }
  return s;
}
function credit(s, task) {
  if (s.done[task]) return 0;
  s.done[task] = true;
  s.food += rewards[task];
  return rewards[task];
}
function care(s, k, now) {
  if (k === 'feed') {
    requirePet(s.counts.feed < 3, '今天已经喂满 3 次啦。', 409);
    requirePet(s.food > 0, '虎粮用完啦，去赚虎粮吧。', 409);
    if (!s.began) s.began = now;
    if (!s.counts.feed) s.days++;
    s.food--;
    s.xp = Math.min(270, s.xp + 1);
  }
  s.counts[k] = Math.min(s.counts[k] + 1, 3);
  s.hunger = Math.max(10, Math.min(100, s.hunger + (k === 'feed' ? 22 : k === 'play' ? -4 : 0)));
  s.joy = Math.min(100, s.joy + (k === 'feed' ? 4 : k === 'play' ? 18 : 9));
}
export async function readPet(db, id) {
  const row = await db.qGet('SELECT state,revision FROM qiaoqiao_pets WHERE member_id=?', id);
  const now = Date.now(),
    s = row?.state ?? fresh(now);
  advance(s, now);
  return result(id, s, row?.revision ?? 0, now);
}
// 必须在同一事务内调用。首次并发创建也走同一把行锁。
async function mutate(tx, id, body, submission) {
  await tx.qRun('INSERT INTO qiaoqiao_pets(member_id) VALUES (?) ON CONFLICT DO NOTHING', id);
  const row = await tx.qGet('SELECT state,revision FROM qiaoqiao_pets WHERE member_id=? FOR UPDATE', id);
  const now = Date.now();
  let s = row.state ?? fresh(now),
    earned = 0;
  advance(s, now);
  if (submission) earned = credit(s, submission);
  else {
    const { action, task, slot, index } = body;
    switch (action) {
      case 'create':
      case 'import':
        requirePet(!row.revision, '已有云端存档，已保留云端进度。', 409);
        if (action === 'import') s = importLegacy(body.legacy, now);
        break;
      case 'pat':
      case 'play':
      case 'feed':
        care(s, action, now);
        break;
      case 'wear':
        requirePet(typeof slot === 'string' && wearable(s, slot, index, now), '装扮不存在或还未解锁。');
        s.outfit[slot] = index;
        break;
      case 'begin':
      case 'finish':
        requirePet(isWatch(task), '请选择切片或抖音任务。');
        if (s.done[task]) break;
        if (action === 'begin') {
          s.started[task] = now;
        } else {
          const elapsed = now - s.started[task];
          requirePet(
            elapsed >= 10000 && elapsed <= 2 * hour,
            '请从本站重新打开作品，观看满 10 秒后返回。',
            409,
          );
          delete s.started[task];
          earned = credit(s, task);
        }
        break;
      default:
        requirePet(false, '无效的养成操作');
    }
  }
  const saved = await tx.qGet(
    'UPDATE qiaoqiao_pets SET state=?::jsonb, revision=revision+1, updated_at=? WHERE member_id=? RETURNING revision',
    JSON.stringify(s),
    now,
    id,
  );
  return result(id, s, saved.revision, now, earned);
}
export function actOnPet(db, id, body) {
  requirePet(body?.memberId === id, '登录账号已变化，请刷新小窝。', 409);
  return db.withTx((tx) => mutate(tx, id, body, null));
}
// 只有真实投稿写入后才发粮，投稿与发粮在同一事务提交。其他主播和游客仍按原路径写入。
export function insertSubmission(db, slug, memberId, task, sql, ...params) {
  if (slug !== 'qiaoqiao' || !memberId) return db.qRun(sql, ...params);
  return db.withTx(async (tx) => {
    const info = await tx.qRun(sql, ...params);
    await mutate(tx, memberId, null, task);
    return info;
  });
}

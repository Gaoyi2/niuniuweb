// 只在独立测试库运行。使用临时 schema、真实会员会话和真实的 HTTP 处理函数，不调用外站。
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { actOnPet, readPet } from '../qiaoqiao-pet.mjs';

const connectionString = process.env.QIAO_TEST_DATABASE_URL;
test('乔乔猫 · 跨设备养成', { skip: !connectionString }, async (t) => {
  const { createDbPool, initPgSchema } = await import('../db.mjs');
  const { createCosmosService } = await import('../cosmos.mjs');
  const base = createDbPool({ connectionString });
  const schema = 'pet_' + randomBytes(8).toString('hex');
  await base.pool.query('CREATE SCHEMA ' + schema);
  const url = new URL(connectionString);
  url.searchParams.set('options', '-c search_path=' + schema + ',public');
  const db = createDbPool({ connectionString: url.href });
  const dataDir = await mkdtemp(path.join(tmpdir(), 'qiaoqiao-'));
  let service, server;
  t.after(async () => {
    if (server?.listening) await new Promise((resolve) => server.close(resolve));
    service?.close();
    await db.pool.end();
    await base.pool.query('DROP SCHEMA ' + schema + ' CASCADE');
    await base.pool.end();
    await rm(dataDir, { recursive: true, force: true });
  });
  await initPgSchema(db);
  await initPgSchema(db);
  service = await createCosmosService({
    db,
    dataDir,
    log: () => {},
    checkRateLimit: () => true,
    getClientIp: () => '127.0.0.1',
    getLiveOverviewToday: () => [],
  });
  const account = async (name) =>
    (
      await db.qGet(
        "INSERT INTO member_users(username,username_lower,password_hash,created_at) VALUES (?,?,'unused',?) RETURNING id",
        name,
        name,
        Date.now(),
      )
    ).id;
  const a = await account('alpha'),
    b = await account('beta');
  const session = async (id) => {
    const token = randomBytes(24).toString('hex');
    await db.qRun(
      'INSERT INTO member_sessions(token,member_id,expires_at,created_at) VALUES (?,?,?,?)',
      token,
      id,
      Date.now() + 600000,
      Date.now(),
    );
    return token;
  };
  const phone = await session(a),
    desktop = await session(a),
    other = await session(b);
  const endpoint = '/api/member/qiaoqiao-pet';
  server = createServer(async (req, res) => {
    const url = new URL(req.url, baseUrl);
    const handled = await service.handleRequest(req, res, url, url.pathname, (response, status, data) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(data));
    });
    if (!handled) res.writeHead(404).end('{}');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = 'http://127.0.0.1:' + server.address().port;
  async function request(token, body, pathname = endpoint, origin = baseUrl) {
    const response = await fetch(baseUrl + pathname, {
      method: body ? 'POST' : 'GET',
      headers: { origin, cookie: 'nn_member_sid=' + token, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(5000),
    });
    if (pathname === endpoint && response.ok) assert.match(response.headers.get('cache-control'), /no-store/);
    return { ...(await response.json()), status: response.status };
  }
  const action = (token, action, extra = {}) => request(token, { memberId: a, action, ...extra });
  await t.test('登录、同源、账号隔离，禁止伪造奖励和越级装扮', async () => {
    assert.equal((await request('')).status, 401);
    assert.equal(
      (await request(phone, { memberId: a, action: 'feed' }, endpoint, 'http://other.example')).status,
      403,
    );
    assert.equal((await action(other, 'feed')).status, 409);
    assert.equal((await action(phone, 'finish', { task: 'note' })).status, 400);
    assert.equal((await action(phone, 'wear', { slot: 'fur', index: 6 })).status, 400);
    assert.equal((await request(phone)).revision, 0);
    assert.equal((await request(other)).state.food, 3);
  });
  await t.test('手机喂养、电脑换装，重新登录保留进度，注销账号才清理存档', async () => {
    const id = await account('crossdevice');
    const mobile = await session(id),
      pc = await session(id);
    const fed = await request(mobile, { memberId: id, action: 'feed' });
    assert.equal(fed.status, 200);
    const seen = await request(pc);
    assert.deepEqual([seen.state.food, seen.state.xp, seen.state.days], [2, 1, 1]);
    const worn = await request(pc, { memberId: id, action: 'wear', slot: 'eyes', index: 1 });
    assert.equal(worn.revision, fed.revision + 1);
    assert.deepEqual((await request(mobile)).state, worn.state);
    await db.qRun('DELETE FROM member_sessions WHERE token=?', mobile);
    assert.equal((await request(mobile)).status, 401);
    assert.deepEqual((await request(await session(id))).state, worn.state);
    await db.qRun('DELETE FROM member_users WHERE id=?', id);
    assert.equal((await request(pc)).status, 401);
    assert.equal(await db.qGet('SELECT 1 FROM qiaoqiao_pets WHERE member_id=?', id), undefined);
  });
  await t.test('两端并发创建，只继承一次，不覆盖非空存档', async () => {
    const legacy = { food: 3, xp: 0, days: 0, began: 0, outfit: { hat: 1 } };
    assert.equal((await action(phone, 'import', { legacy: { ...legacy, xp: 270, days: 90 } })).status, 400);
    const race = await Promise.all([phone, desktop].map((token) => action(token, 'import', { legacy })));
    assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
    assert.equal((await request(desktop)).state.outfit.hat, 1);
    assert.equal((await action(desktop, 'wear', { slot: 'hat', index: 2 })).status, 200);
    assert.equal((await request(phone)).state.outfit.hat, 2);
  });
  await t.test('并发喂食不超过 3 次，不能指定余额', async () => {
    const race = await Promise.all(
      Array.from({ length: 8 }, (_, i) => action(i % 2 ? phone : desktop, 'feed', { food: 500, xp: 200 })),
    );
    assert.equal(race.filter((x) => x.status === 200).length, 3);
    const { state, level } = await request(desktop);
    assert.deepEqual([state.food, state.xp, state.days, level], [0, 3, 1, 2]);
    assert.equal((await request(other)).state.xp, 0);
  });
  await t.test('站内投稿成功才发粮，同日不重复，其他主播不计', async () => {
    const wall = '/api/cosmos/submit/wall';
    const msg = { star_slug: 'qiaoqiao', nick: 'test', content: '测试便签' };
    assert.equal((await request(phone, { ...msg, content: '' }, wall)).status, 400);
    await request(phone, { ...msg, star_slug: 'dank1ng' }, wall);
    assert.equal((await request(phone)).state.food, 0);
    for (const session of [phone, desktop]) assert.equal((await request(session, msg, wall)).status, 201);
    assert.equal((await request(desktop)).state.food, 2);
    await request(
      desktop,
      { star_slug: 'qiaoqiao', title: '测试', url: 'https://www.bilibili.com/video/BV1234567890' },
      '/api/cosmos/submit/clip',
    );
    assert.equal((await request(phone)).state.food, 4);
  });
  await t.test('保留有效的旧存档，包括当日已经领取的虎粮和喂养次数', async () => {
    const id = await account('legacy');
    const originalNow = Date.now;
    const now = Date.parse('2027-01-10T12:00:00+08:00');
    Date.now = () => now;
    try {
      const legacy = {
        date: '2027-1-10',
        began: now - 2 * 86400000,
        days: 3,
        xp: 9,
        food: 3,
        done: { clip: true },
        counts: { feed: 3 },
        outfit: { hat: 3 },
      };
      const saved = await actOnPet(db, id, { memberId: id, action: 'import', legacy });
      assert.deepEqual(
        [saved.state.days, saved.state.xp, saved.state.food, saved.state.outfit.hat, saved.level],
        [3, 9, 3, 3, 2],
      );
      assert.equal((await actOnPet(db, id, { memberId: id, action: 'finish', task: 'clip' })).earned, 0);
      await assert.rejects(actOnPet(db, id, { memberId: id, action: 'feed' }), { petStatus: 409 });
    } finally {
      Date.now = originalNow;
    }
  });
  await t.test('服务器计时与重复领取', async () => {
    await action(phone, 'begin', { task: 'dy' });
    assert.equal((await action(phone, 'finish', { task: 'dy' })).status, 409);
    await db.qRun(
      "UPDATE qiaoqiao_pets SET state=jsonb_set(state,'{started,dy}',to_jsonb(?::bigint)) WHERE member_id=?",
      Date.now() - 11000,
      a,
    );
    const race = await Promise.all([phone, desktop].map((token) => action(token, 'finish', { task: 'dy' })));
    assert.equal(
      race.reduce((n, r) => n + r.earned, 0),
      3,
    );
    assert.equal((await request(phone)).state.food, 7);
  });
  await t.test('北京时间零点刷新，满级同时校验成长值、喂养天数与三个月', async () => {
    const originalNow = Date.now;
    let now = Date.parse('2028-01-31T12:00:00+08:00');
    Date.now = () => now;
    try {
      const act = (action, extra = {}) => actOnPet(db, b, { memberId: b, action, ...extra });
      for (let i = 0; i < 90; i++) {
        if (i > 0) {
          await act('begin', { task: 'clip' });
          now += 11000;
          await act('finish', { task: 'clip' });
        }
        for (let j = 0; j < 3; j++) await act('feed');
        if (i === 0) {
          now = Date.parse('2028-01-31T23:59:59+08:00');
          assert.equal((await readPet(db, b)).state.counts.feed, 3);
          now += 1000;
          assert.equal((await readPet(db, b)).state.counts.feed, 0);
        } else now += 86400000;
      }
      now = Date.parse('2028-04-30T11:59:59+08:00');
      const locked = await readPet(db, b);
      assert.deepEqual([locked.level, locked.state.xp, locked.state.days], [9, 270, 90]);
      now += 1000;
      assert.equal((await readPet(db, b)).level, 10);
      assert.equal((await act('wear', { slot: 'fur', index: 6 })).state.outfit.fur, 6);
    } finally {
      Date.now = originalNow;
    }
  });
});

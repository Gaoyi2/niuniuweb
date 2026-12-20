import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const [cosmos, schema, walletPage, adminPage, adminScript] = await Promise.all([
  readFile(new URL('../cosmos.mjs', import.meta.url), 'utf8'),
  readFile(new URL('../db.mjs', import.meta.url), 'utf8'),
  readFile(new URL('../public/wallet.html', import.meta.url), 'utf8'),
  readFile(new URL('../public/coin-admin.html', import.meta.url), 'utf8'),
  readFile(new URL('../public/assets/admin-coins.js', import.meta.url), 'utf8'),
]);

test('coin leaderboard only exposes members who opted into public or masked display', () => {
  assert.match(cosmos, /leaderboard_visibility IN \('public', 'masked'\)/);
  assert.match(cosmos, /r\.leaderboard_visibility === 'public'/);
  assert.ok(cosmos.includes("checkRateLimit(ip, 'coin_leaderboard', 60, 60 * 1000)"));
  assert.match(cosmos, /\+ '\*\*\*'/);
});

test('admin coin operations are super-admin only and bounded', () => {
  assert.match(cosmos, /pathname === '\/api\/admin\/coins\/overview'/);
  assert.match(cosmos, /pathname === '\/api\/admin\/coins\/adjust'/);
  assert.match(cosmos, /admin\.role !== 'super_admin'/);
  assert.match(cosmos, /Math\.abs\(delta\) > 100000/);
  assert.match(cosmos, /after < 0/);
  assert.ok(cosmos.includes("INSERT INTO audit_logs"));
});

test('admin coin adjustment serializes wallet and checks idempotency before writing', () => {
  const lockAt = cosmos.indexOf("SELECT balance FROM member_wallets WHERE member_id = ? FOR UPDATE", cosmos.indexOf("admin-adjust:"));
  const duplicateAt = cosmos.indexOf("SELECT id FROM member_wallet_transactions", cosmos.indexOf("admin-adjust:"));
  const auditAt = cosmos.indexOf("INSERT INTO audit_logs", cosmos.indexOf("admin-adjust:"));
  assert.ok(auditAt > duplicateAt);
  assert.ok(lockAt > 0 && duplicateAt > lockAt);
  assert.ok(cosmos.includes("const before = Number(wallet && wallet.balance) || 0;"));
  assert.ok(cosmos.includes("if (duplicate) return { duplicate: true, balance: before }"));
  assert.match(schema, /UNIQUE \(member_id, reference_key\)/);
});

test('member wallet and store pages expose the new leaderboard and admin workflow', () => {
  assert.match(walletPage, /id="coinLeaderboard"/);
  assert.match(adminPage, /id="adjustBtn"/);
  assert.match(adminScript, /crypto\.randomUUID\(\)/);
  assert.match(adminScript, /\/api\/admin\/coins\/adjust/);
});

test('server and coin frontend scripts pass Node syntax checks', () => {
  const files = [
    fileURLToPath(new URL('../server.mjs', import.meta.url)),
    fileURLToPath(new URL('../cosmos.mjs', import.meta.url)),
    fileURLToPath(new URL('../public/assets/member-ui.js', import.meta.url)),
    fileURLToPath(new URL('../public/assets/wallet.js', import.meta.url)),
    fileURLToPath(new URL('../public/assets/admin-coins.js', import.meta.url)),
  ];
  for (const file of files) execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
});

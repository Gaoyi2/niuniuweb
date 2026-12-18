#!/usr/bin/env node
/**
 * 牛牛宇宙 · 粉丝共建 10 秒本地预览工具（零依赖 / 无需本地数据库与虎牙采集）
 *
 * 用法：
 *   node dev-preview.mjs
 *   PORT=3000 API_ORIGIN=https://nncm.top node dev-preview.mjs
 *
 * 效果：
 *   - 本地所有 stars/<slug>/ 与 public/ 的修改实时生效（无缓存，改完直接刷新浏览器即可）
 *   - /api/* 与 /uploads/* 自动反向代理到线上只读接口（默认 https://nncm.top），立享真实数据、B站切片与写真图库
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const STARS_DIR = path.join(__dirname, 'stars');
const PORT = Number(process.env.PORT) || 3000;
const API_ORIGIN = String(process.env.API_ORIGIN || 'https://nncm.top').replace(/\/+$/, '');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

function safeJoin(base, rel) {
  const clean = String(rel || '').replace(/^\/+/, '');
  if (!clean || clean.includes('..') || clean.includes('\\')) return null;
  const full = path.resolve(base, clean);
  return full.startsWith(base + path.sep) ? full : null;
}

function sendLocalFile(res, filePath, replaceTokens = false) {
  if (!filePath || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  if (replaceTokens && ext === '.html') {
    const v = String(Date.now());
    const html = fs.readFileSync(filePath, 'utf8').replace(/__V_[A-Z0-9_]+__/g, v);
    res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' });
    res.end(html);
    return;
  }
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(filePath).pipe(res);
}

async function proxyUpstream(req, res, urlPath) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: '本地预览模式仅代理只读 GET 接口，写操作请在本地启动完整 server.mjs 测试' }));
    return;
  }
  try {
    const upstream = await fetch(API_ORIGIN + urlPath, {
      method: req.method,
      headers: { 'User-Agent': 'niuniu-dev-preview/1.0' },
    });
    const headers = { 'Cache-Control': 'no-store' };
    const ct = upstream.headers.get('content-type');
    if (ct) headers['Content-Type'] = ct;
    res.writeHead(upstream.status, headers);
    if (req.method === 'HEAD') { res.end(); return; }
    res.end(Buffer.from(await upstream.arrayBuffer()));
  } catch (e) {
    res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: '无法连接上游预览接口', detail: e.message }));
  }
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
  const p = u.pathname;

  if (p.startsWith('/api/') || p.startsWith('/uploads/')) {
    await proxyUpstream(req, res, p + u.search);
    return;
  }
  if (p === '/' || p === '/cosmos.html') {
    sendLocalFile(res, path.join(PUBLIC_DIR, 'cosmos.html'), true);
    return;
  }
  if (p === '/data' || p === '/data/') {
    sendLocalFile(res, path.join(PUBLIC_DIR, 'index.html'), true);
    return;
  }
  if (p === '/admin' || p === '/admin/') {
    sendLocalFile(res, path.join(PUBLIC_DIR, 'admin.html'), true);
    return;
  }
  const mStar = p.match(/^\/star\/([a-z0-9_-]+)\/?$/i);
  if (mStar) {
    const slug = mStar[1].toLowerCase();
    const custom = safeJoin(STARS_DIR, `${slug}/index.html`);
    if (custom && fs.existsSync(custom)) {
      sendLocalFile(res, custom, true);
      return;
    }
    sendLocalFile(res, path.join(PUBLIC_DIR, 'star.html'), true);
    return;
  }
  if (p.startsWith('/stars/')) {
    sendLocalFile(res, safeJoin(STARS_DIR, p.slice('/stars/'.length)));
    return;
  }
  if (p.startsWith('/assets/')) {
    sendLocalFile(res, safeJoin(path.join(PUBLIC_DIR, 'assets'), p.slice('/assets/'.length)));
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not Found');
});

server.listen(PORT, '127.0.0.1', () => {
  const slugs = fs.existsSync(STARS_DIR)
    ? fs.readdirSync(STARS_DIR).filter((d) => fs.existsSync(path.join(STARS_DIR, d, 'index.html')))
    : [];
  console.log(`\n🐄 牛牛宇宙本地预览已启动：http://127.0.0.1:${PORT}/`);
  console.log(`   上游实时数据代理：${API_ORIGIN}`);
  console.log(`\n✨ 8 座主播独立站直达预览：`);
  for (const s of slugs) {
    console.log(`   - http://127.0.0.1:${PORT}/star/${s}   (编辑 stars/${s}/)`);
  }
  console.log(`\n修改任意 stars/<主播>/ 下的 HTML/CSS/JS 后直接刷新浏览器即可生效！\n`);
});

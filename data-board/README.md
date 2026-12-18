# 牛牛传媒 · 弹幕礼物数据看板

虎牙直播间弹幕 / 礼物 / 在线人数采集 + HTTP API + 单页看板。只读取公开 WS 推送，不修改任何系统配置。

## 目录

| 文件 | 说明 |
|---|---|
| `config.json` | 主播房间清单（9 个牛牛传媒房间） |
| `collector.mjs` | 常驻采集进程（无端口），写 SQLite（WAL） |
| `server.mjs` | HTTP API + 静态页面，默认绑定 `127.0.0.1:3210` |
| `public/index.html` | 单文件看板页面（无外部 CDN） |
| `jce.mjs` | 最小 JCE 解码器 |
| `package.json` | 依赖声明（复用 `/opt/niuniu-dev/node_modules` 的 `ws`、`huya-danma-listener`、`to-arraybuffer`） |

## 运行（服务器 /opt/niuniu-dev/app）

```bash
cd /opt/niuniu-dev/app
nohup node collector.mjs > ../logs/collector.log 2>&1 &
nohup node server.mjs > ../logs/server.log 2>&1 &
```

数据默认写到 `/opt/niuniu-dev/data/niuniu.db`（可用 `DATA_DIR` 覆盖；`server.mjs` 另支持 `NIUNIU_DB` 直接指定 DB 文件）。

## 可选参数

`collector.mjs`：

- `--rooms 485503,339124`：覆盖 config.json 的房间清单（用于验收测试）
- `--db /path/to/test.db`：覆盖数据库路径

`server.mjs`：

- `PORT`（默认 3210，固定绑定 127.0.0.1）
- `NIUNIU_DB` 或 `DATA_DIR`

## 数据表

`rooms`、`chats`、`gifts`、`online_samples`、`live_sessions`、`meta`（`collection_started_at` 首次写入后保留）。

保留策略（每小时清理）：chats / gifts 30 天，online_samples 14 天，已关闭 live_sessions 90 天。

## API

- `GET /api/health`
- `GET /api/overview?range=today|yesterday|7d|month|lastmonth|30d|custom&from=YYYY-MM-DD&to=YYYY-MM-DD&compare=1`
  - `range` 默认 `today`；`custom` 使用 `from`/`to`（本地时区，含首尾两天，跨度 ≤ 366 天，非法回退 `today`）。
  - `compare=1` 时额外返回 `prev` 与 `growth`（与上一等长窗口相比，百分比保留 1 位小数，`prev <= 0` 为 `null`）。
- `GET /api/room/<room_id>?range=...&from=...&to=...&compare=1`
  - `compare=1` 时额外返回 `prev` 与 `growth`。
- `GET /api/users?q=<keyword>&range=...&from=...&to=...`
  - 跨房间按昵称模糊搜索（也匹配 uid 精确值），返回 `{range, users}`，最多 30 条。
- `GET /api/user/<uid>?range=...&from=...&to=...&room=<room_id 可选>`
  - 返回 `{uid, nick, avatar, room_id, stats, gifts, chats}`；范围内无记录返回 404。
- `GET /` → `public/index.html`
- 所有 API 响应均为 `application/json; charset=utf-8` 且 `Cache-Control: no-store`。

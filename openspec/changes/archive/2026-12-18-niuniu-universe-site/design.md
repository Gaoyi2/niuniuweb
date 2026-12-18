# Design: niuniu-universe-site

## Context

`nncm.top` 当前运行于 Google Cloud 香港单机（2 vCPU / 4 GB RAM / 40 GB 磁盘，Ubuntu 26.04 LTS），技术栈为 Node.js 22（内置 `node:sqlite` + FTS5 `trigram`）+ Docker Compose + Caddy 自动 HTTPS，已完成以下生产基建：
- `users` 维度表去重 + `chats_fts` 全文索引 + `idx_chats_uid_ts` / `idx_gifts_uid_ts` 索引；
- 500ms 批量事务写入、零丢包 Make-before-break WebSocket 重连、60 天滚动明细保留、7 天 `gzip` 压缩备份；
- 浅色 V4 New Swiss + Bento Grid 单页看板（无构建依赖、零外部 CDN）。

本次设计旨在**不引入任何新中间件（不装 Redis / ClickHouse / Postgres）、不增加外部付费接口或虎牙反爬风险**的前提下，将现有看板升级为一个功能完整、原创差异化强、长期可维护的「牛牛宇宙专属网站」。

## Goals / Non-Goals

**Goals:**
- **聚焦 10 人小宇宙**：彻底围绕这 10 位核心主播建立阵营层次与社区互动，拒绝臃肿的全平台爬虫大盘。
- **信息架构清晰**：全站收口为 4 个顶级导航频道（`总览` / `高光` / `对决与作息` / `晚报`）+ 深度主播页 `#/room/<id>` + 全局 `Ctrl+K` 检索 + 水友画像弹窗，保持桌面端与 390px 移动端极简克制。
- **全量数据自洽**：所有新模块（高光雷达、成分鉴定、出勤热力图、双人 PK、每日晚报）100% 由现有公开实时数据（`chats` / `gifts` / `live_sessions` / `users` / `online_samples`）驱动，零脆弱私有接口依赖。
- **前端工程可维护化**：将已达 3,300 行的单文件 `public/index.html` 优雅拆分为无构建步骤的原生静态资源（`index.html` + `styles.css` + 少量原生 ES Module `js/*.js`），保留 `ETag` / 强缓存与首屏速度。
- **长期数据不丢失**：引入极轻量的 `daily_room_stats` 每日汇总表，突破 60 天明细滚动清理限制，支持跨年趋势与晚报回顾。

**Non-Goals:**
- **不采集非公开私有接口**：不追逐虎牙「经验反推流水」「守护/超粉/亲密度」「上电视/抽奖盈亏」等易失效且需要登录态 Cookie 的接口。
- **不做外部公会排行榜**：不收录牛牛宇宙以外的无关公会。
- **不做重型用户账号系统 / 登录墙**：全站保持公开免登录浏览（零门槛传播）；粉丝投稿/审核后台留作后续独立阶段。
- **不嵌入防盗链视频流**：直播跳转统一提供「去虎牙看直播」外链，避免播放器失效。

## Decisions

### 1. 前端架构：零构建原生模块化（No-Build ES Modules）
- **决策**：从单文件 `public/index.html` 渐进拆分为 `public/index.html` + `public/app.css` + `public/js/{api,state,ui,views/*}.js`，由 `server.mjs` 提供带内容哈希 `ETag` 与 `Cache-Control: public, max-age=300, must-revalidate` 的静态文件服务。
- **理由**：当前单文件已超过 3,200 行，再塞入 4 个新频道（高光、PK、作息热力图、晚报 + Canvas 导出）会严重影响维护性与可读性；而引入 Vite/React 会增加 Docker 构建复杂度。原生 ES Module + Caddy HTTP/2 多路复用在零构建前提下即可做到清晰解耦与秒开。
- **兼容策略**：保留原有哈希路由 `#/` 与 `#/room/<id>`，新增 `#/highlights`、`#/arena`、`#/digest`。

### 2. 配置驱动的 10 人阵营结构（`config.json`）
- **决策**：在 `config.json` 的每个 room 对象中新增可选字段：
  ```json
  {
    "room": "10188",
    "nick": "DANK1NG",
    "group": "boss_behind",
    "group_label": "幕后老板",
    "role": "幕后大老板",
    "tier": "资方",
    "tagline": "影子董事长"
  }
  ```
- **理由**：虎牙公开接口不返回官方签约公会字段；用配置文件维护阵营/职级/梯队最灵活，既支持随时调整归属（如新增主播或调岗），也支持用户自定义圈内梗文案。`server.mjs` 启动时（及 mtime 变化时热加载）将元数据注入接口响应，无需修改数据库表结构。

### 3. 轻量长期汇总表 `daily_room_stats`
- **决策**：新增表：
  ```sql
  CREATE TABLE IF NOT EXISTS daily_room_stats (
    day TEXT NOT NULL,           -- YYYY-MM-DD (Asia/Shanghai)
    room_id TEXT NOT NULL,
    revenue_fen INTEGER NOT NULL DEFAULT 0,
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
  ```
- **刷新机制**：`collector.mjs` 每 15 分钟刷新「今天」汇总行，并在每天 00:05 封口固化「昨天」汇总行；`migrate.mjs` 回填已有历史日期。
- **空间成本**：10 主播 × 365 天 = 3,650 行/年，约 **350 KB/年**，几乎零存储开销，却能让晚报与长期趋势永久留存。

### 4. 高光尖峰与中文热词算法（纯 Node 轻计算，零外部 NLP 依赖）
- **尖峰检测**：按 1 分钟桶（单日）或 5 分钟桶（多日）聚合每个房间的弹幕数；计算该房间活跃桶的中位数 `median`（至少 5）；当某桶弹幕数 `>= max(30, median * 3.5)` 时判定为高光尖峰；相邻 2 分钟内的连续尖峰合并为同一个高光事件，取峰值时间点。
- **热词提取**：对高光事件前后 60 秒内的弹幕做轻量标准化（去标点、折叠重复字符如 `哈哈哈哈哈` → `哈哈`、过滤单字虚词），统计频次最高的完整短弹幕与 2~4 字高频片段，取 Top 3 作为高光热词。
- **性能保障**：`/api/highlights` 接入服务端 30 秒缓存（历史日期 10 分钟缓存），避免反复聚合。

### 5. 水友成分鉴定规则（确定性、无争议、可解释）
- 基于用户当前所选时间范围在 10 房间的真实统计自动贴标（最多展示 3 个徽章）：
  - **主房占比 ≥ 90% 且弹幕 ≥ 5** → `死忠纯血`
  - **活跃房间数 ≥ 4** → `牛牛巡逻员`
  - **同时在 DANK1NG（10188）与 Karsamzing苏弟（116864）有记录** → `蛋苏双修`
  - **送礼 ≥ ¥100 且弹幕 ≤ 3** → `沉默神豪`
  - **弹幕 ≥ 30 且送礼 = 0** → `弹幕输出手`
  - **活跃房间数 ≥ 2 且跨幕后老板与牛牛主播** → `两头拱火`

### 6. 每日晚报 PNG 导出（原生 HTML5 Canvas）
- **决策**：前端手写简洁的 Canvas 2D 排版渲染函数（2× HiDPI，宽 750px 适配手机群聊阅读），绘制瑞士报纸风头版（报头、日期、6 大今日奖项卡片、老板 vs 员工战况条、底部 `nncm.top` 标识），通过 `canvas.toBlob()` 触发下载。
- **理由**：零第三方库（无需引入 200KB 的 `html2canvas`），且彻底避开第三方头像跨域污染 Canvas 的 CORS 问题（Canvas 中使用纯文字徽章/向量图形，稳定 100% 出图）。

### 7. 整体路由与页面结构
```
顶栏导航：[ 总览 #/ ]  [ 高光 #/highlights ]  [ 对决与作息 #/arena ]  [ 晚报 #/digest ]   |  [搜索 Ctrl+K] [实时/暂停] [时钟]
   │
   ├── #/              总览：集团KPI + 「今天谁在养公司」对决 + 阵营/梯队筛选 + 主播榜 + 全宇宙大哥榜 Tab
   ├── #/room/<id>     主播详情：原有指标/趋势 + [礼物榜|弹幕榜|最近礼物|最新弹幕|检索|出勤作息]
   ├── #/highlights    高光雷达：全站/分房弹幕尖峰卡片 + 热词标签 + 一键弹幕时间片回放抽屉
   ├── #/arena         对决与作息：上半区双主播 PK 对比（含共同水友）+ 下半区 10×24 昼夜作息矩阵 & 勤奋榜
   └── #/digest        每日晚报：日期选择器 + 瑞士报纸头版战报 + 一键保存高清 PNG 分享图
```

## Risks / Trade-offs

- **冷启动初期数据较薄**：当前采集始于 `2026-12-18 14:30`，前几天「60 天出勤热力图」「往日高光/晚报」格子较少 → **缓解**：各模块明确展示「自 2026-12-18 起累计」进度说明，已有数据即刻渲染，随着时间推进自动丰满。
- **多日跨房 `shared_users` 集合交集开销**：30 天数据量大时频繁计算两两交集可能耗时 → **缓解**：仅在 `/api/pk` 按需计算指定的 2 个房间交集（`idx_chats_room_ts` / `idx_gifts_room_ts`），并加 15 秒（历史 60 秒）服务端缓存。
- **前端拆分后缓存一致性**：多文件若未带版本号可能出现缓存新旧混用 → **缓解**：`server.mjs` 在返回 `index.html` 时自动注入基于文件哈希的 `?v=<shortHash>` 查询参数，静态文件配 `ETag` + `must-revalidate`，发版即刻全局刷新无脏缓存。

## Migration Plan

分 4 个独立可发布的里程碑平滑推进，每个里程碑均可独立上线验收，不中断线上采集：
1. **M1（基建与阵营层）**：拆分前端模块化骨架 + 顶栏 4 频道导航 + `config.json` 阵营/头衔配置 + 老板 vs 员工对决 + 全宇宙大哥榜 + `daily_room_stats` 每日汇总表。
2. **M2（高光雷达 & 水友成分）**：上线 `/api/highlights` + `/api/highlights/replay` + `#/highlights` 页面 + 用户弹窗成分卡与趣味标签。
3. **M3（出勤热力图 & 双人 PK）**：上线 `/api/attendance` + `/api/pk` + 房间页「出勤作息」Tab + `#/arena` 昼夜作息矩阵与双主播 PK。
4. **M4（牛牛每日晚报 & 分享图）**：上线 `/api/digest` + `#/digest` 瑞士晚报页 + 原生 Canvas 高清 PNG 导出 + 端到端压测与文档更新。

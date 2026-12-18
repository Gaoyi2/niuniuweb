# Tasks: niuniu-universe-site

## 1. Milestone 1 — 模块化底座、10 人阵营分层与每日汇总表

- [x] 1.1 在 `data-board/config.json` 中为 10 位主播补齐 `group`、`group_label`、`role`、`tier`、`tagline` 阵营与职级字段（上线前与用户确认最终文案与归属）
- [x] 1.2 在 `data-board/collector.mjs` 与 `data-board/migrate.mjs` 中新增 `daily_room_stats` 每日汇总表及 15 分钟滚动更新 + 跨日固化任务（不受 60 天明细清理影响）
- [x] 1.3 在 `data-board/server.mjs` 中支持 `config.json` 阵营元数据热读取并注入 `/api/overview` 与 `/api/room/<id>`；新增 `GET /api/group/gifters` 全宇宙大哥榜接口
- [x] 1.4 将 `data-board/public/index.html` 平滑拆分为零构建原生模块化结构（`index.html` + `app.css` + `js/*.js`），并在 `server.mjs` 实现静态资源自动 `?v=<hash>` 防缓存错配与 `ETag/304` 支持
- [x] 1.5 在前端升级顶栏为 4 频道导航（`总览` / `高光` / `对决与作息` / `晚报`），在总览页落地阵营筛选、梯队分组视图、「今天谁在养公司」实时对决卡与全宇宙大哥榜
- [x] 1.6 编写 M1 自动化集成测试，部署上线并核验零中断与 390px 移动端适配

## 2. Milestone 2 — 高光名场面雷达与水友成分鉴定

- [x] 2.1 在 `data-board/server.mjs` 实现 `GET /api/highlights`（分桶弹幕密度尖峰检测 + 窗口 Top 3 热词提取 + 服务端缓存）与 `GET /api/highlights/replay`（时间片前后 60 秒弹幕回放）
- [x] 2.2 在 `data-board/server.mjs` 扩展 `GET /api/user/<uid>`，返回 `room_breakdown` 跨房分布占比与确定性趣味成分标签（`tags`）
- [x] 2.3 实现 `#/highlights` 高光雷达页面（房间/时间筛选、尖峰倍率徽章、热词标签、点击弹出时间片弹幕回放且作者可点击）
- [x] 2.4 升级用户明细弹窗，新增「牛牛宇宙成分卡」（可视化多房占比条 + 趣味身份标签徽章）
- [x] 2.5 编写 M2 单元测试（尖峰边界、安静期空态、成分标签规则），部署并验收

## 3. Milestone 3 — 出勤热力日历、24 小时作息矩阵与双主播 PK

- [x] 3.1 在 `data-board/server.mjs` 实现 `GET /api/attendance`（近 60 天按日出勤时长、`streak_days` 连续全勤、`absent_days` 停播天数、10×24 昼夜作息矩阵及勤奋榜）
- [x] 3.2 在 `data-board/server.mjs` 实现 `GET /api/pk`（双主播同周期指标横评、小时流水/弹幕效率、两房共同活跃水友数 `shared_users` 与对齐分时趋势）
- [x] 3.3 在主播详情页 `#/room/<id>` 新增「出勤作息」Tab，展示 60 天出勤热力日历与作息指标
- [x] 3.4 实现 `#/arena` 页面：上半区「轻量双主播 PK（含快捷预设与双曲线叠图）」+ 下半区「10 人 24 小时昼夜作息矩阵与勤奋榜」
- [x] 3.5 编写 M3 接口与边界测试（无效/相同 room_id、跨零点直播切分），部署并验收

## 4. Milestone 4 — 牛牛每日晚报、分享图导出与收尾归档

- [x] 4.1 在 `data-board/server.mjs` 实现 `GET /api/digest?date=YYYY-MM-DD`（整合当日/历史销冠、卷王、话痨水友、热词、最大礼物、老板 vs 员工战况与高光时刻，兼容 `daily_room_stats` 长期回看）
- [x] 4.2 实现 `#/digest` 瑞士报纸风「牛牛每日晚报」页面，支持历史日期切换与早于采集起点的友好空态提示
- [x] 4.3 实现无外部依赖的原生 HTML5 Canvas 2D 高清 PNG 战报图导出功能（`nncm-digest-YYYY-MM-DD.png`）
- [x] 4.4 执行全站回归测试（桌面端/390px 移动端、缓存/限流、空态/错误态）、更新 `README.md` 与 `docs/03-项目状态与交接.md`，部署线上并推送 GitHub
- [x] 4.5 运行 `openspec validate niuniu-universe-site --strict` 并在全部验收完成后执行 `openspec archive niuniu-universe-site` 归档主规格

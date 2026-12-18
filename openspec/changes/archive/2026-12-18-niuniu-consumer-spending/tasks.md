# Tasks: niuniu-consumer-spending

## 1. 数据与活动归因引擎

- [x] 1.1 在 `data-board/lottery_catalog.json` 定义热加载活动门票与奖品映射目录（覆盖灵蛋、情书、小紫本、浪漫邀约、星星碎片、小金锤及守护磁铁/打鸟等可扩展位）
- [x] 1.2 在 `data-board/spending.mjs` 实现双层上下文归因引擎（专属奖品直判 + 伴生奖品同人同房 ±5 秒/同 `pay_id` 配对）、大哥榜聚合、个人消费档案（含主播手风琴消费/产出明细、门票回报率、逐日趋势）与未收录活动共现嗅探
- [x] 1.3 在 `data-board/collector.mjs` 与 `data-board/deploy/Dockerfile` 增量保存 `gifts.pay_id` / `gifts.template_type` 并打包新模块

## 2. 服务端接口与双算修复

- [x] 2.1 在 `data-board/server.mjs` 实现 `GET /api/consumers`、`GET /api/consumer/<uid>` 与 `GET /api/lottery/discover`（含短 TTL 缓存与限流）
- [x] 2.2 在 `data-board/server.mjs` 与 `data-board/rollup.mjs` 修正总览/主播页/晚报流水口径，消除门票+奖品双算

## 3. 前端大哥消费频道与个人档案

- [x] 3.1 在 `data-board/public/index.html`、`app.css`、`app.js` 升级顶栏为 5 频道（新增 `大哥 #/gifters`），实现筛选栏、欧非汇总条、2 列大哥卡片网格与分页
- [x] 3.2 实现大哥个人消费详情页 `#/gifter/<uid>`（顶部概览 + `主播消费` 手风琴消费/产出明细 + `门票回报率` 5 列表 + `逐日与记录` + 弹窗跳转联动）

## 4. 测试、部署与验收

- [x] 4.1 编写单元测试验证双层上下文归因（伴生直刷盈亏=0、门票配对算 ROI、无双算）、分页/排序/筛选与新活动嗅探
- [x] 4.2 无中断部署线上 `collector` 与 `api`，完成桌面端与 390px 移动端浏览器全链路验收，更新文档并推送 GitHub

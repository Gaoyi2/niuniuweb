# Proposal: niuniu-consumer-spending

## Why

虎牙直播间的核心消费场景不仅包含普通直刷礼物，还大量集中在盲盒与限时抽奖活动（如「灵蛋」「情书」「小紫本」「浪漫邀约」「星星碎片」以及守护磁铁、打鸟等玩法）。通过实测分析线上 `uri 6501` 礼物广播数据发现：
1. 活动门票（如 `灵蛋 ¥1`）与即时开出的活动奖品（如 `福袋灵喵 ¥19`、`九尾灵狐 ¥99`、`萤火虫 ¥0.1`）在同一秒内以相同 `uid` 广播入库；
2. 未区分门票与产出奖品会导致同一笔盲盒流水被重复累加（既算了门票又算了奖品）；
3. 观众与社区用户迫切需要「大哥消费」专页：按周期检索消费大哥，查看每位大哥的**实际消费、实际产出、盈亏、跨主播手风琴礼物拆解**以及按活动分类的**门票回报率（ROI）**。

## What Changes

- **采集器增量字段与活动热配置目录**：
  - `data-board/collector.mjs`：在 `gifts` 表平滑新增 `pay_id`（订单流水号 `g[1]`）与 `template_type`（`g[16]`）两列，向下兼容历史库。
  - 新增 `data-board/lottery_catalog.json` 与共享引擎 `data-board/spending.mjs`：热加载活动门票 ↔ 专属奖品 / 伴生奖品映射表（内置已验证的 `灵蛋`、`情书`、`小紫本`、`浪漫邀约`、`星星碎片`、`小金锤` 及扩展位），采用「专属奖品直判 + 伴生奖品同人同房 ±5 秒 / 同订单号上下文配对」算法，零误判直刷小礼物。
- **精确消费与产出后端接口**：
  - `GET /api/consumers?range=&from=&to=&group=&q=&sort=spend|output|profit|loss&page=&page_size=`：大哥消费总榜（汇总欧非指标、最欧/最非大哥、2 列分页卡片数据）。
  - `GET /api/consumer/<uid>?range=&from=&to=&group=`：大哥个人消费档案（顶部汇总、跨 10 房主播消费与手风琴消费/产出礼物明细、按门票分类的门票回报率表、逐日消费趋势、精确送礼流水与宇宙成分卡）。
  - `GET /api/lottery/discover?range=7d`：自动共现嗅探未收录的虎牙新活动门票↔奖品对，便于秒级热更新配置。
  - 修复总览与主播流水统计中「门票 + 奖品重复计入」的问题（有效产出口径不再双算）。
- **前端第 5 顶栏频道「大哥」`#/gifters` 与详情页 `#/gifter/<uid>`**：
  - 沿用 V4 浅色 New Swiss + Bento Grid 风格，适配桌面端与 390px 移动端，支持昵称搜索、周期/阵营/排序切换、分页、手风琴展开消费/产出明细、门票回报率表格与逐日趋势。

## Capabilities

### New Capabilities
- `consumer-spending`: 大哥跨房消费总榜、实付消费/实际产出/盈亏双层上下文归因、手风琴主播礼物明细、活动门票回报率（ROI）及新活动自动共现嗅探。

## Impact

- Affected files:
  - `data-board/lottery_catalog.json` (new)
  - `data-board/spending.mjs` (new)
  - `data-board/collector.mjs` (additive columns `pay_id`, `template_type`)
  - `data-board/server.mjs` (new endpoints + accurate output revenue accounting)
  - `data-board/public/index.html`, `data-board/public/assets/app.css`, `data-board/public/assets/app.js`
  - `data-board/deploy/Dockerfile` (copy new `.mjs` & `.json` files)
- Zero downtime, zero external dependencies, backward-compatible with existing SQLite DB.

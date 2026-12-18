# daily-digest Specification

## Purpose

引入极轻量长期每日汇总表并每日自动生成「牛牛每日晚报」瑞士报纸风战报，支持历史日期回看与一键导出高清 PNG 分享卡片，突破 60 天明细保留限制并提升粉丝群传播力。

## Requirements

### Requirement: Lightweight long-term daily rollup persistence
The system SHALL maintain a `daily_room_stats` table (one row per room per `Asia/Shanghai` calendar day storing revenue_fen, chats, chat_users, gift_users, active_users, gift_count, peak_online, live_seconds, top_gifter_uid, top_gifter_fen, and top_keyword) that is NOT deleted by the 60-day raw detail cleanup job.

#### Scenario: Daily rollup survives 60-day raw cleanup
- **WHEN** the hourly cleanup job deletes raw `chats` and `gifts` rows older than 60 days
- **THEN** historical rows in `daily_room_stats` remain intact so long-term trends and past digests continue to load

### Requirement: Daily digest report API and view
The system SHALL provide `GET /api/digest?date=YYYY-MM-DD` (defaulting to today) returning structured daily awards across the 10 rooms: top revenue streamer, longest live streamer, most active chatter, top single gift, top universe chat keywords, boss vs staff summary, and highlight moments.

#### Scenario: User views today's or a past date's digest
- **WHEN** user opens `#/digest` or selects a previous date in the date picker
- **THEN** the page renders the Swiss newspaper-style daily digest card with all computed awards and graceful fallback labels for dates before `collection_started_at`

### Requirement: One-click shareable PNG poster export
The system SHALL provide a client-side "保存战报长图" button on `#/digest` that renders the current daily digest card onto an HTML5 Canvas (without external third-party CDN libraries) and triggers a clean PNG file download.

#### Scenario: User exports daily digest image
- **WHEN** user clicks "保存战报长图" on `#/digest`
- **THEN** the browser generates a crisp high-DPI PNG image of the digest card and downloads it as `nncm-digest-YYYY-MM-DD.png`

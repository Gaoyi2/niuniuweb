# roster-hierarchy Specification

## Purpose

为聚焦的 10 位虎牙主播提供配置驱动的阵营分层、趣味职级标签、梯队视图、「老板 vs 员工」实时贡献对决以及全宇宙大哥总榜，解决大主播拉偏整体均值的问题并增强社区辨识度。

## Requirements

### Requirement: Configuration-driven roster hierarchy metadata
The system SHALL read per-streamer `group`, `group_label`, `role`, `tier`, and `tagline` fields from `config.json` and expose them consistently in `/api/overview` and `/api/room/<id>` responses without requiring external guild API scraping.

#### Scenario: Streamer metadata is loaded and served
- **WHEN** `config.json` defines `group`, `role`, and `tier` for configured rooms and the API serves `/api/overview`
- **THEN** each room item in the response includes those metadata fields with safe defaults when optional fields are omitted

### Requirement: Group filtering and tiered roster view
The system SHALL allow users on the overview page to filter streamers by `group` (e.g., all, boss tier, Niuniu Media core) and toggle between a flat ranked list and a grouped/tiered view, recalculating KPI cards for the selected subset.

#### Scenario: User filters overview to Niuniu Media streamers only
- **WHEN** user selects the "牛牛传媒" group filter on the overview page
- **THEN** the room list displays only streamers in that group and the KPI summary cards reflect the aggregated revenue, chats, and active users of that group

### Requirement: Boss vs Staff real-time contribution duel card
The system SHALL display a real-time contribution comparison card on the overview page contrasting configured boss-tier streamers against staff streamers for the selected time range, accompanied by a deterministic humorous status caption derived from actual share ratios.

#### Scenario: Staff revenue exceeds Niuniu boss revenue
- **WHEN** the combined revenue of staff-tier streamers exceeds the revenue of the Niuniu boss streamer in the selected range
- **THEN** the duel card displays each side's revenue share bar and renders the corresponding dynamic status caption

### Requirement: Universe top gifters leaderboard
The system SHALL provide an endpoint `GET /api/group/gifters?range=&group=` that aggregates top gifters across all configured rooms (or a filtered group) and allows clicking any gifter to inspect their cross-room user detail modal.

#### Scenario: User views cross-room top gifters
- **WHEN** user switches to or opens the universe top gifters board for the selected range
- **THEN** the system returns the top gifters ranked by total gift revenue across the selected group, each with clickable `uid`, `nick`, `avatar`, total amount, gift count, and active rooms

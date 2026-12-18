# attendance-heatmap Specification

## Purpose

基于实时采集的 `live_sessions` 开播时段数据，提供近 60 天出勤热力日历、10 人 24 小时昼夜作息矩阵、连续全勤与停播天数统计，让观众直观了解各位主播的开播习惯与勤奋程度。

## Requirements

### Requirement: Per-streamer 60-day attendance calendar and streak metrics
The system SHALL provide `GET /api/attendance?room=<optional>&days=<default 60>` returning daily live duration buckets over the requested window (using `Asia/Shanghai` calendar days), current consecutive live-day streak (`streak_days`), and days since last broadcast (`absent_days`).

#### Scenario: User inspects a streamer's attendance tab
- **WHEN** user opens the "出勤作息" tab on a streamer's detail page
- **THEN** the page renders a 60-day color-coded attendance heatmap calendar with daily hover tooltips and displays total live hours, consecutive attendance streak, and days since last live session

### Requirement: Universe 24-hour circadian heatmap matrix
The system SHALL compute a 10-room × 24-hour (00:00–23:00 `Asia/Shanghai`) live-minute matrix across the selected lookback window and expose a diligence ranking ordered by total live duration.

#### Scenario: User views the circadian matrix on the arena page
- **WHEN** user navigates to `#/arena`
- **THEN** the system renders the 10 × 24 circadian schedule heatmap highlighting peak broadcast hours and daytime vs late-night streamer patterns alongside the diligence ranking

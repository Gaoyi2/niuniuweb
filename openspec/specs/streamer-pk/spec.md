# streamer-pk Specification

## Purpose

提供轻量化双主播同周期 PK 对比功能，允许观众快速对比任意两位主播的流水、弹幕、活跃人数、小时效率、共同水友数及分时趋势曲线。

## Requirements

### Requirement: Dual-streamer head-to-head comparison API
The system SHALL provide `GET /api/pk?a=<room_id>&b=<room_id>&range=...` returning side-by-side metrics for two distinct configured rooms, including revenue, chats, active users, live seconds, revenue per live hour, chats per live hour, shared active users, and aligned time-bucket trend series.

#### Scenario: Valid two-room PK request
- **WHEN** client requests `/api/pk?a=10188&b=116864&range=today`
- **THEN** the API returns HTTP 200 with structured metrics for both rooms, hourly efficiency rates, exact shared active user count, and aligned trend arrays

#### Scenario: Invalid or identical room parameters
- **WHEN** client requests `/api/pk` with an unknown room ID or identical `a` and `b` room IDs
- **THEN** the API returns HTTP 400 or 404 with a clear JSON error message

### Requirement: Interactive PK selector with quick presets
The system SHALL render an interactive dual-streamer PK panel on `#/arena` allowing users to pick any two streamers or click one-tap presets (such as "DANK1NG vs Karsamzing苏弟" or "当期流水前二") and immediately inspect metric advantage bars and dual-line trend charts.

#### Scenario: User clicks a quick PK preset
- **WHEN** user clicks the "DANK1NG vs 苏弟" preset button on `#/arena`
- **THEN** the selector updates both slots, fetches `/api/pk`, and renders side-by-side comparison bars, shared audience count, and aligned trend overlay

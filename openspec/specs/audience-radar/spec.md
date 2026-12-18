# audience-radar Specification

## Purpose

基于 10 位关联主播的跨房间弹幕与送礼数据，为每位水友自动生成趣味成分画像与跨房分布条，并计算主播间的共同活跃水友重合度，强化社区互动与吃瓜趣味性。

## Requirements

### Requirement: User universe profile and affinity tags
The system SHALL enrich `GET /api/user/<uid>` with per-room chat/gift distribution (`room_breakdown`) and deterministic affinity tags (`tags`, such as single-room loyalist, cross-room explorer, dual-boss viewer, high-output chatter, or silent gifter) computed from actual behavior across the 10 rooms.

#### Scenario: Cross-room viewer opens detail modal
- **WHEN** a user has posted messages in 4 or more configured rooms within the selected range and someone opens their user detail modal
- **THEN** the modal displays a visual room distribution bar and renders the corresponding affinity tag badges alongside their stats

### Requirement: Pairwise shared audience calculation
The system SHALL compute the count of distinct users active (chatted or gifted) in both room A and room B during a given time range so that comparison and detail views can surface audience overlap.

#### Scenario: Comparing two streamers with shared viewers
- **WHEN** the API evaluates overlap between room A and room B over a time range containing users active in both rooms
- **THEN** the response includes the exact `shared_users` count and overlap percentage relative to each room's active user base

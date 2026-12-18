# consumer-spending Specification

## Purpose

基于实时采集的虎牙礼物明细与热加载活动目录，精准区分直刷礼物、活动门票与盲盒开奖产出，为 10 人牛牛宇宙提供「大哥消费榜」、大哥个人跨房消费与手风琴礼物拆解、以及各活动门票回报率（ROI）分析。

## Requirements

### Requirement: Contextual lottery ticket and prize attribution
The system SHALL load a hot-reloadable activity catalog (`lottery_catalog.json`) classifying gift items into direct gifts, activity tickets, exclusive prizes, and contextual companion prizes, and SHALL attribute contextual companion prizes to a ticket activity only when the same user in the same room sent a matching ticket within ±5 seconds (or sharing the same `pay_id`), treating unmatched companion gifts as direct gifts with zero profit/loss.

#### Scenario: Ticket and dropped prizes occur within the attribution window
- **WHEN** a user sends a lottery ticket (such as `灵蛋` ¥880) and receives companion/exclusive prize drops (`福袋灵喵` ¥152, `九尾灵狐` ¥198, or `萤火虫` ¥1.1) in the same room within ±5 seconds
- **THEN** the ticket amount is counted only in `spend`, the prize amount is counted only in `output`, `pnl` equals `output - spend`, and the activity's ticket ROI equals `output / spend * 100%` without double-counting into streamer revenue

#### Scenario: Companion gift sent directly without a ticket
- **WHEN** a user sends a companion-eligible gift (such as `萤火虫` ¥0.10) without sending its corresponding ticket within ±5 seconds
- **THEN** the gift is treated as a direct gift where `spend = ¥0.10`, `output = ¥0.10`, and `pnl = ¥0.00`

### Requirement: Consumer spending leaderboard API and channel
The system SHALL provide `GET /api/consumers` and a `#/gifters` top-level channel supporting time range filtering (`today`, `yesterday`, `7d`, `month`, `lastmonth`, `30d`, `custom`), roster group filtering, nickname/UID search, sorting (`spend`, `output`, `profit`, `loss`), and pagination (up to 50 items per page), along with summary totals and luckiest/unluckiest spender highlights.

#### Scenario: User searches and sorts big spenders on `#/gifters`
- **WHEN** a user opens `#/gifters`, filters by a time range or group, searches a nickname, or changes sort order to `按盈利最高`
- **THEN** the page displays matching spender cards with avatar, nickname, actual spend, actual output, green/red PnL, and primary supported streamers

### Requirement: Individual spender profile with accordion gift breakdown and ticket ROI
The system SHALL provide `GET /api/consumer/<uid>` and `#/gifter/<uid>` displaying the spender's summary spend/output/PnL, a `主播消费` tab listing per-streamer breakdown with expandable accordion panels switching between aggregated `消费明细` and `产出明细`, a `门票回报率` tab summarizing investment, output, ROI percentage, and net PnL per ticket type, and a `逐日与记录` tab with daily spend bars and universe affinity tags.

#### Scenario: User expands a streamer row inside a spender's detail page
- **WHEN** a user clicks a streamer row on `#/gifter/<uid>` under the `主播消费` tab
- **THEN** the row expands in-place showing a `消费明细` / `产出明细` toggle and an aggregated table of gift names, quantities, and RMB amounts

#### Scenario: User inspects ticket ROI on a spender's detail page
- **WHEN** a user switches to the `门票回报率` tab on `#/gifter/<uid>`
- **THEN** the view displays a 5-column table (`门票`, `投入`, `产出`, `回报率`, `净盈亏`) for each activity the user participated in, or a clear empty state if the user only sent direct gifts

### Requirement: Automatic co-occurrence discovery for new activities
The system SHALL provide `GET /api/lottery/discover` detecting high-frequency same-user, same-room, ±2-second co-occurring paid gift pairs not yet mapped in `lottery_catalog.json` so operators can quickly add new Huya blind-box activities without code changes.

#### Scenario: Uncataloged activity pair is detected
- **WHEN** a new Huya activity causes two unmapped paid gifts to repeatedly co-occur for the same user within 2 seconds
- **THEN** `/api/lottery/discover` returns the candidate item pair with co-occurrence count and unit prices

# 牛牛宇宙 · NIUNIU COSMOS

一个面向直播公会与粉丝社区的 **实时直播数据看板 + 多主播独立内容站 + B站切片自动聚合 + 水友协作后台** 全栈一体化开源项目。

> 零前端构建依赖（纯原生 ES / HTML / CSS）、零重型中间件（Node.js 22 内置 `node:sqlite` + FTS5 中文全文检索）、Docker Compose + Caddy 一键部署上线。

---

## 界面预览

### 全屏 60fps 动态星环主舞台（桌面端）

![牛牛宇宙全屏动态星环首页](assets/screenshots/01-hero-desktop.png)

### 核心模块一览

| 战报总览与全家福策展（Bento × New Swiss） | B站微信风格切片分享卡 × 实时应援墙 |
| :---: | :---: |
| ![战报总览与全家福](assets/screenshots/02-hub-bento.png) | ![B站切片分享卡与应援墙](assets/screenshots/03-bili-clips.png) |

| 主播独立多页内容站（法式胶片画报风格示例） | 实时数据中心（`/data`） |
| :---: | :---: |
| ![主播独立多页分站](assets/screenshots/04-star-site.png) | ![虎牙实时数据中心](assets/screenshots/05-data-board.png) |

### 移动端竖屏全幅动态星环（微信 / iPhone 适配）

<p align="center">
  <img src="assets/screenshots/06-hero-mobile.png" alt="牛牛宇宙手机端竖版动态星环首页" width="320" />
</p>

---

## 核心特性

### 1. 牛牛宇宙旗舰首页（`/`）
- **60fps 全屏动态星环主舞台**：支持桌面横屏与移动端竖屏全幅沉浸展示，实时连接虎牙 10 间直播间，支持星体公转、实时弹幕气泡、底部「此刻现场」高能礼物/弹幕快讯轨与一键点击弹卡。
- **Bento × New Swiss 宽幅工作台**：`64px` 建筑级玻璃顶栏 + `⌘K` 全局快捷跳转面板、5 格实时脉搏条、全员全家福策展与高清灯箱、**老板 vs 员工今日 KPI 实时拉锯战报**。
- **小红书双列错落主播专区**：内置 Medusa 分段筛选与实时搜索，展示每位主播实拍封面（支持后台上传覆盖）、实时流水/弹幕、站内切片/写真/留言数量徽章及三连直达入口。
- **B站切片微信风格分享卡 × 实时应援墙**：定时自动同步 B站最新及高播名场面切片（含 SSRF 安全的站内防盗链封面缓存代理 `/api/bili-cover`），卡片点击直达原片；右侧内置全站水友应援墙与免注册快捷留言表单。

### 2. 八座视觉完全独立的多页主播分站（`/star/<slug>`）
- 每位主播拥有独立的明亮美学主题与专属导航结构，均内置 6 大社区频道：
  - `#/home`：公告与请假时间线、新人导览卡、4 路快捷传送门
  - `#/archive`：主播名片通行证、3 维人设标签卡、可检索折叠式梗百科、高光里程碑时间轴
  - `#/clips`：B站微信风格切片分享卡库（支持站内 MP4 Range 流式播放）+ 波点质感表情包仓库
  - `#/gallery`：错落写真壁纸与二创画廊（支持全屏灯箱与原图下载）
  - `#/wall`：顶部 SVG 彩旗拉花 + 图钉微倾彩色便利贴应援墙（支持点赞与水友发言认证）
  - `#/submit`：独立 4 通道水友投稿中心（先审后发 + IP 限流）

### 3. 实时虎牙数据中心（`/data`）
- **零丢包常驻采集器（`collector.mjs`）**：订阅虎牙 WebSocket 实时推送，500ms 批量事务写入 SQLite，支持 5 分钟 Make-before-break 无缝重连、每日永久汇总表（`daily_room_stats`）与 60 天明细滚动清理。
- **5 大数据分析频道**：
  - `总览 #/`：全公会营收/弹幕趋势、阵营筛选、FTS5 三元组中文弹幕全文检索与用户弹窗档案
  - `高光 #/highlights`：弹幕密度突刺雷达与 60 秒高光时刻上下文回放
  - `对决与作息 #/arena`：双主播同周期 PK 横评、近 60 天出勤热力日历与 10×24 昼夜作息矩阵
  - `欧非榜 #/gifters` & `#/gifter/<uid>`：活动门票与开奖产出双层归因分析（防止门票/奖品双算）、大哥实付/产出/盈亏排行与回报率明细
  - `每日晚报 #/digest`：自动聚合全站高光奖项，支持原生 Canvas 2D 一键导出高清 PNG 战报长图

### 4. 多水友管理员 RBAC 协作后台（`/admin`）
- 独立社区数据库 `cosmos.db`（与 `niuniu.db` 物理隔离，绝不与采集器争抢写锁）。
- 支持总站长与分站水友管理员多账号权限隔离、主播实拍封面上传与重置、公告/人设/里程碑结构化编辑、一键手动触发 B站切片同步、删除屏蔽记忆（`bili_blocked`）、内容直发与审核队列、完整操作审计日志。

---

## 目录结构

```text
.
├── data-board/
│   ├── collector.mjs          # 虎牙 WebSocket 实时弹幕/礼物采集器
│   ├── server.mjs             # HTTP API、数据看板服务与静态资源托管
│   ├── cosmos.mjs             # 社区后端（cosmos.db、上传托管、RBAC、B站自动同步）
│   ├── jce.mjs                # 轻量 JCE 协议编解码
│   ├── rollup.mjs             # 每日汇总滚存与中文高频热词提取
│   ├── spending.mjs           # 活动门票/产出归因引擎
│   ├── migrate.mjs            # 幂等数据库迁移与回填脚本
│   ├── config.json            # 主播房间与阵营配置
│   ├── lottery_catalog.json   # 平台活动门票/奖品映射表
│   ├── public/                # 零构建前端资源
│   │   ├── cosmos.html        # 宇宙首页
│   │   ├── index.html         # 实时数据中心（/data）
│   │   ├── admin.html         # 水友协作后台（/admin）
│   │   ├── assets/            # 样式与模块脚本（含 star-modules 通用套件）
│   │   └── stars/             # 8 座主播独立多页站点
│   └── deploy/                # Docker Compose + Caddy 生产部署配置与运维脚本
├── openspec/                  # 功能演进规范归档
├── LICENSE
└── README.md
```

---

## 快速开始

### 本地开发运行

要求 **Node.js >= 22.5**（使用内置 `node:sqlite`）。

```bash
cd data-board
npm install

# 终端 1：启动实时采集器（可选，仅预览前台可跳过）
node collector.mjs

# 终端 2：启动 Web 与 API 服务（默认 http://127.0.0.1:3210）
node server.mjs
```

首次启动 `server.mjs` 时会自动初始化 `cosmos.db` 并在数据目录生成 `.cosmos_init_admin.txt`（包含初始总站长账号与随机密码），请登录后及时在 `/admin` 修改密码。

### Docker Compose 生产部署

完整运维与备份说明见 [data-board/deploy/ops-README.md](data-board/deploy/ops-README.md)：

```bash
cd data-board/deploy
cp .env.example .env
# 编辑 .env 设置你的 DOMAIN（例如 example.com）
docker compose up -d --build
```

---

## 免责声明与开源协议

- 本项目仅供技术学习、直播数据可视化研究与粉丝社区交流使用，数据均来自公开直播间实时推送与公开检索接口，请合理控制请求频率并遵守各平台服务条款。
- 本项目基于 [MIT License](LICENSE) 开源。

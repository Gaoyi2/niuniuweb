# 小唯 · Xiao Wei

在仓库根目录运行 `node dev-preview.mjs`，访问 `http://127.0.0.1:3000/star/xiaowei`。预览服务仅代理读取，不能用于发布留言、点赞和投稿。

## 页面

- `#/home` 全屏写真和直播状态，支持触摸、键盘和暂停。
- `#/archive` 简介。
- `#/clips` 切片。选择缩略图后点击大图打开原视频。
- `#/gallery` 写真、造型、软软和粉丝投稿，可分页及放大浏览。
- `#/dance` 舞蹈作品，支持左右切换及按名称选择。
- `#/cards` 本地签到、抽卡和已收藏图片。共 69 款，沿用 gemini.dates 和 gemini.secret13 存储键，浏览器按源隔离数据。
- `#/ruan` 软软视频与相册。
- `#/wall` 应援墙。
- `#/submit` 投稿。

## 维护

- index.html 为页面框架，style.css 控制响应式布局，app.js 负责路由与交互。站内公共 star-modules 处理投稿、留言和点赞。
- source-content.js 保留本地内容和历史快照。页面从同源 /api/cosmos/star/xiaowei 获取数据，首页每分钟同步直播状态。视频使用原平台链接。
- assets 保存原有素材及新增签名、简介照片和四张首页背景。非首屏相册按需加载。不要把未使用的图库或视频加入首屏预载。

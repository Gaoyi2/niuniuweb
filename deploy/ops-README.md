# 牛牛数据看板运维手册

生产部署在 Linux 服务器（Ubuntu，2C4G），使用 Docker Compose + Caddy，默认目录为 `/opt/niuniu/`。

## 目录结构

```
/opt/niuniu/
├── src/                 # 代码（仓库根目录全部内容，含 stars/、public/、deploy/）
├── pgdata/              # PostgreSQL 16 持久化数据目录
├── data/                # 上传文件（uploads/）及历史 SQLite 只读归档
├── backups/             # PostgreSQL 逻辑热备（niuniu-*.sql.gz，默认保留 7 天）
└── caddy/
    ├── data/            # Caddy 证书与状态
    └── config/          # Caddy 配置缓存
```

`deploy/.env` 保存 `DOMAIN=your-domain.example`、`PG_PASSWORD=...`、`TAG=latest`、目录路径等配置，不入库。

## 日常命令

均在 `/opt/niuniu/src/deploy` 下执行：

```bash
docker compose up -d --build     # 构建并启动（无变更时用 up -d）
docker compose ps                # 查看状态与健康检查
docker compose logs -f api collector caddy
docker compose restart api
docker compose restart collector
```

服务说明：`api` 只监听宿主机 `127.0.0.1:3210`，`caddy` 对外提供 80/443，`collector` 无端口。

## 更新发版

1. 本地改代码并测试（`node --check`、接口回归）。
2. commit 并推送到仓库。
3. 将代码同步到服务器 `/opt/niuniu/src`（例如 `rsync -av --delete --exclude deploy/.env --exclude data ./ user@<YOUR_SERVER_IP>:/opt/niuniu/src/`）。
4. 在服务器 `/opt/niuniu/src/deploy` 执行：

```bash
./backup.sh pre-deploy          # 先备份
docker compose build && docker compose up -d
curl -fsS http://127.0.0.1:3210/api/health
```

也可直接执行 `./deploy.sh [TAG]`（更新 `.env` 里的 `TAG`、`build --pull`、`up -d` 并等待健康检查）。

## 回滚

```bash
./deploy.sh <旧版本TAG>         # 使用旧镜像标签重新部署
```

若旧版本没有单独镜像标签，则把代码还原到旧提交（`git checkout` 或还原备份文件）后重新 `docker compose build && docker compose up -d`。

旧版 `/opt/niuniu-dev`（systemd）保留作兜底：停止新栈后（`docker compose down`）可按旧方式启动，注意不能两个采集进程同时写同一个库。

## 备份

cron（每天 03:30）：

```
30 3 * * * /opt/niuniu/src/deploy/backup.sh >> /opt/niuniu/backups/backup.log 2>&1
```

手工备份（带前缀）：`./backup.sh pre-deploy` → `/opt/niuniu/backups/niuniu-pre-deploy-YYYYMMDD-HHMM.sql.gz`。脚本使用 `pg_dump | gzip` 在线热备并校验压缩完整性，自动清理超期备份。

## 恢复

```bash
cd /opt/niuniu/src/deploy
docker compose stop collector api
gunzip -c /opt/niuniu/backups/niuniu-YYYYMMDD-HHMM.sql.gz | docker exec -i niuniu-postgres-1 psql -U niuniu -d niuniu
docker compose up -d
curl -fsS http://127.0.0.1:3210/api/health
```

## 迁移到新机

1. 旧机停采集/API，或先做一次在线备份。
2. `rsync -av /opt/niuniu/ 新机:/opt/niuniu/`（至少包含 `src/`、`data/`、`deploy/.env`、`caddy/`）。
3. 新机 `cd /opt/niuniu/src/deploy && docker compose up -d`，检查 `docker compose ps` 与健康检查。
4. 确认新机正常后修改 DNS 指向新机公网 IP。

## 防火墙 / 端口

只放行 SSH、80/tcp、443/tcp、443/udp（HTTP/3）。`3210` 只绑定 `127.0.0.1`，不要对外放行。

## 时区

`TZ=Asia/Shanghai`（compose 与镜像均设置），容器内时间与业务统计日界一致。

## API 版本前缀

`/api/v1/...` 与 `/api/...` 完全等价（`/api/v1/health`、`/api/v1/overview`、`/api/v1/room/:id`、`/api/v1/users`、`/api/v1/user/:uid`），预留给未来微信小程序使用。

## SSH 加固建议

- 使用密钥登录，关闭密码登录：`PasswordAuthentication no`。
- 禁止 root 直接登录（`PermitRootLogin no` 或限制来源）。
- 可修改默认端口并配合防火墙/安全组只放行必要来源。
- 开启 `fail2ban` 防暴力破解。

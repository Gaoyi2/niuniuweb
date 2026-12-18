#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

TAG="${1:-latest}"
if [ ! -f .env ]; then
  cp .env.example .env
  echo "[deploy] created .env from .env.example"
fi
sed -i "s/^TAG=.*/TAG=$TAG/" .env
if ! grep -q '^TAG=' .env; then
  echo "TAG=$TAG" >> .env
fi

echo "[deploy] TAG=$TAG"
docker compose build --pull
docker compose up -d
docker compose ps

echo "[deploy] waiting for api health on 127.0.0.1:3210 ..."
ok=0
for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:3210/api/health -o /dev/null 2>/dev/null; then
    ok=1
    break
  fi
  sleep 1
done
if [ "$ok" -ne 1 ]; then
  echo "[deploy] ERROR: api health check failed after 30s" >&2
  docker compose ps >&2 || true
  exit 1
fi
curl -fsS http://127.0.0.1:3210/api/health
echo
echo "[deploy] ok (TAG=$TAG)"

#!/usr/bin/env bash
# Host a DEN game server from this machine on a public wss:// address.
#
#   pnpm serve
#
# Starts Postgres (Docker, data kept in a named volume), the game server on
# 127.0.0.1:8787, and an ngrok tunnel on DEN_PUBLIC_DOMAIN. Ctrl-C stops all of
# it. One-time setup is in the README ("Hosting from your laptop").
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$ROOT/.env"
PG_CONTAINER=den-postgres
PG_VOLUME=den_pgdata
PG_PORT=54329
PORT="${PORT:-8787}"

die() { echo "serve: $*" >&2; exit 1; }

[[ -f "$ENV_FILE" ]] || die "missing .env (copy .env.example)"
set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a

if (exec 3<>"/dev/tcp/127.0.0.1/${PORT}") 2>/dev/null; then
  die "port $PORT is already in use (another DEN server running?)"
fi
[[ -n "${DEN_PUBLIC_DOMAIN:-}" ]] || die "set DEN_PUBLIC_DOMAIN in .env (your ngrok static domain)"
command -v ngrok >/dev/null || die "ngrok is not installed"
command -v docker >/dev/null || die "docker is not installed"

# A stable secret keeps player sessions valid across restarts. Generated once
# and stored in the gitignored .env.
if [[ -z "${TOKEN_SECRET:-}" ]]; then
  TOKEN_SECRET="$(openssl rand -base64 48 | tr -d '\n')"
  printf '\nTOKEN_SECRET=%s\n' "$TOKEN_SECRET" >> "$ENV_FILE"
  echo "serve: generated TOKEN_SECRET in .env"
fi
if [[ -z "${POSTGRES_PASSWORD:-}" ]]; then
  POSTGRES_PASSWORD="$(openssl rand -hex 24)"
  printf 'POSTGRES_PASSWORD=%s\n' "$POSTGRES_PASSWORD" >> "$ENV_FILE"
fi

# Postgres, loopback only.
if ! docker container inspect "$PG_CONTAINER" >/dev/null 2>&1; then
  docker run -d --name "$PG_CONTAINER" \
    -e POSTGRES_USER=den -e POSTGRES_DB=den -e POSTGRES_PASSWORD="$POSTGRES_PASSWORD" \
    -v "$PG_VOLUME":/var/lib/postgresql/data \
    -p "127.0.0.1:$PG_PORT:5432" \
    postgres:17-alpine >/dev/null
elif [[ "$(docker container inspect -f '{{.State.Running}}' "$PG_CONTAINER")" != true ]]; then
  docker start "$PG_CONTAINER" >/dev/null
fi
# First run pulls the image and initialises the cluster; allow 2 minutes.
for _ in $(seq 1 120); do
  docker exec "$PG_CONTAINER" pg_isready -U den -d den >/dev/null 2>&1 && break
  sleep 1
done
docker exec "$PG_CONTAINER" pg_isready -U den -d den >/dev/null 2>&1 || die "postgres did not start"

export NODE_ENV=production PORT TOKEN_SECRET TRUST_PROXY=1 \
  DATABASE_URL="postgres://den:$POSTGRES_PASSWORD@127.0.0.1:$PG_PORT/den"

pids=()
cleanup() {
  trap - INT TERM EXIT
  echo
  echo "serve: stopping"
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
  wait 2>/dev/null || true
  docker stop "$PG_CONTAINER" >/dev/null 2>&1 || true
}
trap cleanup INT TERM EXIT

(cd "$ROOT/apps/server" && exec pnpm --silent start) &
pids+=($!)

for _ in $(seq 1 30); do
  (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null && break
  sleep 1
done

ngrok http "$PORT" --url "https://$DEN_PUBLIC_DOMAIN" --log stdout --log-level warn &
pids+=($!)

echo "serve: players connect to wss://$DEN_PUBLIC_DOMAIN (Ctrl-C to stop)"
wait -n "${pids[@]}"

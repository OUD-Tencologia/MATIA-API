#!/usr/bin/env bash
# Ambiente local de desenvolvimento:
#   - Postgres, Redis e MinIO locais (compose.dev.yml), em portas que não colidem com outros projetos
#   - Túnel SSH para o RAG da VPS em http://localhost:4001 (precisa da VPN)
#   - Backend no host com hot reload (tsx watch)
#
#   npm run dev:local            (Ctrl+C encerra backend e túnel; a infra continua de pé)
#   npm run dev:infra:down       (derruba a infra)
#
# Variáveis daqui sobrescrevem o .env (o dotenv não sobrescreve o que já está no ambiente).
# A MATIA_RAG_API_KEY do .env precisa ser a mesma da VPS.
# Atenção: o RAG é o de PRODUÇÃO — perguntas e uploads usam o corpus e os registros reais.
set -euo pipefail
cd "$(dirname "$0")/.."

export DEV_DB_PORT="${DEV_DB_PORT:-5433}"
export DEV_REDIS_PORT="${DEV_REDIS_PORT:-6380}"
export DEV_MINIO_PORT="${DEV_MINIO_PORT:-9000}"
export DEV_MINIO_CONSOLE_PORT="${DEV_MINIO_CONSOLE_PORT:-9001}"
RAG_HOST="${RAG_SSH_HOST:-matia@192.168.17.16}"
RAG_PORT="${RAG_LOCAL_PORT:-4001}"

echo "▶ Infra local (postgres :$DEV_DB_PORT, redis :$DEV_REDIS_PORT, minio :$DEV_MINIO_PORT/:$DEV_MINIO_CONSOLE_PORT)"
docker compose -f compose.dev.yml up -d --wait postgres redis minio

TUNNEL_PID=""
if (exec 3<>"/dev/tcp/127.0.0.1/$RAG_PORT") 2>/dev/null; then
  echo "▶ Porta $RAG_PORT já está aberta — usando o túnel/serviço existente"
else
  echo "▶ Túnel para o RAG: localhost:$RAG_PORT → $RAG_HOST"
  ssh -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -o ConnectTimeout=8 \
      -L "127.0.0.1:$RAG_PORT:127.0.0.1:4001" "$RAG_HOST" &
  TUNNEL_PID=$!
  for _ in $(seq 1 20); do
    (exec 3<>"/dev/tcp/127.0.0.1/$RAG_PORT") 2>/dev/null && break
    kill -0 "$TUNNEL_PID" 2>/dev/null || { echo "✖ Túnel falhou. A VPN está conectada?"; exit 1; }
    sleep 0.5
  done
fi
trap '[ -n "$TUNNEL_PID" ] && kill "$TUNNEL_PID" 2>/dev/null; true' EXIT INT TERM

if curl -fsS -m 5 "http://127.0.0.1:$RAG_PORT/health" >/dev/null 2>&1; then
  echo "✔ RAG respondeu em /health"
else
  echo "⚠ RAG não respondeu em /health (seguindo mesmo assim)"
fi

export DB_HOST=localhost DB_PORT="$DEV_DB_PORT"
export REDIS_URL="redis://localhost:$DEV_REDIS_PORT"
export MINIO_ENDPOINT=localhost MINIO_PORT="$DEV_MINIO_PORT" MINIO_USE_SSL=false
export MINIO_PUBLIC_HOST=localhost MINIO_PUBLIC_PORT="$DEV_MINIO_PORT" MINIO_PUBLIC_USE_SSL=false
export MATIA_RAG_BASE_URL="http://localhost:$RAG_PORT"

echo "▶ Migrations"
npx tsx scripts/runMigrations.ts 2>&1 | grep -E "migrat|Falha|✅" || true

echo "▶ Backend em http://localhost:3002"
npx tsx watch src/server.ts

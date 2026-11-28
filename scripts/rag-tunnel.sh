#!/usr/bin/env bash
# Túnel SSH até o RAG da VPS: deixa o RAG de produção acessível em http://localhost:4001
# para testar o backend localmente. Precisa da VPN conectada e de acesso SSH à VPS.
#   npm run rag:tunnel      (Ctrl+C para fechar)
# No .env local: MATIA_RAG_BASE_URL=http://localhost:4001 e a MATIA_RAG_API_KEY da VPS.
# Atenção: é o RAG de PRODUÇÃO — as perguntas usam o corpus e os registros reais.
set -euo pipefail
HOST="${RAG_SSH_HOST:-matia@192.168.17.16}"
PORTA="${RAG_LOCAL_PORT:-4001}"
echo "Túnel: http://localhost:$PORTA → RAG em $HOST (Ctrl+C para sair)"
exec ssh -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -L "$PORTA:127.0.0.1:4001" "$HOST"

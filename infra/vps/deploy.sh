#!/usr/bin/env bash
# Deploy de um serviço do MATIA na VPS — chamado pelos workflows (runner self-hosted).
#   bash deploy.sh server     # backend (MATIA-API) + infraestrutura (compose, nginx, certificados)
#   bash deploy.sh frontend   # frontend (matiaai)
#
# Passos: atualiza o código → (backend) sincroniza a infraestrutura → testes (docker build --target test)
# → guarda a imagem atual → build e sobe → health check → se falhar, volta a versão anterior.
set -euo pipefail

SERVICO="${1:?uso: deploy.sh server|frontend}"
STACK="${MATIA_STACK_DIR:-$HOME/matia}"
case "$SERVICO" in
  server)   REPO="$STACK/backend";  SAUDE="/api/health" ;;
  frontend) REPO="$STACK/frontend"; SAUDE="/" ;;
  *) echo "serviço inválido: $SERVICO" >&2; exit 2 ;;
esac
IMAGEM="matia-$SERVICO"   # nome que o compose dá à imagem (projeto "matia")

log() { echo "[$(date '+%H:%M:%S')] $*"; }

# Um deploy por vez (backend e frontend usam o mesmo compose)
exec 9>"$STACK/.deploy.lock"
log "Aguardando outros deploys..."; flock 9

# ── 1. Código ─────────────────────────────────────────
cd "$REPO"
ANTES=$(git rev-parse HEAD)
git fetch --quiet origin main
git reset --quiet --hard origin/main
DEPOIS=$(git rev-parse HEAD)
log "$SERVICO: ${ANTES:0:7} → ${DEPOIS:0:7}"

# ── 2. Infraestrutura (versionada em MATIA-API/infra/vps) ─
INFRA_MUDOU=0
BACKUP="$STACK/.backup-infra/$(date +%Y%m%d-%H%M%S)"
restaurar_infra() {
  [[ $INFRA_MUDOU -eq 1 ]] || return 0
  log "Restaurando compose.yml e nginx.conf anteriores"
  cp "$BACKUP"/* "$STACK"/
  (cd "$STACK" && docker compose up -d --force-recreate nginx) || true
}
if [[ "$SERVICO" == server ]]; then
  for f in compose.yml nginx.conf; do
    if ! cmp -s "$REPO/infra/vps/$f" "$STACK/$f"; then
      mkdir -p "$BACKUP"; [[ -f "$STACK/$f" ]] && cp "$STACK/$f" "$BACKUP/$f"
      cp "$REPO/infra/vps/$f" "$STACK/$f"
      INFRA_MUDOU=1; log "Infra atualizada: $f (backup em $BACKUP)"
    fi
  done
  if [[ ! -f "$STACK/certs/matia.crt" ]]; then
    log "Gerando certificados HTTPS (CA interna)"
    CERTS_DIR="$STACK/certs" bash "$REPO/infra/vps/gerar-certificados.sh"
  fi
fi

# ── 3. Testes ─────────────────────────────────────────
log "Testes (docker build --target test)"
if ! docker build --quiet --target test -t "$IMAGEM-test" "$REPO" >/dev/null; then
  log "TESTES FALHARAM — nada foi publicado"
  git reset --quiet --hard "$ANTES"; restaurar_infra; exit 1
fi

# ── 4. Build e publicação (guardando a imagem atual) ──
docker image inspect "$IMAGEM:latest" >/dev/null 2>&1 && docker tag "$IMAGEM:latest" "$IMAGEM:rollback"
cd "$STACK"
log "Build de $SERVICO"
docker compose build "$SERVICO"
docker compose up -d "$SERVICO"
[[ $INFRA_MUDOU -eq 1 ]] && { log "Recriando nginx (configuração nova)"; docker compose up -d --force-recreate nginx; }

# ── 5. Health check (pelo nginx, como o usuário acessa) ─
saudavel() {
  curl -fsk --max-time 5 "https://127.0.0.1$SAUDE" >/dev/null 2>&1 ||
  curl -fs  --max-time 5 -o /dev/null "http://127.0.0.1$SAUDE" 2>/dev/null
}
for i in $(seq 1 30); do
  if saudavel; then
    log "OK: $SERVICO respondendo em $SAUDE"
    docker image prune -f >/dev/null; docker builder prune -f --filter until=168h >/dev/null
    exit 0
  fi
  sleep 3
done

# ── 6. Rollback ───────────────────────────────────────
log "HEALTH CHECK FALHOU — voltando para a versão anterior"
docker compose logs --tail 40 "$SERVICO" || true
if docker image inspect "$IMAGEM:rollback" >/dev/null 2>&1; then
  docker tag "$IMAGEM:rollback" "$IMAGEM:latest"
  docker compose up -d --no-build "$SERVICO"
fi
restaurar_infra
git -C "$REPO" reset --quiet --hard "$ANTES"
exit 1

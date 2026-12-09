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
  (cd "$STACK" && docker compose up -d --no-build minio && docker compose up -d --force-recreate nginx) || true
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
  docker rmi -f "$IMAGEM-test" >/dev/null 2>&1 || true
  git reset --quiet --hard "$ANTES"; restaurar_infra; exit 1
fi
# A imagem de teste (o front tem Chromium: ~3 GB) não é mais necessária
docker rmi -f "$IMAGEM-test" >/dev/null 2>&1 || true

# Disco: o MinIO recusa uploads e o Postgres pode falhar se o disco encher
LIVRE_GB=$(df -BG --output=avail "$STACK" | tail -1 | tr -dc '0-9')
if (( LIVRE_GB < 3 )); then
  log "Pouco espaço em disco (${LIVRE_GB} GB) — limpando cache de build antes de continuar"
  docker builder prune -af >/dev/null
fi

# ── 4. Build e publicação (guardando a imagem atual) ──
docker image inspect "$IMAGEM:latest" >/dev/null 2>&1 && docker tag "$IMAGEM:latest" "$IMAGEM:rollback"
cd "$STACK"
log "Build de $SERVICO"
docker compose build "$SERVICO"

# Migrations (backend): com a imagem NOVA, antes de trocar o container. Se falharem, a versão atual
# continua no ar. O schema não é mais alterado no boot (sync alter foi removido).
if [[ "$SERVICO" == server ]]; then
  mkdir -p "$STACK/.backup-db"
  DUMP="$STACK/.backup-db/matia-$(date +%Y%m%d-%H%M%S)-${ANTES:0:7}.sql.gz"
  log "Backup do banco: $DUMP"
  docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB"' | gzip > "$DUMP"
  ls -1t "$STACK"/.backup-db/matia-*.sql.gz | tail -n +6 | xargs -r rm -f   # guarda os 5 últimos
  log "Migrations"
  if ! docker compose run --rm --no-deps "$SERVICO" npm run -s migrate; then
    log "MIGRATIONS FALHARAM — versão atual mantida no ar (backup em $DUMP)"
    git -C "$REPO" reset --quiet --hard "$ANTES"; restaurar_infra; exit 1
  fi
fi

docker compose up -d "$SERVICO"
if [[ $INFRA_MUDOU -eq 1 ]]; then
  # Spec 005: o compose também define o MinIO (portas); "up -d" só recria se a configuração mudou
  log "Aplicando compose ao MinIO e recriando nginx (configuração nova)"
  docker compose up -d --no-build minio
  docker compose up -d --force-recreate nginx
fi

# ── 5. Health check (pelo nginx, como o usuário acessa) ─
saudavel() {
  curl -fsk --max-time 5 "https://127.0.0.1$SAUDE" >/dev/null 2>&1 ||
  curl -fs  --max-time 5 -o /dev/null "http://127.0.0.1$SAUDE" 2>/dev/null
}
for i in $(seq 1 30); do
  if saudavel; then
    log "OK: $SERVICO respondendo em $SAUDE"
    # Limpa imagens sem uso e TODO o cache de build (chegou a 4 GB e encheu o disco em 28/11)
    docker image prune -f >/dev/null; docker builder prune -af >/dev/null
    log "Disco livre: $(df -h --output=avail "$STACK" | tail -1 | tr -d ' ')"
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

# Infraestrutura da VPS (192.168.17.16)

Tudo o que roda em `~/matia` na VPS, versionado aqui. O deploy copia `compose.yml` e
`nginx.conf` para `~/matia` quando mudam (com backup em `~/matia/.backup-infra/`).
Segredos ficam **só** no `~/matia/.env` da VPS.

| Arquivo | Para quê |
|---------|----------|
| `deploy.sh` | Deploy de `server` ou `frontend`: código → infra → testes → build → health check → rollback |
| `compose.yml` | Stack (nginx, frontend, server, postgres, redis, minio) + configurações não secretas |
| `nginx.conf` | HTTPS (CA interna), redireciona http → https, `/api/` → backend, `/matia-documentos/` → MinIO |
| `gerar-certificados.sh` | Cria a CA interna e o certificado do IP (o deploy roda se `~/matia/certs` não existir) |
| `INSTALAR-CA.md` | Como instalar `~/matia/certs/ca.crt` nos computadores dos usuários |

## Deploy automático

Push na `main` de **MATIA-API** ou **matiaai** → workflow "Deploy na VPS" → runner self-hosted
da VPS → `deploy.sh`. Não é preciso acessar a VPS. Para repetir um deploy: Actions → Deploy na
VPS → Run workflow.

## Runners (um por repositório)

| Pasta na VPS | Repositório | Nome |
|--------------|-------------|------|
| `~/actions-runner` | OUD-Tencologia/matiaai | `matia` |
| `~/actions-runner-api` | OUD-Tencologia/MATIA-API | `matia-api` |

Rodam como serviço do systemd (voltam sozinhos após reboot). Instalação, uma vez, com sudo:

```bash
cd ~/actions-runner     && sudo ./svc.sh install matia && sudo ./svc.sh start
cd ~/actions-runner-api && sudo ./svc.sh install matia && sudo ./svc.sh start
```

Status: `sudo ./svc.sh status` em cada pasta, ou em GitHub → Settings → Actions → Runners.

## Variáveis que o código lê (além das do .env)

Definidas no `compose.yml`: `FRONTEND_URL`, `MINIO_PUBLIC_HOST/PORT/USE_SSL`, `MATIA_RAG_BASE_URL`.

## MinIO

A imagem `minio/minio` foi removida do Docker Hub. A VPS usa a cópia local (`pull_policy: never`).
Backup da imagem: `~/backups/minio-image.tar.gz` (restaurar com `docker load < arquivo`).

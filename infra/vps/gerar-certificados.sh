#!/usr/bin/env bash
# Gera uma autoridade certificadora (CA) interna do MATIA e o certificado HTTPS do servidor.
# Uso (na VPS):  bash gerar-certificados.sh [IP] [nome]   → arquivos em ~/matia/certs
#
#   ca.crt      → instalar nos computadores dos usuários (uma vez). Pode ser distribuído.
#   ca.key      → NUNCA sai da VPS (quem tiver essa chave pode emitir certificados confiáveis).
#   matia.crt / matia.key → usados pelo nginx.
#
# Rodar de novo renova só o certificado do servidor (a CA é reaproveitada se existir).
set -euo pipefail

IP="${1:-192.168.17.16}"
NOME="${2:-matia}"
DIR="${CERTS_DIR:-$HOME/matia/certs}"
mkdir -p "$DIR" && chmod 700 "$DIR" && cd "$DIR"

if [[ ! -f ca.key ]]; then
  echo "→ Criando a CA interna (válida por 10 anos)"
  openssl req -x509 -new -nodes -newkey rsa:4096 -sha256 -days 3650 \
    -keyout ca.key -out ca.crt -subj "/O=MATIA/CN=MATIA CA interna"
  chmod 600 ca.key
fi

echo "→ Emitindo o certificado do servidor para IP:$IP e DNS:$NOME (válido por 825 dias)"
openssl req -new -nodes -newkey rsa:2048 -keyout matia.key -out matia.csr -subj "/O=MATIA/CN=$IP"
cat > matia.ext <<EXT
basicConstraints=CA:FALSE
keyUsage=digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=IP:$IP,DNS:$NOME,DNS:localhost
EXT
openssl x509 -req -in matia.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
  -out matia.crt -days 825 -sha256 -extfile matia.ext
rm -f matia.csr matia.ext
chmod 644 matia.crt ca.crt && chmod 600 matia.key

echo
openssl x509 -in matia.crt -noout -subject -enddate -ext subjectAltName
echo
echo "Pronto. Distribua $DIR/ca.crt para os usuários (veja INSTALAR-CA.md)."

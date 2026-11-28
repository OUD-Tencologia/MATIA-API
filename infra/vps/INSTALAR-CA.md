# Instalar o certificado do MATIA no computador

O MATIA usa um certificado HTTPS emitido por uma autoridade interna ("MATIA CA interna"),
porque ainda não há domínio. Cada computador que acessa o sistema precisa confiar nessa
autoridade **uma vez**. Sem isso o navegador mostra "Sua conexão não é particular" e o
microfone (pergunta por voz) não funciona.

Arquivo: `ca.crt` (peça ao administrador). Ele não é secreto.

## Windows (Chrome e Edge)
1. Dê dois cliques em `ca.crt` → **Instalar certificado…**
2. **Máquina local** (ou Usuário atual) → Avançar.
3. **Colocar todos os certificados no repositório a seguir** → Procurar →
   **Autoridades de Certificação Raiz Confiáveis** → OK → Avançar → Concluir.
4. Feche e abra o navegador. Acesse **https://192.168.17.16**.

## Linux (Ubuntu) — Chrome/Chromium
```bash
sudo cp ca.crt /usr/local/share/ca-certificates/matia-ca.crt && sudo update-ca-certificates
# O Chrome no Linux usa um repositório próprio:
sudo apt install -y libnss3-tools
certutil -d sql:$HOME/.pki/nssdb -A -t "C,," -n "MATIA CA interna" -i ca.crt
```
(Chromium instalado via snap: `certutil -d sql:$HOME/snap/chromium/current/.pki/nssdb ...`)

## macOS
Dê dois cliques em `ca.crt` → Acesso às Chaves abre → no item "MATIA CA interna", abra
**Confiar** → "Ao usar este certificado": **Sempre confiar**.

## Firefox (qualquer sistema)
Configurações → Privacidade e Segurança → Certificados → **Ver certificados** →
Autoridades → **Importar** → `ca.crt` → marque "Confiar nesta CA para identificar sites".

## Conferir
Abra https://192.168.17.16 — o cadeado aparece sem aviso. No chat, o botão do microfone
pede permissão de uso do microfone na primeira vez.

/**
 * TRUST_PROXY (spec 004, research R4): quantos proxies à frente da API são confiáveis para informar o IP real
 * do cliente em X-Forwarded-For, ou a lista de IPs/CIDR desses proxies.
 *  - vazio → false (não confia: request.ip é quem conectou; desenvolvimento)
 *  - "1"   → confia só no último salto (o nginx da VPS, que substitui o X-Forwarded-For pelo $remote_addr)
 *  - "172.18.0.0/16,127.0.0.1" → confia nesses endereços
 *
 * Spec 005: a partir do Fastify 5.12 um número em `trustProxy` passou a não confiar em ninguém (o Fastify não
 * consegue validar quem conectou só pela contagem de saltos). A contagem vira aqui uma função explícita com a
 * semântica anterior: confia nos N saltos mais próximos. É seguro na VPS porque a porta da API não é publicada
 * (compose.yml): só o nginx, na rede interna do Docker, conecta direto na API.
 */
export type TrustProxy = boolean | string[] | ((endereco: string, salto: number) => boolean)

export function trustProxyFromEnv(valor: string | undefined): TrustProxy {
  const texto = (valor ?? '').trim()
  if (!texto) return false
  if (/^\d+$/.test(texto)) {
    const saltos = Number(texto)
    if (saltos === 0) return false
    return (_endereco: string, salto: number) => salto < saltos
  }
  return texto.split(',').map((item) => item.trim()).filter(Boolean)
}

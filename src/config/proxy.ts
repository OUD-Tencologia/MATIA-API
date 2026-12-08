/**
 * TRUST_PROXY (spec 004, research R4): quantos proxies à frente da API são confiáveis para informar o IP real
 * do cliente em X-Forwarded-For, ou a lista de IPs/CIDR desses proxies.
 *  - vazio → false (não confia: request.ip é quem conectou; desenvolvimento)
 *  - "1"   → confia só no último salto (o nginx da VPS, que substitui o X-Forwarded-For pelo $remote_addr)
 *  - "172.18.0.0/16,127.0.0.1" → confia nesses endereços
 */
export function trustProxyFromEnv(valor: string | undefined): boolean | number | string[] {
  const texto = (valor ?? '').trim()
  if (!texto) return false
  if (/^\d+$/.test(texto)) return Number(texto)
  return texto.split(',').map((item) => item.trim()).filter(Boolean)
}

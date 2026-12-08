import { DashboardRepository, type DashboardOperationRow } from '../repositories/DashboardRepository.js'
import { totalTokens } from './rag/ragMetadata.js'

/** Spec 004 — painel (contracts/api.md A.1, data-model.md §Indicadores). */
export type DashboardPeriod = '7d' | '30d' | '90d' | '1y'
export type DashboardBucket = 'day' | 'week' | 'month'

export interface DashboardViewer {
  role: string
  companyId: string | null
}

export interface DashboardTotals {
  queries: number
  tokens: number
  cost_brl: number
  pending_cost_queries: number
  active_users: number
}

export interface DashboardSeriesPoint {
  start: string
  queries: number
  tokens: number
  cost_brl: number
  pending_cost_queries: number
}

export interface DashboardRecentItem {
  operation_id: string
  user: { id: string; nome: string | null }
  kind: string
  tokens: number
  cost_brl: number | null
  created_at: string
}

export interface DashboardData {
  period: { key: DashboardPeriod; from: string; to: string; bucket: DashboardBucket }
  scope: { company_id: string | null; all_companies: boolean; reason: 'NO_COMPANY' | null }
  summary: DashboardTotals
  previous: DashboardTotals
  series: DashboardSeriesPoint[]
  recent: DashboardRecentItem[]
}

const DIA = 24 * 60 * 60 * 1000
const PERIODOS: Record<DashboardPeriod, { dias: number; bucket: DashboardBucket }> = {
  '7d': { dias: 7, bucket: 'day' },
  '30d': { dias: 30, bucket: 'day' },
  '90d': { dias: 90, bucket: 'week' },
  '1y': { dias: 365, bucket: 'month' },
}
const RECENTES = 10

const fuso = () => process.env['APP_TIMEZONE'] || 'America/Cuiaba'

export const DashboardService = {
  async build(
    viewer: DashboardViewer,
    period: DashboardPeriod,
    requestedCompanyId: string | undefined,
    now: Date = new Date()
  ): Promise<DashboardData> {
    const { dias, bucket } = PERIODOS[period]
    const to = now
    const from = new Date(to.getTime() - dias * DIA)
    const previousFrom = new Date(from.getTime() - dias * DIA)
    const tz = fuso()

    // Escopo pelo papel (Princípio III): ADMIN sempre a empresa do token; company_id da query só vale para SUPER-ADMIN
    const superAdmin = viewer.role === 'SUPER-ADMIN'
    const companyId = superAdmin ? requestedCompanyId : (viewer.companyId ?? undefined)
    const semEmpresa = !superAdmin && !companyId
    const scope: DashboardData['scope'] = semEmpresa
      ? { company_id: null, all_companies: false, reason: 'NO_COMPANY' }
      : { company_id: companyId ?? null, all_companies: !companyId, reason: null }

    const linhas = semEmpresa ? [] : await DashboardRepository.completedOperations(previousFrom, to, companyId)
    const atuais = linhas.filter((l) => l.created_at >= from)
    const anteriores = linhas.filter((l) => l.created_at < from)

    const recentesOps = [...atuais].sort((a, b) => b.created_at.getTime() - a.created_at.getTime()).slice(0, RECENTES)
    const nomes = await DashboardRepository.userNames([...new Set(recentesOps.map((o) => o.user_id))])

    return {
      period: { key: period, from: from.toISOString(), to: to.toISOString(), bucket },
      scope,
      summary: totais(atuais),
      previous: totais(anteriores),
      series: serie(atuais, from, to, bucket, tz),
      recent: recentesOps.map((o) => ({
        operation_id: o.id,
        user: { id: o.user_id, nome: nomes.get(o.user_id) ?? null },
        kind: o.kind,
        tokens: totalTokens(o.usage),
        cost_brl: o.cost_brl === null ? null : arredonda(o.cost_brl),
        created_at: o.created_at.toISOString(),
      })),
    }
  },
}

function totais(ops: DashboardOperationRow[]): DashboardTotals {
  const base = somar(ops)
  return { ...base, active_users: new Set(ops.map((o) => o.user_id)).size }
}

function somar(ops: DashboardOperationRow[]): Omit<DashboardTotals, 'active_users'> {
  let tokens = 0
  let custo = 0
  let pendentes = 0
  for (const o of ops) {
    tokens += totalTokens(o.usage)
    if (o.cost_brl === null) pendentes++
    else custo += o.cost_brl
  }
  return { queries: ops.length, tokens, cost_brl: arredonda(custo), pending_cost_queries: pendentes }
}

/** Evita ruído de ponto flutuante na soma; a tela arredonda a 2 casas. */
const arredonda = (v: number) => Math.round(v * 1e8) / 1e8

// ---------------------------------------------------------------------------------------------
// Série: todos os intervalos do período (dia, semana ISO ou mês), nas datas do fuso APP_TIMEZONE
// ---------------------------------------------------------------------------------------------

interface DataLocal {
  y: number
  m: number // 1-12
  d: number
}

function serie(ops: DashboardOperationRow[], from: Date, to: Date, bucket: DashboardBucket, tz: string): DashboardSeriesPoint[] {
  const inicios: DataLocal[] = []
  let atual = truncar(dataLocal(from, tz), bucket)
  while (meiaNoiteUtc(atual, tz) < to.getTime()) {
    inicios.push(atual)
    atual = avancar(atual, bucket)
  }
  const grupos = new Map<string, DashboardOperationRow[]>(inicios.map((d) => [chave(d), []]))
  for (const o of ops) grupos.get(chave(truncar(dataLocal(o.created_at, tz), bucket)))?.push(o)
  return inicios.map((d) => ({ start: new Date(meiaNoiteUtc(d, tz)).toISOString(), ...somar(grupos.get(chave(d)) ?? []) }))
}

const chave = (d: DataLocal) => `${d.y}-${d.m}-${d.d}`

function dataLocal(instante: Date, tz: string): DataLocal {
  const partes = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(instante)
  const valor = (t: string) => Number(partes.find((p) => p.type === t)?.value)
  return { y: valor('year'), m: valor('month'), d: valor('day') }
}

/** Calendário puro (sem fuso): aritmética em UTC sobre a data local. */
function calendario(d: DataLocal): Date {
  return new Date(Date.UTC(d.y, d.m - 1, d.d))
}

function deCalendario(c: Date): DataLocal {
  return { y: c.getUTCFullYear(), m: c.getUTCMonth() + 1, d: c.getUTCDate() }
}

function truncar(d: DataLocal, bucket: DashboardBucket): DataLocal {
  if (bucket === 'month') return { y: d.y, m: d.m, d: 1 }
  if (bucket === 'week') {
    const c = calendario(d)
    const desdeSegunda = (c.getUTCDay() + 6) % 7 // semana ISO começa na segunda
    return deCalendario(new Date(c.getTime() - desdeSegunda * DIA))
  }
  return d
}

function avancar(d: DataLocal, bucket: DashboardBucket): DataLocal {
  if (bucket === 'month') return d.m === 12 ? { y: d.y + 1, m: 1, d: 1 } : { y: d.y, m: d.m + 1, d: 1 }
  return deCalendario(new Date(calendario(d).getTime() + (bucket === 'week' ? 7 : 1) * DIA))
}

/** Instante UTC da meia-noite local da data `d` no fuso `tz`. */
function meiaNoiteUtc(d: DataLocal, tz: string): number {
  const ingenuo = calendario(d).getTime()
  const primeira = ingenuo - deslocamento(ingenuo, tz)
  // reaplica com o deslocamento do próprio instante (troca de horário de verão)
  return ingenuo - deslocamento(primeira, tz)
}

/** Deslocamento do fuso em ms (local − UTC) no instante dado. */
function deslocamento(instante: number, tz: string): number {
  const partes = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(instante))
  const v = (t: string) => Number(partes.find((p) => p.type === t)?.value)
  const comoUtc = Date.UTC(v('year'), v('month') - 1, v('day'), v('hour'), v('minute'), v('second'))
  return comoUtc - Math.floor(instante / 1000) * 1000
}

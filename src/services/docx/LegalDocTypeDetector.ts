/**
 * Detecta o tipo de peça jurídica num texto (spec 001, research.md R6; data-model.md "Tipos de peça").
 * Função pura, sem IA: palavras-chave normalizadas (minúsculas, sem acento).
 *
 *  - Na PERGUNTA do usuário: só classifica quando há intenção de redigir ("redija", "gere",
 *    "elabore"...), para "o que é uma contestação?" não virar pedido de contestação.
 *  - Na RESPOSTA da IA: olha o começo do texto (primeiro título e primeiras linhas).
 */

export const LEGAL_DOC_TYPES = [
  'contestacao',
  'peticao_inicial',
  'peticao',
  'defesa',
  'minuta',
  'recurso',
  'parecer',
  'contrato',
  'outro',
] as const

export type LegalDocType = (typeof LEGAL_DOC_TYPES)[number]

export const LEGAL_DOC_TYPE_LABELS: Record<LegalDocType, string> = {
  contestacao: 'Contestação',
  peticao_inicial: 'Petição Inicial',
  peticao: 'Petição',
  defesa: 'Defesa',
  minuta: 'Minuta',
  recurso: 'Recurso',
  parecer: 'Parecer',
  contrato: 'Contrato',
  outro: 'Documento',
}

/**
 * Spec 007: tipos de documento gerado que não são peças (não entram na detecção nem nos textos
 * prontos). Aceitos no registro e no filtro de "Meus Documentos".
 */
export const NON_PIECE_DOC_TYPES = ['degravacao'] as const
export type NonPieceDocType = (typeof NON_PIECE_DOC_TYPES)[number]
export const NON_PIECE_DOC_TYPE_LABELS: Record<NonPieceDocType, string> = { degravacao: 'Degravação' }

/** Ordem importa: o mais específico primeiro ("petição inicial" antes de "petição"). */
const REGRAS: Array<[LegalDocType, RegExp]> = [
  ['peticao_inicial', /\b(peticao inicial|exordial|peca inaugural)\b/],
  ['contestacao', /\bcontestac(ao|oes)\b/],
  [
    'recurso',
    /\b(recurso|recursos|apelacao|agravo( de instrumento| interno)?|embargos de declaracao|contrarrazoes|razoes recursais|recurso (especial|extraordinario|ordinario|inominado))\b/,
  ],
  ['defesa', /\b(defesa( previa| administrativa)?|resposta a acusacao|impugnacao|memoriais)\b/],
  ['parecer', /\bparecer( juridico)?\b/],
  ['contrato', /\b(contrato|minuta de contrato|instrumento particular)\b/],
  ['minuta', /\bminuta\b/],
  ['peticao', /\b(peticao|peticoes|requerimento|manifestacao)\b/],
]

const INTENCAO_REDIGIR =
  /\b(redij\w*|redigir|elabor\w*|ger[ae]\w*|fa(ca|z|zer)|escrev\w*|prepar\w*|minut\w*|mont\w*|cri[ae]\w*|draft|produz\w*|formul\w*|quero (uma|um)|preciso de (uma|um))\b/

const PECA_GENERICA = /\b(peca( juridica| processual)?|documento juridico)\b/

export function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
}

function classificar(texto: string): LegalDocType | null {
  for (const [tipo, regra] of REGRAS) if (regra.test(texto)) return tipo
  return null
}

export class LegalDocTypeDetector {
  /** Tipo pedido na pergunta do usuário, ou null se não for um pedido de redação. */
  static detectFromQuestion(pergunta: string | null | undefined): LegalDocType | null {
    if (!pergunta) return null
    const t = normalizar(pergunta)
    if (!INTENCAO_REDIGIR.test(t)) return null
    return classificar(t) ?? (PECA_GENERICA.test(t) ? 'outro' : null)
  }

  /**
   * Tipo da peça na resposta da IA: primeiro pelo título (linha em markdown com #, ou em maiúsculas),
   * depois pelas primeiras linhas. Respostas explicativas comuns devolvem null.
   */
  static detectFromAnswer(resposta: string | null | undefined): LegalDocType | null {
    if (!resposta) return null
    const linhas = resposta.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 12)
    const titulos = linhas.filter((l) => /^#{1,3}\s/.test(l) || (/^[^a-z]{6,}$/.test(l) && /[A-ZÀ-Ú]{4}/.test(l)))
    for (const titulo of titulos) {
      const tipo = classificar(normalizar(titulo.replace(/^#+\s*/, '')))
      if (tipo) return tipo
    }
    // Sem título: o começo do texto precisa ter cara de peça (endereçamento ou qualificação)
    const inicio = normalizar(linhas.slice(0, 6).join(' '))
    const temCaraDePeca =
      /\b(excelentissim[oa]|meritissim[oa]|ilustrissim[oa]|juizo|vara|tribunal|camara|comarca|nestes termos|termos em que|pede deferimento)\b/.test(
        inicio
      )
    if (!temCaraDePeca) return null
    return classificar(inicio) ?? 'outro'
  }

  static label(tipo: LegalDocType | null | undefined): string {
    return LEGAL_DOC_TYPE_LABELS[tipo ?? 'outro'] ?? LEGAL_DOC_TYPE_LABELS.outro
  }

  static isValid(valor: unknown): valor is LegalDocType {
    return typeof valor === 'string' && (LEGAL_DOC_TYPES as readonly string[]).includes(valor)
  }

  /** Tipo aceito em generated_documents: peça ou degravação (spec 007). */
  static isGeneratedDocType(valor: unknown): valor is LegalDocType | NonPieceDocType {
    return this.isValid(valor) || (typeof valor === 'string' && (NON_PIECE_DOC_TYPES as readonly string[]).includes(valor))
  }
}

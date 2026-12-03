import { describe, expect, it } from 'vitest'
import {
  ClosingProcessor,
  dataPorExtenso,
  isGenericSignatureLine,
  matchDateLine,
  renderClosingXml,
} from '../../src/services/docx/ClosingProcessor.js'

const HOJE = new Date('2026-12-03T15:00:00Z')
const opts = { date: HOJE, timeZone: 'America/Cuiaba' }

describe('dataPorExtenso', () => {
  it('pt-BR por extenso no fuso configurado', () => {
    expect(dataPorExtenso(HOJE, 'America/Cuiaba')).toBe('3 de dezembro de 2026')
    // 01:30 UTC do dia 4 ainda é dia 3 em Cuiabá (UTC-4)
    expect(dataPorExtenso(new Date('2026-12-04T01:30:00Z'), 'America/Cuiaba')).toBe('3 de dezembro de 2026')
  })
})

describe('matchDateLine', () => {
  it.each([
    'Local, data.',
    '[Local], [data].',
    'Local e data',
    '[Cidade], [dia] de [mês] de [ano].',
    '**Cidade, data.**',
  ])('placeholder: %s', (linha) => {
    expect(matchDateLine(linha)).toEqual({ city: null })
  })

  it('data já escrita pela IA: guarda a cidade', () => {
    expect(matchDateLine('Cuiabá, 10 de março de 2025.')).toEqual({ city: 'Cuiabá' })
  })

  it('texto comum não é linha de data', () => {
    expect(matchDateLine('O réu foi citado em 10 de março de 2025, conforme os autos.')).toBeNull()
    expect(matchDateLine('Nestes termos, pede deferimento.')).toBeNull()
  })
})

describe('isGenericSignatureLine', () => {
  it.each(['[Nome do Advogado]', 'OAB/SP nº ______', 'Advogado(a)', 'OAB nº', 'NOME DO ADVOGADO', '____________________'])(
    'remove: %s',
    (l) => expect(isGenericSignatureLine(l)).toBe(true)
  )
  it.each(['Rol de testemunhas:', 'João da Silva, brasileiro, residente na Rua X, 123', 'OAB/SP 123.456'])('mantém: %s', (l) =>
    expect(isGenericSignatureLine(l)).toBe(false)
  )
})

describe('ClosingProcessor.process (sem assinatura)', () => {
  const peca = [
    '# CONTESTAÇÃO',
    '',
    'Texto da defesa.',
    '',
    'Nestes termos, pede deferimento.',
    '',
    '[Local], [data].',
    '',
    '[Nome do Advogado]',
    'OAB/[UF] nº [número]',
  ].join('\n')

  it('troca "Local, data" pela cidade do usuário e data de hoje, e remove a assinatura genérica', () => {
    const r = ClosingProcessor.process(peca, { ...opts, city: 'Cuiabá' })
    expect(r.dateLine).toBe('Cuiabá, 3 de dezembro de 2026.')
    expect(r.bodyMarkdown).toContain('Nestes termos, pede deferimento.')
    expect(r.bodyMarkdown).not.toContain('[Local]')
    expect(r.bodyMarkdown).not.toContain('[Nome do Advogado]')
    expect(r.tailMarkdown).toBe('')
  })

  it('sem cidade: só a data, com maiúscula', () => {
    const r = ClosingProcessor.process(peca, opts)
    expect(r.dateLine).toBe('3 de dezembro de 2026.')
  })

  it('usa a cidade escrita pela IA quando o usuário não tem cidade, mas atualiza a data', () => {
    const r = ClosingProcessor.process('Texto.\n\nCuiabá, 10 de março de 2025.\n\nFULANO DE TAL', opts)
    expect(r.dateLine).toBe('Cuiabá, 3 de dezembro de 2026.')
  })

  it('peça sem linha de data: insere uma no fim', () => {
    const r = ClosingProcessor.process('Texto da petição.\n\nTermos em que, pede deferimento.', opts)
    expect(r.dateLine).toBe('3 de dezembro de 2026.')
    expect(r.bodyMarkdown).toContain('Termos em que')
  })

  it('não insere a data quando desligado', () => {
    expect(ClosingProcessor.process('Texto.', { ...opts, insertDateIfMissing: false }).dateLine).toBeNull()
  })

  it('fecho escrito depois da data volta para o corpo; conteúdo útil depois da assinatura vira cauda', () => {
    const r = ClosingProcessor.process('Texto.\n\nLocal, data.\n\nPede deferimento.\n\n[Advogado]\n\nRol de testemunhas:\n1. Maria', opts)
    expect(r.bodyMarkdown).toMatch(/Pede deferimento\.$/)
    expect(r.tailMarkdown).toBe('Rol de testemunhas:\n1. Maria')
  })

  it('fecho preferido só entra quando a peça não tem fecho', () => {
    const closingText = 'Termos em que, pede deferimento.'
    expect(ClosingProcessor.process('Texto.\n\nLocal, data.', { ...opts, closingText }).closingText).toBe(closingText)
    expect(ClosingProcessor.process(peca, { ...opts, closingText }).closingText).toBeNull()
  })

  it('sem data, apara a assinatura genérica do fim', () => {
    const r = ClosingProcessor.process('Texto.\n\n___________\nAdvogado(a)\nOAB nº', opts)
    expect(r.bodyMarkdown).toBe('Texto.')
  })
})

describe('renderClosingXml', () => {
  it('data centralizada e bloco de assinatura (nome em negrito + linha da OAB)', () => {
    const xml = renderClosingXml({
      closingText: null,
      dateLine: 'Cuiabá, 3 de dezembro de 2026.',
      signature: { displayName: 'Ana Souza', formattedLine: 'Advogada - OAB nº 0215876/SP' },
    })
    expect(xml).toContain('MatiaSignature')
    expect(xml).toContain('Cuiabá, 3 de dezembro de 2026.')
    expect(xml).toMatch(/<w:b\/><w:bCs\/><\/w:rPr><w:t xml:space="preserve">Ana Souza/)
    expect(xml).toContain('Advogada - OAB nº 0215876/SP')
  })
})

describe('ClosingProcessor + assinatura do usuário (US3)', () => {
  const ASSINATURA = { displayName: 'Ana Souza', formattedLine: 'Advogada - OAB nº 0215876/SP' }
  const PECA = [
    'Requer a improcedência dos pedidos.',
    '',
    'Local, data.',
    '',
    '[Nome do Advogado]',
    'OAB/UF nº ______',
  ].join('\n')

  it('ordem: fecho → local/data → imagem → nome → linha da OAB', () => {
    const r = ClosingProcessor.process(PECA, {
      ...opts,
      city: 'Cuiabá',
      closingText: 'Termos em que, pede deferimento.',
      signature: { ...ASSINATURA, image: { placeholder: '__IMG__', widthEmu: 1_800_000, heightEmu: 600_000 } },
    })
    const xml = renderClosingXml(r)
    const pos = ['Termos em que, pede deferimento.', 'Cuiabá, 3 de dezembro de 2026.', '__IMG__', 'Ana Souza', 'Advogada - OAB nº 0215876/SP'].map((t) =>
      xml.indexOf(t)
    )
    expect(pos.every((p) => p >= 0)).toBe(true)
    expect([...pos].sort((x, y) => x - y)).toEqual(pos)
    expect(xml).toContain('<wp:extent cx="1800000" cy="600000"/>')
  })

  it('a assinatura genérica da IA dá lugar à do usuário', () => {
    const r = ClosingProcessor.process(PECA, { ...opts, signature: ASSINATURA })
    const xml = renderClosingXml(r)
    expect(r.bodyMarkdown).not.toContain('[Nome do Advogado]')
    expect(r.tailMarkdown).toBe('')
    expect(xml).not.toContain('Nome do Advogado')
    expect(xml).not.toContain('______')
    expect(xml).toContain('Ana Souza')
  })

  it('insere o fecho preferido (closing_text) quando a peça não tem fecho', () => {
    const r = ClosingProcessor.process(PECA, { ...opts, closingText: 'Nestes termos, pede deferimento.', signature: ASSINATURA })
    expect(r.closingText).toBe('Nestes termos, pede deferimento.')
    const comFecho = ClosingProcessor.process(`Pede deferimento.\n\n${PECA}`, { ...opts, closingText: 'Nestes termos, pede deferimento.' })
    expect(comFecho.closingText).toBeNull()
  })

  it('sem imagem: linha em branco para assinar à mão, sem desenho', () => {
    const xml = renderClosingXml(ClosingProcessor.process(PECA, { ...opts, signature: ASSINATURA }))
    expect(xml).not.toContain('<w:drawing>')
    expect(xml).toContain('Ana Souza')
  })

  it('include_signature=false (signature nula): só a data, sem bloco de assinatura', () => {
    const r = ClosingProcessor.process(PECA, { ...opts, city: 'Cuiabá', signature: null })
    const xml = renderClosingXml(r)
    expect(r.signature).toBeNull()
    expect(xml).toContain('Cuiabá, 3 de dezembro de 2026.')
    expect(xml).not.toContain('Ana Souza')
    expect(xml).not.toContain('OAB')
  })
})

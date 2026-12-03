import { describe, expect, it } from 'vitest'
import { LegalDocTypeDetector, LEGAL_DOC_TYPES } from '../../src/services/docx/LegalDocTypeDetector.js'

describe('LegalDocTypeDetector.detectFromQuestion', () => {
  it.each([
    ['Gera uma contestação para o processo 0001234-56.2024.8.26.0100', 'contestacao'],
    ['Redija uma petição inicial de ação de cobrança', 'peticao_inicial'],
    ['elabore a exordial de uma ação de alimentos', 'peticao_inicial'],
    ['Faça uma petição pedindo a juntada de documentos', 'peticao'],
    ['Escreva uma defesa prévia no processo administrativo', 'defesa'],
    ['Preciso de uma minuta de acordo extrajudicial', 'minuta'],
    ['Prepare um recurso de apelação contra a sentença', 'recurso'],
    ['monte um agravo de instrumento', 'recurso'],
    ['Quero um parecer jurídico sobre a incidência de ICMS', 'parecer'],
    ['Crie um contrato de prestação de serviços advocatícios', 'contrato'],
    ['Gere a peça processual adequada para o caso', 'outro'],
  ])('"%s" → %s', (pergunta, esperado) => {
    expect(LegalDocTypeDetector.detectFromQuestion(pergunta)).toBe(esperado)
  })

  it.each([
    'O que é uma contestação?',
    'Qual o prazo para contestar no procedimento comum?',
    'Explique a diferença entre recurso especial e extraordinário',
    '',
  ])('sem intenção de redigir → null: "%s"', (pergunta) => {
    expect(LegalDocTypeDetector.detectFromQuestion(pergunta)).toBeNull()
  })

  it('ignora acentos e maiúsculas', () => {
    expect(LegalDocTypeDetector.detectFromQuestion('REDIJA UMA CONTESTACAO')).toBe('contestacao')
  })
})

describe('LegalDocTypeDetector.detectFromAnswer', () => {
  it('usa o título em markdown', () => {
    const resposta = '# CONTESTAÇÃO\n\nEXCELENTÍSSIMO SENHOR DOUTOR JUIZ DE DIREITO...\n\nTexto.'
    expect(LegalDocTypeDetector.detectFromAnswer(resposta)).toBe('contestacao')
  })

  it('usa título em maiúsculas sem #', () => {
    const resposta = 'EXCELENTÍSSIMO SENHOR JUIZ DA 2ª VARA CÍVEL\n\nPETIÇÃO INICIAL\n\nFulano, brasileiro...'
    expect(LegalDocTypeDetector.detectFromAnswer(resposta)).toBe('peticao_inicial')
  })

  it('peça sem tipo reconhecível, mas com endereçamento → outro', () => {
    const resposta = 'EXCELENTÍSSIMO SENHOR DOUTOR JUIZ DE DIREITO DA VARA ÚNICA\n\nFulano vem, respeitosamente...'
    expect(LegalDocTypeDetector.detectFromAnswer(resposta)).toBe('outro')
  })

  it('resposta explicativa comum → null', () => {
    const resposta =
      'A contestação deve ser apresentada no prazo de 15 dias úteis (art. 335 do CPC).\n\nEla concentra toda a matéria de defesa.'
    expect(LegalDocTypeDetector.detectFromAnswer(resposta)).toBeNull()
  })

  it('vazio → null', () => {
    expect(LegalDocTypeDetector.detectFromAnswer('')).toBeNull()
    expect(LegalDocTypeDetector.detectFromAnswer(null)).toBeNull()
  })
})

describe('rótulos e validação', () => {
  it('tem rótulo para todos os tipos e "Documento" como padrão', () => {
    for (const t of LEGAL_DOC_TYPES) expect(LegalDocTypeDetector.label(t)).toBeTruthy()
    expect(LegalDocTypeDetector.label('contestacao')).toBe('Contestação')
    expect(LegalDocTypeDetector.label(null)).toBe('Documento')
  })

  it('isValid', () => {
    expect(LegalDocTypeDetector.isValid('recurso')).toBe(true)
    expect(LegalDocTypeDetector.isValid('qualquer')).toBe(false)
  })
})

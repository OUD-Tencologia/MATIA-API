import { describe, expect, it } from 'vitest'
import { TitleSuggester, TITLE_MAX } from '../../src/services/docx/TitleSuggester.js'

describe('TitleSuggester.suggest', () => {
  it('tipo + número CNJ', () => {
    const answer = '# CONTESTAÇÃO\n\nProcesso nº 0001234-56.2024.8.26.0100\n\nTexto.'
    expect(TitleSuggester.suggest({ legalDocType: 'contestacao', answer })).toBe('Contestação – Processo 0001234-56.2024.8.26.0100')
  })

  it('CNJ só na pergunta também vale', () => {
    expect(
      TitleSuggester.suggest({ legalDocType: 'recurso', answer: 'Texto', question: 'recurso no 0001234-56.2024.8.26.0100' })
    ).toBe('Recurso – Processo 0001234-56.2024.8.26.0100')
  })

  it('sem CNJ: tipo + "Ação de ..."', () => {
    const answer = 'EXCELENTÍSSIMO SENHOR JUIZ\n\nPETIÇÃO INICIAL\n\nFulano propõe a presente AÇÃO DE COBRANÇA em face de Beltrano'
    expect(TitleSuggester.suggest({ legalDocType: 'peticao_inicial', answer })).toBe('Petição Inicial – Ação de cobrança')
  })

  it('sem CNJ nem assunto: primeiro título que não é endereçamento nem o tipo', () => {
    const answer = '# CONTESTAÇÃO\n\nEXCELENTÍSSIMO SENHOR\n\n## Preliminar de ilegitimidade passiva\n\nTexto'
    expect(TitleSuggester.suggest({ legalDocType: 'contestacao', answer })).toBe('Contestação – Preliminar de ilegitimidade passiva')
  })

  it('sem tipo: primeiro título', () => {
    expect(TitleSuggester.suggest({ legalDocType: null, answer: '## Prazo prescricional do ICMS\n\nTexto' })).toBe(
      'Prazo prescricional do ICMS'
    )
  })

  it('respeita o limite de 120 caracteres', () => {
    const titulo = TitleSuggester.suggest({ legalDocType: null, answer: `# ${'palavra '.repeat(40)}` })
    expect(titulo.length).toBeLessThanOrEqual(TITLE_MAX)
  })

  it('resposta vazia → "Documento"', () => {
    expect(TitleSuggester.suggest({ legalDocType: null, answer: '' })).toBe('Documento')
  })
})

describe('TitleSuggester.filename / normalizeTitle', () => {
  it('slug sem acento + .docx', () => {
    expect(TitleSuggester.filename('Contestação – Processo 0001234-56.2024.8.26.0100')).toBe(
      'contestacao-processo-0001234-56-2024-8-26-0100.docx'
    )
  })

  it('slug no máximo 80 caracteres e nunca vazio', () => {
    expect(TitleSuggester.filename('a'.repeat(200)).length).toBe(80 + '.docx'.length)
    expect(TitleSuggester.filename('!!!')).toBe('documento.docx')
  })

  it('título do usuário: sem quebras e aparado', () => {
    expect(TitleSuggester.normalizeTitle('  Minha\npeça  ')).toBe('Minha peça')
    expect(TitleSuggester.normalizeTitle('   ')).toBeNull()
  })
})

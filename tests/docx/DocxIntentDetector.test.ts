import { describe, expect, it } from 'vitest'
import { DocxIntentDetector } from '../../src/services/docx/DocxIntentDetector.js'

describe('DocxIntentDetector', () => {
  it.each(['gera um arquivo docx', 'Quero em Word', 'me manda o documento editável', 'exporta para o word por favor', 'gere a peça em .docx'])(
    'pedido de Word: "%s"',
    (t) => expect(DocxIntentDetector.isDocxRequest(t)).toBe(true)
  )

  it.each(['Qual a diferença entre word e pdf no processo eletrônico?', 'O que é uma contestação?', 'password incorreto', ''])(
    'não é pedido de Word: "%s"',
    (t) => expect(DocxIntentDetector.isDocxRequest(t)).toBe(false)
  )

  it('pedido só do arquivo vs. pedido de peça nova em Word', () => {
    expect(DocxIntentDetector.isOnlyDocxRequest('gera um arquivo em word')).toBe(true)
    expect(DocxIntentDetector.isOnlyDocxRequest('transforma a resposta acima em docx')).toBe(true)
    expect(DocxIntentDetector.isOnlyDocxRequest('gera uma contestação em word para o processo 123')).toBe(false)
  })

  it('precedência Word > PDF (FR-013)', () => {
    expect(DocxIntentDetector.shouldGeneratePdf('gere um arquivo em Word')).toBe(false)
    expect(DocxIntentDetector.shouldGeneratePdf('gere em pdf')).toBe(true)
    expect(DocxIntentDetector.shouldGeneratePdf('gere um arquivo')).toBe(true) // palavra-chave antiga do PDF
    expect(DocxIntentDetector.shouldGeneratePdf('qual o prazo de contestação?')).toBe(false)
  })
})

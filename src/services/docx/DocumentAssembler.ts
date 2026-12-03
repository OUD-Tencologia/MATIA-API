/**
 * Monta o DOCX de uma resposta da IA: título + corpo (markdown → OOXML) + fecho/assinatura, dentro
 * do template. Puro (sem banco nem MinIO): o GeneratedDocumentService busca os dados e chama aqui.
 */
import { ClosingProcessor, renderClosingXml, type ClosingOptions } from './ClosingProcessor.js'
import { MarkdownToOoxml, paragraphXml, runXml } from './MarkdownToOoxml.js'
import { MATIA_STYLE_IDS } from './OoxmlStyles.js'
import { TemplateComposer, type ComposeImage } from './TemplateComposer.js'

export interface AssembleInput {
  template: Buffer
  title: string
  markdown: string
  closing?: ClosingOptions
  images?: ComposeImage[]
}

/**
 * O título escolhido vira o título da primeira página. Se a resposta já começa com um título
 * ("# CONTESTAÇÃO"), ele é substituído — para não sair duplicado.
 */
export function removeLeadingHeading(markdown: string): string {
  const linhas = markdown.split('\n')
  const i = linhas.findIndex((l) => l.trim())
  if (i >= 0 && /^#{1,3}\s+\S/.test(linhas[i]!.trim())) linhas.splice(i, 1)
  return linhas.join('\n')
}

export async function assembleDocument(input: AssembleInput): Promise<Buffer> {
  const fecho = ClosingProcessor.process(input.markdown, input.closing)
  const conversor = new MarkdownToOoxml()
  const bodyXml =
    paragraphXml(runXml(input.title), { style: MATIA_STYLE_IDS.title }) +
    conversor.convert(removeLeadingHeading(fecho.bodyMarkdown)) +
    renderClosingXml(fecho) +
    (fecho.tailMarkdown ? conversor.convert(fecho.tailMarkdown) : '')
  return TemplateComposer.compose({
    template: input.template,
    bodyXml,
    lists: conversor.lists,
    title: input.title,
    images: input.images,
  })
}

import type { QueryInterface } from 'sequelize'

/**
 * Conjunto inicial de textos prontos e atalhos da plataforma (spec 001, US4, FR-030, R13).
 * Idempotente: cada item tem um `slug`; o que já existe (mesmo slug ou título) não é tocado,
 * então correções feitas pelo SUPER-ADMIN não são sobrescritas ao rodar de novo.
 * Variáveis {data}, {cidade}, {nome} e {oab} são preenchidas no frontend, na inserção.
 */
interface Item {
  slug: string
  kind: 'snippet' | 'shortcut'
  category: string
  title: string
  content: string
  legal_doc_type?: string
}

const ESTRUTURA = (partes: string) => `\n\nEstruture a peça com: ${partes}. Use linguagem jurídica formal e cite a legislação aplicável.`

export const PLATFORM_SNIPPETS: Item[] = [
  // ── Fechos ────────────────────────────────────────────────────────────────
  {
    slug: 'fecho-termos-em-que',
    kind: 'snippet',
    category: 'Fechos',
    title: 'Termos em que, pede deferimento',
    content: 'Termos em que,\npede deferimento.\n\n{cidade}, {data}.\n\n{nome}\nOAB {oab}',
  },
  {
    slug: 'fecho-nestes-termos',
    kind: 'snippet',
    category: 'Fechos',
    title: 'Nestes termos, pede e espera deferimento',
    content: 'Nestes termos,\npede e espera deferimento.\n\n{cidade}, {data}.\n\n{nome}\nOAB {oab}',
  },
  {
    slug: 'fecho-pede-juntada',
    kind: 'snippet',
    category: 'Fechos',
    title: 'Pede juntada',
    content: 'Requer a juntada do presente aos autos, para que produza seus jurídicos e legais efeitos.\n\nTermos em que,\npede deferimento.\n\n{cidade}, {data}.',
  },

  // ── Qualificações ─────────────────────────────────────────────────────────
  {
    slug: 'qualificacao-advogado',
    kind: 'snippet',
    category: 'Qualificações',
    title: 'Qualificação do advogado',
    content: 'por seu advogado que esta subscreve, {nome}, inscrito na Ordem dos Advogados do Brasil sob o nº {oab}, com escritório profissional em {cidade}, onde recebe intimações,',
  },
  {
    slug: 'qualificacao-pessoa-fisica',
    kind: 'snippet',
    category: 'Qualificações',
    title: 'Qualificação de pessoa física',
    content:
      '[NOME COMPLETO], [nacionalidade], [estado civil], [profissão], portador(a) do RG nº [número] e inscrito(a) no CPF sob o nº [número], residente e domiciliado(a) na [endereço completo, CEP], endereço eletrônico [e-mail],',
  },
  {
    slug: 'qualificacao-pessoa-juridica',
    kind: 'snippet',
    category: 'Qualificações',
    title: 'Qualificação de pessoa jurídica',
    content:
      '[RAZÃO SOCIAL], pessoa jurídica de direito privado, inscrita no CNPJ sob o nº [número], com sede na [endereço completo, CEP], neste ato representada por seu(sua) [cargo], [nome do representante],',
  },

  // ── Pedidos ───────────────────────────────────────────────────────────────
  {
    slug: 'pedido-justica-gratuita',
    kind: 'snippet',
    category: 'Pedidos',
    title: 'Justiça gratuita',
    content:
      'a concessão dos benefícios da justiça gratuita, nos termos do art. 98 e seguintes do Código de Processo Civil, por não ter condições de arcar com as custas processuais e os honorários advocatícios sem prejuízo do próprio sustento e de sua família, conforme declaração anexa;',
  },
  {
    slug: 'pedido-citacao',
    kind: 'snippet',
    category: 'Pedidos',
    title: 'Citação do réu',
    content: 'a citação da parte ré, no endereço indicado, para, querendo, apresentar resposta no prazo legal, sob pena de revelia (art. 344 do CPC);',
  },
  {
    slug: 'pedido-provas',
    kind: 'snippet',
    category: 'Pedidos',
    title: 'Produção de provas',
    content:
      'a produção de todos os meios de prova em direito admitidos, em especial a documental, a testemunhal, o depoimento pessoal da parte contrária e a pericial, se necessária;',
  },
  {
    slug: 'pedido-honorarios',
    kind: 'snippet',
    category: 'Pedidos',
    title: 'Custas e honorários',
    content: 'a condenação da parte contrária ao pagamento das custas processuais e dos honorários advocatícios, estes fixados nos termos do art. 85 do CPC;',
  },
  {
    slug: 'pedido-intimacoes',
    kind: 'snippet',
    category: 'Pedidos',
    title: 'Intimações em nome do advogado',
    content:
      'que todas as intimações e publicações sejam feitas exclusivamente em nome do advogado {nome}, OAB {oab}, sob pena de nulidade (art. 272, § 5º, do CPC);',
  },
  {
    slug: 'pedido-improcedencia',
    kind: 'snippet',
    category: 'Pedidos',
    title: 'Improcedência dos pedidos',
    content: 'a total improcedência dos pedidos formulados na petição inicial, com a condenação da parte autora aos ônus da sucumbência;',
  },

  // ── Atalhos de peças ──────────────────────────────────────────────────────
  {
    slug: 'atalho-contestacao',
    kind: 'shortcut',
    category: 'Peças',
    title: 'Gerar contestação',
    legal_doc_type: 'contestacao',
    content:
      'Elabore uma contestação com base nos dados abaixo.\n\n' +
      'Número do processo: \nVara / Comarca: \nAutor(a): \nRéu / Ré (meu cliente): \nTipo de ação: \n\n' +
      'Resumo do que o autor alega:\n\n\n' +
      'Versão do meu cliente e provas disponíveis:\n\n\n' +
      'Teses de defesa (preliminares e mérito):\n- \n\n' +
      'Pedidos:\n- Improcedência total dos pedidos\n- ' +
      ESTRUTURA('endereçamento, qualificação, síntese da inicial, preliminares, mérito, provas e pedidos'),
  },
  {
    slug: 'atalho-peticao-inicial',
    kind: 'shortcut',
    category: 'Peças',
    title: 'Gerar petição inicial',
    legal_doc_type: 'peticao_inicial',
    content:
      'Elabore uma petição inicial com base nos dados abaixo.\n\n' +
      'Tipo de ação: \nJuízo competente (vara / comarca): \nAutor(a) (meu cliente): \nRéu / Ré: \nValor da causa: \n\n' +
      'Fatos:\n\n\n' +
      'Fundamentos jurídicos:\n\n\n' +
      'Pedidos (incluindo tutela de urgência, se houver):\n- \n\n' +
      'Provas que pretendo produzir:\n- ' +
      ESTRUTURA('endereçamento, qualificação das partes, fatos, direito, tutela de urgência (se houver), pedidos, provas e valor da causa'),
  },
  {
    slug: 'atalho-defesa-administrativa',
    kind: 'shortcut',
    category: 'Peças',
    title: 'Gerar defesa administrativa',
    legal_doc_type: 'defesa',
    content:
      'Elabore uma defesa administrativa com base nos dados abaixo.\n\n' +
      'Órgão / autoridade: \nNúmero do processo ou auto de infração: \nInteressado(a) (meu cliente): \nPrazo para defesa: \n\n' +
      'O que está sendo imputado:\n\n\n' +
      'Argumentos de defesa e documentos:\n\n\n' +
      'Pedido:\n- Arquivamento / anulação do auto\n- ' +
      ESTRUTURA('endereçamento, qualificação, tempestividade, síntese dos fatos, preliminares, mérito e pedidos'),
  },
  {
    slug: 'atalho-minuta-contrato',
    kind: 'shortcut',
    category: 'Peças',
    title: 'Gerar minuta de contrato',
    legal_doc_type: 'contrato',
    content:
      'Elabore uma minuta de contrato com base nos dados abaixo.\n\n' +
      'Tipo de contrato: \nContratante: \nContratado(a): \nObjeto: \nValor e forma de pagamento: \nPrazo / vigência: \nForo: \n\n' +
      'Cláusulas específicas que devem constar (multa, rescisão, confidencialidade, garantias...):\n- \n\n' +
      'Elabore com: qualificação das partes, cláusulas numeradas com títulos, obrigações de cada parte, rescisão, penalidades, foro e espaço para assinaturas e testemunhas.',
  },
  {
    slug: 'atalho-recurso',
    kind: 'shortcut',
    category: 'Peças',
    title: 'Gerar recurso',
    legal_doc_type: 'recurso',
    content:
      'Elabore um recurso com base nos dados abaixo.\n\n' +
      'Tipo de recurso (apelação, agravo de instrumento, recurso inominado...): \nNúmero do processo: \nVara / Comarca de origem: \nTribunal: \nRecorrente (meu cliente): \nRecorrido(a): \nData da intimação da decisão: \n\n' +
      'Resumo da decisão recorrida:\n\n\n' +
      'Pontos da decisão que devem ser reformados e por quê:\n- \n\n' +
      'Pedido:\n- Conhecimento e provimento do recurso para ' +
      ESTRUTURA('petição de interposição, razões recursais, tempestividade e preparo, síntese da decisão, razões de reforma e pedidos'),
  },
  {
    slug: 'atalho-parecer',
    kind: 'shortcut',
    category: 'Peças',
    title: 'Gerar parecer jurídico',
    legal_doc_type: 'parecer',
    content:
      'Elabore um parecer jurídico com base nos dados abaixo.\n\n' +
      'Consulente: \nAssunto: \n\n' +
      'Questão a ser respondida:\n\n\n' +
      'Fatos e documentos relevantes:\n\n\n' +
      'Estruture com: ementa, relatório, fundamentação (legislação, doutrina e jurisprudência) e conclusão objetiva, respondendo à questão.',
  },
]

export async function up(queryInterface: QueryInterface): Promise<void> {
  await queryInterface.sequelize.transaction(async (transaction) => {
    for (const [i, s] of PLATFORM_SNIPPETS.entries()) {
      // Sem alvo no ON CONFLICT: ignora tanto slug repetido quanto título já usado pela plataforma
      await queryInterface.sequelize.query(
        `INSERT INTO text_snippets (id, owner_id, kind, slug, category, title, content, legal_doc_type, sort_order, created_at, updated_at)
         VALUES (gen_random_uuid(), NULL, :kind, :slug, :category, :title, :content, :legal, :ordem, NOW(), NOW())
         ON CONFLICT DO NOTHING`,
        {
          transaction,
          replacements: { kind: s.kind, slug: s.slug, category: s.category, title: s.title, content: s.content, legal: s.legal_doc_type ?? null, ordem: i * 10 },
        }
      )
    }
  })
}

export async function down(queryInterface: QueryInterface): Promise<void> {
  await queryInterface.sequelize.query('DELETE FROM text_snippets WHERE owner_id IS NULL AND slug IN (:slugs)', {
    replacements: { slugs: PLATFORM_SNIPPETS.map((s) => s.slug) },
  })
}

import type { FastifySchema } from 'fastify'

/**
 * Spec 007 — validação das rotas /api/audio-evidence (contracts/api.md).
 * Limites dos campos: data-model.md (AudioSegment.text ≤ 5.000, até 5.000 trechos,
 * AudioSpeaker.display_name ≤ 80, AudioAnalysis.objective ≤ 1.000).
 */

const TAG = ['Áudios de prova']
const ERROS =
  '\n\nErros: 400 validação · 401 sem token · 403 empresa inativa · 404 não encontrado ou de outro usuário · ' +
  '409 estado não permite · 429 limite de requisições.'

export const MAX_SEGMENTS = 5000
export const MAX_SEGMENT_TEXT = 5000
export const MAX_SPEAKER_NAME = 80
export const MAX_OBJECTIVE = 1000

const idParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string', format: 'uuid' } },
  additionalProperties: false,
} as const

const analysisParams = {
  type: 'object',
  required: ['id', 'analysisId'],
  properties: { id: { type: 'string', format: 'uuid' }, analysisId: { type: 'string', format: 'uuid' } },
  additionalProperties: false,
} as const

export const termsSchema: FastifySchema = {
  tags: TAG,
  summary: 'Versão vigente do termo de uso de áudio e se o usuário já aceitou',
  security: [{ bearerAuth: [] }],
}

export const acceptTermsSchema: FastifySchema = {
  tags: TAG,
  summary: 'Aceita o termo de uso de áudio (uma vez por versão)',
  description: 'A versão precisa ser a vigente (senão 409 TERMS_VERSION_MISMATCH). Idempotente.' + ERROS,
  security: [{ bearerAuth: [] }],
  body: {
    type: 'object',
    required: ['version'],
    properties: { version: { type: 'string', minLength: 1, maxLength: 40 } },
    additionalProperties: false,
  },
}

export const uploadAudioSchema: FastifySchema = {
  tags: TAG,
  summary: 'Envia um áudio de prova (multipart/form-data, campo `file`)',
  description:
    'Formatos: ogg/opus, mp3, m4a, wav, webm (tipo conferido pelo conteúdo). Até 200 MB e 2 horas. ' +
    'Parâmetro opcional `duplicate_action` (`ask` | `keep_copy`). O original é guardado sem alteração, com SHA-256; ' +
    'a transcrição roda em segundo plano (status `na_fila`). Erros próprios: 413 arquivo grande · 415 tipo não ' +
    'suportado ou corrompido · 422 AUDIO_TOO_LONG · 428 TERMS_REQUIRED · 409 AUDIO_DUPLICATE (mesma conversa).' +
    ERROS,
  security: [{ bearerAuth: [] }],
  consumes: ['multipart/form-data'],
  querystring: {
    type: 'object',
    properties: {
      conversation_id: {
        type: 'string',
        format: 'uuid',
        description: 'Conversa de origem (do usuário). Sem ela, uma conversa nova é criada para o áudio.',
      },
      duplicate_action: { type: 'string', enum: ['ask', 'keep_copy'], description: 'Mesmo arquivo já enviado nesta conversa: `keep_copy` guarda outra cópia' },
    },
    additionalProperties: false,
  },
}

export const listAudioSchema: FastifySchema = {
  tags: TAG,
  summary: 'Lista os áudios do usuário (mais recentes primeiro)',
  security: [{ bearerAuth: [] }],
  querystring: {
    type: 'object',
    properties: {
      page: { type: 'integer', minimum: 1, default: 1 },
      per_page: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
      status: {
        type: 'string',
        enum: ['pending', 'na_fila', 'transcrevendo', 'pronto_para_revisao', 'revisado', 'sem_fala', 'falhou'],
      },
      conversation_id: { type: 'string', format: 'uuid' },
      q: { type: 'string', maxLength: 200 },
    },
    additionalProperties: false,
  },
}

export const getAudioSchema: FastifySchema = {
  tags: TAG,
  summary: 'Detalhes do áudio (integridade, status, falantes, análises)',
  security: [{ bearerAuth: [] }],
  params: idParams,
}

export const getTranscriptSchema: FastifySchema = {
  tags: TAG,
  summary: 'Transcrição do áudio (versão revisada por padrão, ou a automática)',
  description: '409 AUDIO_NOT_TRANSCRIBED enquanto não há transcrição.' + ERROS,
  security: [{ bearerAuth: [] }],
  params: idParams,
  querystring: {
    type: 'object',
    properties: { version: { type: 'string', enum: ['revised', 'automatic'], default: 'revised' } },
    additionalProperties: false,
  },
}

export const originalUrlSchema: FastifySchema = {
  tags: TAG,
  summary: 'URL temporária (15 min) para baixar ou tocar o áudio original',
  security: [{ bearerAuth: [] }],
  params: idParams,
}

export const saveTranscriptSchema: FastifySchema = {
  tags: TAG,
  summary: 'Grava a versão revisada da transcrição',
  description:
    'Envia o conjunto completo de trechos e falantes. `base_revision` diferente da atual → 409 REVISION_CONFLICT. ' +
    '`complete_review: true` conclui a revisão (status `revisado`); a partir daí cada gravação reindexa a transcrição ' +
    'para as perguntas da conversa de origem.' +
    ERROS,
  security: [{ bearerAuth: [] }],
  params: idParams,
  body: {
    type: 'object',
    required: ['base_revision', 'speakers', 'segments', 'complete_review'],
    properties: {
      base_revision: { type: 'integer', minimum: 1 },
      complete_review: { type: 'boolean' },
      speakers: {
        type: 'array',
        maxItems: 100,
        items: {
          type: 'object',
          required: ['key', 'display_name'],
          properties: {
            key: { type: 'string', minLength: 1, maxLength: 16 },
            display_name: { type: ['string', 'null'], maxLength: MAX_SPEAKER_NAME },
          },
          additionalProperties: false,
        },
      },
      segments: {
        type: 'array',
        minItems: 1,
        maxItems: MAX_SEGMENTS,
        items: {
          type: 'object',
          required: ['start_ms', 'speaker_key', 'text', 'inaudible'],
          properties: {
            start_ms: { type: 'integer', minimum: 0 },
            end_ms: { type: ['integer', 'null'], minimum: 0 },
            speaker_key: { type: 'string', minLength: 1, maxLength: 16 },
            text: { type: 'string', maxLength: MAX_SEGMENT_TEXT },
            inaudible: { type: 'boolean' },
          },
          additionalProperties: false,
        },
      },
    },
    additionalProperties: false,
  },
}

export const retrySchema: FastifySchema = {
  tags: TAG,
  summary: 'Tenta a transcrição de novo (ou reprocessa)',
  description:
    'Em áudio revisado exige confirmação: sem `replace_revised` → 409 CONFIRM_REPLACE_REVISED; com `false` a revisão ' +
    'fica intacta e só a versão automática é refeita; com `true` a revisão é substituída.' +
    ERROS,
  security: [{ bearerAuth: [] }],
  params: idParams,
  body: {
    type: ['object', 'null'],
    properties: { replace_revised: { type: 'boolean' } },
    additionalProperties: false,
  },
}

export const requestAnalysisSchema: FastifySchema = {
  tags: TAG,
  summary: 'Pede uma análise jurídica do áudio (a análise roda em segundo plano)',
  description: 'Exige a revisão concluída (senão 409 REVIEW_REQUIRED). A IA não decide: a análise é apoio ao advogado.' + ERROS,
  security: [{ bearerAuth: [] }],
  params: idParams,
  body: {
    type: ['object', 'null'],
    properties: { objective: { type: ['string', 'null'], maxLength: MAX_OBJECTIVE } },
    additionalProperties: false,
  },
}

export const listAnalysesSchema: FastifySchema = {
  tags: TAG,
  summary: 'Análises do áudio',
  security: [{ bearerAuth: [] }],
  params: idParams,
}

export const analysisSchema: FastifySchema = {
  tags: TAG,
  summary: 'Uma análise do áudio (resultado completo)',
  security: [{ bearerAuth: [] }],
  params: analysisParams,
}

export const degravacaoSchema: FastifySchema = {
  tags: TAG,
  summary: 'Exporta a degravação (Word) com dados do arquivo, hash e transcrição revisada',
  description: 'Usa o papel timbrado e a assinatura do usuário (spec 001). Exige revisão concluída (409 REVIEW_REQUIRED).' + ERROS,
  security: [{ bearerAuth: [] }],
  params: idParams,
  body: {
    type: ['object', 'null'],
    properties: {
      template_id: { type: ['string', 'null'], format: 'uuid' },
      include_signature: { type: 'boolean' },
      title: { type: ['string', 'null'], maxLength: 120 },
    },
    additionalProperties: false,
  },
}

export const deleteAudioSchema: FastifySchema = {
  tags: TAG,
  summary: 'Exclui o áudio, as transcrições, as análises e o conteúdo consultável pela IA',
  description: 'Degravações já exportadas continuam em "Meus Documentos". O registro de exclusão fica na auditoria.' + ERROS,
  security: [{ bearerAuth: [] }],
  params: idParams,
}

export const deleteAnalysisSchema: FastifySchema = {
  tags: TAG,
  summary: 'Exclui uma análise do áudio',
  security: [{ bearerAuth: [] }],
  params: analysisParams,
}

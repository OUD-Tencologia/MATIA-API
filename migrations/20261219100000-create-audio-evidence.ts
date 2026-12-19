import type { QueryInterface, Transaction } from 'sequelize'
import { DataTypes } from 'sequelize'

/**
 * Spec 007 — áudio como prova (data-model.md).
 *
 * Tabelas: audio_evidences, audio_speakers, audio_transcripts, audio_segments, audio_analyses,
 * audio_jobs, audio_terms_acceptances, audio_evidence_events.
 * Colunas: documents.audio_evidence_id, generated_documents.audio_evidence_id.
 *
 * Idempotente (pode rodar de novo sem erro). Não destrutiva; o down desfaz tudo.
 */

const fk = (model: string, onDelete: 'CASCADE' | 'SET NULL') => ({
  references: { model, key: 'id' },
  onUpdate: 'CASCADE',
  onDelete,
})

const timestamps = {
  created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  updated_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
}

async function tabelaExiste(qi: QueryInterface, nome: string, transaction: Transaction): Promise<boolean> {
  try {
    await qi.describeTable(nome, { transaction } as any)
    return true
  } catch {
    return false
  }
}

async function colunaExiste(qi: QueryInterface, tabela: string, coluna: string, transaction: Transaction): Promise<boolean> {
  const desc = (await qi.describeTable(tabela, { transaction } as any)) as Record<string, unknown>
  return coluna in desc
}

async function indiceExiste(qi: QueryInterface, tabela: string, nome: string, transaction: Transaction): Promise<boolean> {
  const indices = (await qi.showIndex(tabela, { transaction } as any)) as Array<{ name: string }>
  return indices.some((i) => i.name === nome)
}

async function criarTabela(qi: QueryInterface, nome: string, colunas: Record<string, any>, transaction: Transaction) {
  if (!(await tabelaExiste(qi, nome, transaction))) await qi.createTable(nome, colunas, { transaction })
}

async function criarIndice(
  qi: QueryInterface,
  tabela: string,
  campos: string[],
  opcoes: { name: string; unique?: boolean; where?: Record<string, unknown> },
  transaction: Transaction
) {
  if (!(await indiceExiste(qi, tabela, opcoes.name, transaction))) {
    await qi.addIndex(tabela, campos, { ...opcoes, transaction } as any)
  }
}

export async function up(queryInterface: QueryInterface): Promise<void> {
  const qi = queryInterface
  await qi.sequelize.transaction(async (transaction) => {
    await criarTabela(
      qi,
      'audio_evidences',
      {
        id: { type: DataTypes.UUID, primaryKey: true, allowNull: false, defaultValue: DataTypes.UUIDV4 },
        owner_id: { type: DataTypes.UUID, allowNull: false, ...fk('profile', 'CASCADE') },
        company_id: { type: DataTypes.UUID, allowNull: true },
        conversation_id: { type: DataTypes.UUID, allowNull: false, ...fk('conversation', 'CASCADE') },
        original_name: { type: DataTypes.TEXT, allowNull: false },
        mime_type: { type: DataTypes.STRING(40), allowNull: false },
        size_bytes: { type: DataTypes.BIGINT, allowNull: false },
        duration_ms: { type: DataTypes.INTEGER, allowNull: false },
        sha256: { type: DataTypes.CHAR(64), allowNull: false },
        storage_key: { type: DataTypes.STRING(500), allowNull: false },
        status: {
          type: DataTypes.ENUM('na_fila', 'transcrevendo', 'pronto_para_revisao', 'revisado', 'sem_fala', 'falhou'),
          allowNull: false,
          defaultValue: 'na_fila',
        },
        failure_reason: { type: DataTypes.STRING(40), allowNull: true },
        failure_message: { type: DataTypes.TEXT, allowNull: true },
        detected_language: { type: DataTypes.STRING(16), allowNull: true },
        diarization: { type: DataTypes.BOOLEAN, allowNull: true },
        transcribed_by: { type: DataTypes.STRING(120), allowNull: true },
        rag_document_local_id: { type: DataTypes.UUID, allowNull: true, ...fk('documents', 'SET NULL') },
        reviewed_by: { type: DataTypes.UUID, allowNull: true },
        review_completed_at: { type: DataTypes.DATE, allowNull: true },
        last_reviewed_at: { type: DataTypes.DATE, allowNull: true },
        ...timestamps,
      },
      transaction
    )
    await criarIndice(qi, 'audio_evidences', ['owner_id', 'created_at'], { name: 'idx_audio_evidences_owner_created' }, transaction)
    await criarIndice(qi, 'audio_evidences', ['conversation_id'], { name: 'idx_audio_evidences_conversation' }, transaction)
    await criarIndice(qi, 'audio_evidences', ['owner_id', 'sha256'], { name: 'idx_audio_evidences_owner_sha256' }, transaction)

    await criarTabela(
      qi,
      'audio_speakers',
      {
        audio_id: { type: DataTypes.UUID, primaryKey: true, allowNull: false, ...fk('audio_evidences', 'CASCADE') },
        speaker_key: { type: DataTypes.STRING(16), primaryKey: true, allowNull: false },
        auto_label: { type: DataTypes.STRING(40), allowNull: false },
        display_name: { type: DataTypes.STRING(80), allowNull: true },
      },
      transaction
    )

    await criarTabela(
      qi,
      'audio_transcripts',
      {
        id: { type: DataTypes.UUID, primaryKey: true, allowNull: false, defaultValue: DataTypes.UUIDV4 },
        audio_id: { type: DataTypes.UUID, allowNull: false, ...fk('audio_evidences', 'CASCADE') },
        kind: { type: DataTypes.ENUM('automatic', 'revised'), allowNull: false },
        revision: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
        provider: { type: DataTypes.STRING(120), allowNull: true },
        ...timestamps,
      },
      transaction
    )
    await criarIndice(qi, 'audio_transcripts', ['audio_id', 'kind'], { name: 'uq_audio_transcripts_audio_kind', unique: true }, transaction)

    await criarTabela(
      qi,
      'audio_segments',
      {
        id: { type: DataTypes.UUID, primaryKey: true, allowNull: false, defaultValue: DataTypes.UUIDV4 },
        transcript_id: { type: DataTypes.UUID, allowNull: false, ...fk('audio_transcripts', 'CASCADE') },
        position: { type: DataTypes.INTEGER, allowNull: false },
        start_ms: { type: DataTypes.INTEGER, allowNull: false },
        end_ms: { type: DataTypes.INTEGER, allowNull: true },
        speaker_key: { type: DataTypes.STRING(16), allowNull: false },
        text: { type: DataTypes.TEXT, allowNull: false, defaultValue: '' },
        inaudible: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      },
      transaction
    )
    await criarIndice(qi, 'audio_segments', ['transcript_id', 'position'], { name: 'uq_audio_segments_transcript_position', unique: true }, transaction)

    await criarTabela(
      qi,
      'audio_analyses',
      {
        id: { type: DataTypes.UUID, primaryKey: true, allowNull: false, defaultValue: DataTypes.UUIDV4 },
        audio_id: { type: DataTypes.UUID, allowNull: false, ...fk('audio_evidences', 'CASCADE') },
        objective: { type: DataTypes.TEXT, allowNull: true },
        based_on_revision: { type: DataTypes.INTEGER, allowNull: false },
        status: { type: DataTypes.ENUM('gerando', 'pronta', 'falhou'), allowNull: false, defaultValue: 'gerando' },
        result: { type: DataTypes.JSONB, allowNull: true },
        failure_message: { type: DataTypes.TEXT, allowNull: true },
        usage: { type: DataTypes.JSONB, allowNull: true },
        cost: { type: DataTypes.JSONB, allowNull: true },
        created_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        completed_at: { type: DataTypes.DATE, allowNull: true },
      },
      transaction
    )
    await criarIndice(qi, 'audio_analyses', ['audio_id', 'created_at'], { name: 'idx_audio_analyses_audio_created' }, transaction)

    await criarTabela(
      qi,
      'audio_jobs',
      {
        id: { type: DataTypes.UUID, primaryKey: true, allowNull: false, defaultValue: DataTypes.UUIDV4 },
        audio_id: { type: DataTypes.UUID, allowNull: false, ...fk('audio_evidences', 'CASCADE') },
        analysis_id: { type: DataTypes.UUID, allowNull: true, ...fk('audio_analyses', 'CASCADE') },
        kind: { type: DataTypes.ENUM('transcription', 'analysis', 'reindex'), allowNull: false },
        status: { type: DataTypes.ENUM('queued', 'running', 'done', 'failed', 'cancelled'), allowNull: false, defaultValue: 'queued' },
        attempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
        run_after: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        locked_until: { type: DataTypes.DATE, allowNull: true },
        progress: { type: DataTypes.JSONB, allowNull: true },
        last_error: { type: DataTypes.TEXT, allowNull: true },
        ...timestamps,
      },
      transaction
    )
    await criarIndice(qi, 'audio_jobs', ['status', 'run_after'], { name: 'idx_audio_jobs_status_run_after' }, transaction)
    await criarIndice(
      qi,
      'audio_jobs',
      ['audio_id'],
      { name: 'uq_audio_jobs_active_transcription', unique: true, where: { kind: 'transcription', status: ['queued', 'running'] } },
      transaction
    )

    await criarTabela(
      qi,
      'audio_terms_acceptances',
      {
        id: { type: DataTypes.UUID, primaryKey: true, allowNull: false, defaultValue: DataTypes.UUIDV4 },
        user_id: { type: DataTypes.UUID, allowNull: false, ...fk('profile', 'CASCADE') },
        term_version: { type: DataTypes.STRING(40), allowNull: false },
        accepted_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
        ip: { type: DataTypes.STRING(64), allowNull: true },
      },
      transaction
    )
    await criarIndice(qi, 'audio_terms_acceptances', ['user_id', 'term_version'], { name: 'uq_audio_terms_user_version', unique: true }, transaction)

    // Auditoria: audio_id SEM FK — o registro de exclusão sobrevive ao áudio (research R11)
    await criarTabela(
      qi,
      'audio_evidence_events',
      {
        id: { type: DataTypes.UUID, primaryKey: true, allowNull: false, defaultValue: DataTypes.UUIDV4 },
        audio_id: { type: DataTypes.UUID, allowNull: false },
        user_id: { type: DataTypes.UUID, allowNull: false, ...fk('profile', 'CASCADE') },
        event: { type: DataTypes.STRING(40), allowNull: false },
        meta: { type: DataTypes.JSONB, allowNull: true },
        at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
      },
      transaction
    )
    await criarIndice(qi, 'audio_evidence_events', ['audio_id', 'at'], { name: 'idx_audio_events_audio_at' }, transaction)

    if (!(await colunaExiste(qi, 'documents', 'audio_evidence_id', transaction))) {
      await qi.addColumn(
        'documents',
        'audio_evidence_id',
        { type: DataTypes.UUID, allowNull: true, ...fk('audio_evidences', 'CASCADE') } as any,
        { transaction }
      )
    }
    if (!(await colunaExiste(qi, 'generated_documents', 'audio_evidence_id', transaction))) {
      await qi.addColumn(
        'generated_documents',
        'audio_evidence_id',
        { type: DataTypes.UUID, allowNull: true, ...fk('audio_evidences', 'SET NULL') } as any,
        { transaction }
      )
    }
  })
}

export async function down(queryInterface: QueryInterface): Promise<void> {
  const qi = queryInterface
  await qi.sequelize.transaction(async (transaction) => {
    if (await colunaExiste(qi, 'generated_documents', 'audio_evidence_id', transaction)) {
      await qi.removeColumn('generated_documents', 'audio_evidence_id', { transaction })
    }
    if (await colunaExiste(qi, 'documents', 'audio_evidence_id', transaction)) {
      await qi.removeColumn('documents', 'audio_evidence_id', { transaction })
    }
    for (const tabela of [
      'audio_evidence_events',
      'audio_terms_acceptances',
      'audio_jobs',
      'audio_analyses',
      'audio_segments',
      'audio_transcripts',
      'audio_speakers',
      'audio_evidences',
    ]) {
      if (await tabelaExiste(qi, tabela, transaction)) await qi.dropTable(tabela, { transaction })
    }
    if (qi.sequelize.getDialect() === 'postgres') {
      for (const tipo of [
        'enum_audio_evidences_status',
        'enum_audio_transcripts_kind',
        'enum_audio_analyses_status',
        'enum_audio_jobs_kind',
        'enum_audio_jobs_status',
      ]) {
        await qi.sequelize.query(`DROP TYPE IF EXISTS "${tipo}"`, { transaction })
      }
    }
  })
}

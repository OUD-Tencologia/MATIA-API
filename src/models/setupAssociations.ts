// src/models/setupAssociations.ts

import Company from "./company.js";
import Profile from "./profile.js";
import Conversation from "./conversation.js";
import Messages from "./messages.js";
import DocumentTemplate from "./DocumentTemplate.js";
import UserSignature from "./UserSignature.js";
import TextSnippet from "./TextSnippet.js";
import GeneratedDocument from "./GeneratedDocument.js";
import RagOperation from "./RagOperation.js";
import Documents from "./documents.js";
import AudioEvidence from "./AudioEvidence.js";
import AudioTranscript from "./AudioTranscript.js";
import AudioSegment from "./AudioSegment.js";
import AudioSpeaker from "./AudioSpeaker.js";
import AudioAnalysis from "./AudioAnalysis.js";
import AudioJob from "./AudioJob.js";
import AudioTermsAcceptance from "./AudioTermsAcceptance.js";
import AudioEvidenceEvent from "./AudioEvidenceEvent.js";

let montadas = false;

export function setupAssociations() {
    // Idempotente: server.ts e os helpers de teste chamam esta função
    if (montadas) return;
    montadas = true;

    // 1:N -> Uma Empresa tem Vários Perfis
    Company.hasMany(Profile, {
        foreignKey: 'empresa_id',
        as: 'profiles', // Como vai aparecer nas consultas com 'include'
        onDelete: 'CASCADE'
    });

    // N:1 -> Um Perfil pertence a Uma Empresa
    Profile.belongsTo(Company, {
        foreignKey: 'empresa_id',
        as: 'company'
    });

    // ─── Spec 001: DOCX com template e assinatura ───
    Profile.hasMany(DocumentTemplate, { foreignKey: 'owner_id', as: 'documentTemplates', onDelete: 'CASCADE' });
    DocumentTemplate.belongsTo(Profile, { foreignKey: 'owner_id', as: 'owner' });

    Profile.hasOne(UserSignature, { foreignKey: 'owner_id', as: 'signature', onDelete: 'CASCADE' });
    UserSignature.belongsTo(Profile, { foreignKey: 'owner_id', as: 'owner' });

    Profile.hasMany(TextSnippet, { foreignKey: 'owner_id', as: 'textSnippets', onDelete: 'CASCADE' });
    TextSnippet.belongsTo(Profile, { foreignKey: 'owner_id', as: 'owner' });

    Profile.hasMany(GeneratedDocument, { foreignKey: 'owner_id', as: 'generatedDocuments', onDelete: 'CASCADE' });
    GeneratedDocument.belongsTo(Profile, { foreignKey: 'owner_id', as: 'owner' });
    Conversation.hasMany(GeneratedDocument, { foreignKey: 'conversation_id', as: 'generatedDocuments', onDelete: 'CASCADE' });
    GeneratedDocument.belongsTo(Conversation, { foreignKey: 'conversation_id', as: 'conversation' });
    Messages.hasMany(GeneratedDocument, { foreignKey: 'source_message_id', as: 'generatedDocuments' });
    GeneratedDocument.belongsTo(Messages, { foreignKey: 'source_message_id', as: 'sourceMessage' });
    DocumentTemplate.hasMany(GeneratedDocument, { foreignKey: 'template_id', as: 'generatedDocuments' });
    GeneratedDocument.belongsTo(DocumentTemplate, { foreignKey: 'template_id', as: 'template' });

    // ─── Spec 003: operações enviadas ao RAG ───
    Profile.hasMany(RagOperation, { foreignKey: 'user_id', as: 'ragOperations', onDelete: 'CASCADE' });
    RagOperation.belongsTo(Profile, { foreignKey: 'user_id', as: 'user' });
    RagOperation.belongsTo(Company, { foreignKey: 'company_id', as: 'company' });
    Conversation.hasMany(RagOperation, { foreignKey: 'conversation_id', as: 'ragOperations', onDelete: 'CASCADE' });
    RagOperation.belongsTo(Conversation, { foreignKey: 'conversation_id', as: 'conversation' });
    RagOperation.belongsTo(Messages, { foreignKey: 'user_message_id', as: 'userMessage' });
    RagOperation.belongsTo(Messages, { foreignKey: 'assistant_message_id', as: 'assistantMessage' });
    RagOperation.belongsTo(Documents, { foreignKey: 'document_id', as: 'document' });

    // ─── Spec 007: áudio como prova ───
    Profile.hasMany(AudioEvidence, { foreignKey: 'owner_id', as: 'audioEvidences', onDelete: 'CASCADE' });
    AudioEvidence.belongsTo(Profile, { foreignKey: 'owner_id', as: 'owner' });
    Conversation.hasMany(AudioEvidence, { foreignKey: 'conversation_id', as: 'audioEvidences', onDelete: 'CASCADE' });
    AudioEvidence.belongsTo(Conversation, { foreignKey: 'conversation_id', as: 'conversation' });
    AudioEvidence.hasMany(AudioTranscript, { foreignKey: 'audio_id', as: 'transcripts', onDelete: 'CASCADE' });
    AudioTranscript.belongsTo(AudioEvidence, { foreignKey: 'audio_id', as: 'audio' });
    AudioTranscript.hasMany(AudioSegment, { foreignKey: 'transcript_id', as: 'segments', onDelete: 'CASCADE' });
    AudioSegment.belongsTo(AudioTranscript, { foreignKey: 'transcript_id', as: 'transcript' });
    AudioEvidence.hasMany(AudioSpeaker, { foreignKey: 'audio_id', as: 'speakers', onDelete: 'CASCADE' });
    AudioSpeaker.belongsTo(AudioEvidence, { foreignKey: 'audio_id', as: 'audio' });
    AudioEvidence.hasMany(AudioAnalysis, { foreignKey: 'audio_id', as: 'analyses', onDelete: 'CASCADE' });
    AudioAnalysis.belongsTo(AudioEvidence, { foreignKey: 'audio_id', as: 'audio' });
    AudioEvidence.hasMany(AudioJob, { foreignKey: 'audio_id', as: 'jobs', onDelete: 'CASCADE' });
    AudioJob.belongsTo(AudioEvidence, { foreignKey: 'audio_id', as: 'audio' });
    AudioAnalysis.hasMany(AudioJob, { foreignKey: 'analysis_id', as: 'jobs', onDelete: 'CASCADE' });
    AudioJob.belongsTo(AudioAnalysis, { foreignKey: 'analysis_id', as: 'analysis' });
    AudioEvidence.hasMany(Documents, { foreignKey: 'audio_evidence_id', as: 'ragDocuments', onDelete: 'CASCADE' });
    Documents.belongsTo(AudioEvidence, { foreignKey: 'audio_evidence_id', as: 'audioEvidence' });
    AudioEvidence.hasMany(GeneratedDocument, { foreignKey: 'audio_evidence_id', as: 'degravacoes', onDelete: 'SET NULL' });
    GeneratedDocument.belongsTo(AudioEvidence, { foreignKey: 'audio_evidence_id', as: 'audioEvidence' });
    Profile.hasMany(AudioTermsAcceptance, { foreignKey: 'user_id', as: 'audioTermsAcceptances', onDelete: 'CASCADE' });
    AudioTermsAcceptance.belongsTo(Profile, { foreignKey: 'user_id', as: 'user' });
    // Eventos: só o usuário tem FK; audio_id fica sem FK para o registro sobreviver à exclusão do áudio
    Profile.hasMany(AudioEvidenceEvent, { foreignKey: 'user_id', as: 'audioEvents', onDelete: 'CASCADE' });
}

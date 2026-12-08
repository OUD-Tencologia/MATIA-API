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
}

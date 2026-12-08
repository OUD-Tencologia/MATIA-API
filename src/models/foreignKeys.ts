import conversation from './conversation.js'
import conversationDocuments from './conversation_documents.js'
import documents from './documents.js'
import messages from './messages.js'
import profile from './profile.js'

profile.hasMany(conversation, { foreignKey: 'user_id' })
conversation.belongsTo(profile, { foreignKey: 'user_id' })

conversation.hasMany(messages, {
  foreignKey: 'conversation_id',
  onDelete: 'CASCADE',
})
messages.belongsTo(conversation, { foreignKey: 'conversation_id' })

profile.hasMany(documents, { foreignKey: 'user_id' })
documents.belongsTo(profile, { foreignKey: 'user_id' })

conversation.hasMany(conversationDocuments, {
  foreignKey: 'conversation_id',
  onDelete: 'CASCADE',
})
conversationDocuments.belongsTo(conversation, { foreignKey: 'conversation_id' })

documents.hasMany(conversationDocuments, {
  foreignKey: 'document_id',
  onDelete: 'CASCADE',
})
conversationDocuments.belongsTo(documents, { foreignKey: 'document_id' })

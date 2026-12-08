import type { FastifyInstance } from 'fastify';
import { ChatMatiaController } from '../controllers/ChatMatiaController.js';
import type { AskQuestionDTO } from '../dtos/ChatDTO.js';
import { ERROS_DAS_ROTAS_RAG } from '../schemas/ragDocs.js'

const chatMatiaRoutes = async (fastify: FastifyInstance) => {


    fastify.post<{ Body: AskQuestionDTO }>(
        '/matia/ask',
        {
            schema: {
                tags: ['Matia AI'],
                summary: 'Faz uma pergunta jurídica para a IA (RAG)',
                description: 'Envia a pergunta ao RAG com a configuração de LLM padrão do backend e devolve resposta, fontes, validação, risco e custo. Exige Idempotency-Key. Pedido só de Word devolve kind=docx_offer sem chamar o RAG.' + ERROS_DAS_ROTAS_RAG,
                security: [{ bearerAuth: [] }],
                headers: {
                    type: 'object',
                    properties: {
                        'idempotency-key': {
                            type: 'string',
                            description: 'Obrigatório. Identifica a pergunta: 16–128 caracteres [A-Za-z0-9_-]. Reenvio usa a mesma chave.',
                        },
                    },
                },
                body: {
                    type: 'object',
                    required: ['question'],
                    properties: {
                        question: { type: 'string', minLength: 1 },
                        conversation_id: { type: 'string', format: 'uuid' },
                        response_style: { type: 'string', enum: ['objetiva', 'equilibrada', 'detalhada', 'didatica'] },
                        document_type: {
                            type: ['string', 'null'],
                            maxLength: 40,
                            description: 'Tipo de peça sugerido pelo atalho (contestacao, peticao_inicial, recurso...). Valor desconhecido é ignorado.',
                        },
                    },
                },
            },
            preHandler: [fastify.authenticate],
        },
        ChatMatiaController.askQuestion
    );
};

export default chatMatiaRoutes;
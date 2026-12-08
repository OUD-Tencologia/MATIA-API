import type { FastifyRequest, FastifyReply } from 'fastify';
import { ChatService } from '../services/ChatService.js';
import type { AskQuestionDTO } from "../dtos/ChatDTO.js";
import { UnauthorizedError, ValidationError } from '../errors/errors.js';
import { readIdempotencyKey } from '../utils/idempotencyKey.js';

interface JwtUser {
    id: string;
    role: string;
    empresa_id: string | null;
}

export class ChatMatiaController {

    /**
     * POST /api/matia/ask — pergunta jurídica como operação idempotente (spec 003).
     * Erros (inclusive os do RAG, com a operação anexada) seguem para o errorHandler central.
     */
    static async askQuestion(request: FastifyRequest<{ Body: AskQuestionDTO }>, reply: FastifyReply) {
        const user = request.user as JwtUser;
        if (!user?.id) throw new UnauthorizedError('Acesso negado. Usuário não autenticado.');

        const dto = request.body;
        if (!dto.question || dto.question.trim() === '') {
            throw new ValidationError('A pergunta jurídica não pode estar vazia.');
        }

        const idempotencyKey = readIdempotencyKey(request.headers);
        const response = await ChatService.askMatia(dto, user.id, { idempotencyKey, requestId: request.id });
        return reply.status(200).send(response);
    }
}

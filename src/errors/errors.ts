import { AppError } from './appError.js'
import type { ErrorDetails } from './appError.js'
import { ErrorCodes } from './errorCodes.js'
import type { ErrorCode } from './errorCodes.js'

export class ValidationError extends AppError {
  constructor(message: string, details?: ErrorDetails) {
    super(400, ErrorCodes.VALIDATION_ERROR, message, details)
  }
}

export class MissingFieldError extends ValidationError {
  constructor() {
    super('Dados faltando', {
      code: ErrorCodes.MISSING_FIELD,
    })
  }
}

export class InvalidCPFError extends ValidationError {
  constructor(cpf?: string) {
    super('CPF inválido', {
      field: 'cpf',
      value: cpf,
      code: ErrorCodes.INVALID_CPF,
    })
  }
}

export class InvalidOABError extends ValidationError {
  constructor(oab?: string) {
    super('Número de OAB inválido', {
      field: 'oab',
      value: oab,
      code: ErrorCodes.INVALID_OAB,
    })
  }
}

export class InvalidProcessNumberError extends ValidationError {
  constructor(processNumber?: string) {
    super('Número de processo Inválido (CNJ)', {
      field: 'processNumber',
      value: processNumber,
      code: ErrorCodes.INVALID_PROCESS_NUMBER,
    })
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Não autorizado. Por favor, faça login.') {
    super(401, ErrorCodes.UNAUTHORIZED, message)
  }
}

export class InvalideCredentialsError extends UnauthorizedError {
  constructor() {
    super('Email ou senha incorretos')
    this.code = ErrorCodes.INVALID_CREDENTIALS
  }
}

export class TokenExpiredError extends UnauthorizedError {
  constructor() {
    super('Token expirado. Por favor, faça login novamente.')
    this.code = ErrorCodes.TOKEN_EXPIRED
  }
}

export class InvalidTokenError extends UnauthorizedError {
  constructor() {
    super('Token inválido')
    this.code = ErrorCodes.INVALID_TOKEN
  }
}

export class ForbiddenError extends AppError {
  constructor(
    message = 'Acesso negado. Você não tem permissão para acessar este recurso.'
  ) {
    super(403, ErrorCodes.FORBIDDEN, message)
  }
}

export class InsufficientPermissionsError extends ForbiddenError {
  constructor(requiredPermission?: string) {
    super(
      requiredPermission
        ? `Permissão necessária: ${requiredPermission}`
        : 'Você não possui as permissões necessárias para esta operação'
    )
    this.code = ErrorCodes.INSUFFICIENT_PERMISSIONS
    this.details = { requiredPermission }
  }
}

export class NotFoundError extends AppError {
  constructor(resource: string, identifier?: string | number) {
    const message = identifier
      ? `${resource} com identificador "${identifier}" não foi encontrado`
      : `${resource} não encontrado`

    super(404, ErrorCodes.NOT_FOUND, message, {
      resource,
      identifier,
    })
  }
}

export class UserNotFoundError extends NotFoundError {
  constructor(identifier?: string) {
    super('Usuário', identifier)
    this.code = ErrorCodes.USER_NOT_FOUND
  }
}

export class DocumentNotFoundError extends NotFoundError {
  constructor(identifier?: string) {
    super('Documento', identifier)
    this.code = ErrorCodes.DOCUMENT_NOT_FOUND
  }
}

export class ProcessNotFoundError extends NotFoundError {
  constructor(identifier?: string) {
    super('Processo', identifier)
    this.code = ErrorCodes.PROCESS_NOT_FOUND
  }
}

export class ConflictError extends AppError {
  constructor(message: string, details?: ErrorDetails) {
    super(409, ErrorCodes.CONFLICT, message, details)
  }
}

export class DuplicateEmailError extends ConflictError {
  constructor(email: string) {
    super('Este email já está em uso.', {
      field: 'email',
      value: email,
      code: ErrorCodes.DUPLICATE_EMAIL,
    })
  }
}

export class DuplicateCPFError extends ConflictError {
  constructor(cpf: string) {
    super('Este CPF já está em uso.', {
      field: 'cpf',
      value: cpf,
      code: ErrorCodes.DUPLICATE_CPF,
    })
  }
}

export class DuplicateNumberError extends ConflictError {
  constructor(phone: string) {
    super('Este número de telefone já está em uso.', {
      field: 'phone',
      value: phone,
      code: ErrorCodes.DUPLICATE_PHONE,
    })
  }
}

export class BusinessRuleError extends AppError {
  constructor(message: string, details?: ErrorDetails) {
    super(422, ErrorCodes.BUSINESS_RULE_VIOLATION, message, details)
  }
}

export class InvalideStateError extends BusinessRuleError {
  constructor(resource: string, currentState: string, expectedState: string) {
    super(
      `${resource} está no estado "${currentState}", mas esperava-se "${expectedState}"`,
      {
        resource,
        currentState,
        expectedState,
        code: ErrorCodes.INVALID_STATE,
      }
    )
  }
}

/**
 * Limite de requisições excedido (spec 004, contracts/api.md A.4). Mensagem em português com o tempo de espera;
 * `retryAfterSeconds` vira o cabeçalho Retry-After no errorHandler.
 */
export class RateLimitExceededError extends AppError {
  public retryAfterSeconds: number

  constructor(retryAfterSeconds: number) {
    const segundos = Math.max(1, Math.ceil(retryAfterSeconds))
    super(
      429,
      ErrorCodes.TOO_MANY_REQUESTS,
      `Muitas tentativas. Tente novamente em ${formatarEspera(segundos)}.`,
      { retry_after_seconds: segundos }
    )
    this.retryAfterSeconds = segundos
  }
}

/** "45 segundos", "1 minuto", "15 minutos" */
function formatarEspera(segundos: number): string {
  if (segundos < 60) return `${segundos} ${segundos === 1 ? 'segundo' : 'segundos'}`
  const minutos = Math.ceil(segundos / 60)
  return `${minutos} ${minutos === 1 ? 'minuto' : 'minutos'}`
}

export class InternalServerError extends AppError {
  constructor(message = 'Erro Interno do servidor', details?: ErrorDetails) {
    super(500, ErrorCodes.INTERNAL_SERVER_ERROR, message, details, false)
  }
}

export class DataBaseError extends InternalServerError {
  constructor(originalError?: Error) {
    super('Erro ao acessar o Banco de dados', {
      code: ErrorCodes.DATABASE_ERROR,
      originalError: originalError,
    })
  }
}

export class ExternalServiceError extends InternalServerError {
  constructor(serviceName: string, originalError?: Error) {
    super(`Erro ao se comunicar com o serviço: ${serviceName} `, {
      serviceName,
      originalMessage: originalError?.message,
      code: ErrorCodes.EXTERNAL_SERVICE_ERROR,
    })
  }
}

export class TooManyRequestsError extends AppError {
  constructor(message: string = 'Muitas requisições. Tente novamente mais tarde.') {
    super(429, ErrorCodes.TOO_MANY_REQUESTS, message)
  }
}

export class TimeoutError extends InternalServerError {
  constructor(operation: string, timeout: number) {
    super(`Operação "${operation}" excedeu o tempo limite de ${timeout}ms`, {
      code: ErrorCodes.TIMEOUT_ERROR,
      operation,
      timeout,
    })
  }


}

// ─── Spec 001: DOCX com template e assinatura ─────────────────────────────

/** Arquivo de template não é um .docx (extensão, MIME ou conteúdo). 415 */
export class TemplateInvalidFormatError extends AppError {
  constructor(message = 'Envie um arquivo Word no formato .docx.') {
    super(415, ErrorCodes.TEMPLATE_INVALID_FORMAT, message)
  }
}

/** .docx protegido por senha ou arquivo OLE (.doc antigo). 422 */
export class TemplateProtectedError extends AppError {
  constructor(
    message = 'O arquivo está protegido por senha ou é um .doc antigo. Remova a proteção ou salve como .docx no Word.'
  ) {
    super(422, ErrorCodes.TEMPLATE_PROTECTED, message)
  }
}

export class TemplateCorruptedError extends AppError {
  constructor(message = 'Não foi possível abrir o arquivo: ele parece estar corrompido.') {
    super(422, ErrorCodes.TEMPLATE_CORRUPTED, message)
  }
}

export class TemplateMacroNotAllowedError extends AppError {
  constructor(message = 'Arquivos com macros (.docm) não são aceitos. Salve como .docx sem macros.') {
    super(422, ErrorCodes.TEMPLATE_MACRO_NOT_ALLOWED, message)
  }
}

export class TemplateNameTakenError extends AppError {
  constructor(name: string) {
    super(409, ErrorCodes.TEMPLATE_NAME_TAKEN, `Você já tem um template chamado "${name}".`, { field: 'name' })
  }
}

/** Já existe um texto pronto (ou atalho) com esse título para o mesmo dono. 409 */
export class SnippetTitleTakenError extends AppError {
  constructor(title: string) {
    super(409, ErrorCodes.SNIPPET_TITLE_TAKEN, `Você já tem um item chamado "${title}".`, { field: 'title' })
  }
}

/**
 * Nenhum provedor conseguiu transcrever o áudio (chave inválida, cota esgotada, fora do ar). 503.
 * `reason`: 'key' | 'quota' | 'unavailable' — a mensagem já explica o que fazer.
 */
export class TranscriptionUnavailableError extends AppError {
  constructor(reason: 'key' | 'quota' | 'unavailable' | 'not_configured', message: string) {
    super(503, ErrorCodes.TRANSCRIPTION_UNAVAILABLE, message, { reason })
  }
}

/** A conversa não tem resposta do assistente para virar documento. 422 */
export class NoDocumentContentError extends AppError {
  constructor(message = 'Esta conversa ainda não tem uma resposta da IA para gerar o documento.') {
    super(422, ErrorCodes.NO_DOCUMENT_CONTENT, message)
  }
}

export class SignatureInvalidOabError extends AppError {
  constructor(message = 'Número de OAB inválido: use de 1 a 7 dígitos, com uma letra opcional no fim.') {
    super(400, ErrorCodes.SIGNATURE_INVALID_OAB, message, { field: 'oab_number' })
  }
}

export class FileTooLargeError extends AppError {
  /** `decimal`: MB de 1.000.000 bytes (limite de documentos da spec 003, igual ao da API RAG). */
  constructor(maxBytes: number, unidade: 'binaria' | 'decimal' = 'binaria') {
    const base = unidade === 'decimal' ? 1_000_000 : 1024 * 1024
    const mb = Math.round((maxBytes / base) * 10) / 10
    super(413, ErrorCodes.FILE_TOO_LARGE, `O arquivo passa do limite de ${mb} MB.`, { maxBytes, max_bytes: maxBytes })
  }
}

export class UnsupportedMediaTypeError extends AppError {
  constructor(message: string) {
    super(415, ErrorCodes.UNSUPPORTED_MEDIA_TYPE, message)
  }
}

/** Usuário de empresa inativa (ou sem empresa) nos fluxos de IA e documentos. 403 */
export class CompanySuspendedError extends AppError {
  constructor(message = 'O acesso desta empresa está suspenso.') {
    super(403, ErrorCodes.COMPANY_SUSPENDED, message)
  }
}

/** O RAG recusou o pedido com uma explicação para o usuário (HTTP 422 do /ask). */
export class RagRequestRejectedError extends AppError {
  constructor(message: string) {
    super(422, ErrorCodes.RAG_REQUEST_REJECTED, message)
  }
}

// ─────────────────────────────────────────────
// Spec 003 — operação idempotente e falhas do RAG (contracts/api.md A.6)
// ─────────────────────────────────────────────

/** Estado de uma operação de pergunta/upload, devolvido junto com o erro para a tela. */
export interface OperationRef {
  id: string
  status: 'processing' | 'completed' | 'failed' | 'retryable' | 'uncertain'
  /** conversa da pergunta (a tela registra a conversa nova criada antes da falha) */
  conversation_id?: string | null
}

/** Erro das rotas de IA: carrega a operação (quando existe) e o Retry-After (quando o RAG informou). */
export class RagFlowError extends AppError {
  public retryAfterSeconds?: number

  constructor(
    statusCode: number,
    code: ErrorCode,
    message: string,
    extra: { operation?: OperationRef; retryAfterSeconds?: number; ragStatus?: number } = {}
  ) {
    const details: ErrorDetails = {}
    if (extra.operation) details['operation'] = extra.operation
    if (extra.retryAfterSeconds) details['retry_after_seconds'] = extra.retryAfterSeconds
    super(statusCode, code, message, Object.keys(details).length ? details : undefined)
    this.retryAfterSeconds = extra.retryAfterSeconds
  }

  /** Cópia do erro com a operação anexada (o RagClient não conhece a operação). */
  withOperation(operation: OperationRef): RagFlowError {
    return new RagFlowError(this.statusCode, this.code, this.message, {
      operation,
      retryAfterSeconds: this.retryAfterSeconds,
    })
  }
}

export class IdempotencyKeyRequiredError extends RagFlowError {
  constructor() {
    super(400, ErrorCodes.IDEMPOTENCY_KEY_REQUIRED, 'Cabeçalho Idempotency-Key ausente ou inválido (16 a 128 caracteres: letras, números, "-" ou "_").')
  }
}

export class IdempotencyKeyConflictError extends RagFlowError {
  constructor(operation?: OperationRef) {
    super(409, ErrorCodes.IDEMPOTENCY_KEY_CONFLICT, 'Esta operação já foi registrada com outro conteúdo. Envie como uma nova pergunta.', { operation })
  }
}

export class OperationInProgressError extends RagFlowError {
  constructor(operation?: OperationRef) {
    super(409, ErrorCodes.OPERATION_IN_PROGRESS, 'Esta pergunta ainda está sendo processada. Aguarde e verifique novamente.', { operation })
  }
}

export class OperationUncertainError extends RagFlowError {
  constructor(operation?: OperationRef) {
    super(504, ErrorCodes.OPERATION_UNCERTAIN, 'Não foi possível confirmar se a pergunta foi processada. Use "Verificar novamente" — a mesma operação será consultada, sem criar outra.', { operation })
  }
}

/** Nenhuma configuração de IA padrão ativa (ação do administrador). */
export class AiConfigMissingError extends AppError {
  constructor() {
    super(503, ErrorCodes.AI_CONFIG_MISSING, 'Nenhuma configuração de Inteligência Artificial ativa foi encontrada. Peça ao administrador para revisar a Configuração de LLMs.')
  }
}


// ─────────────────────────────────────────────
// Spec 007 — áudio como prova (contracts/api.md)
// ─────────────────────────────────────────────

/** O usuário ainda não aceitou a versão vigente do termo de uso de áudio (FR-001a). 428 */
export class AudioTermsRequiredError extends AppError {
  constructor(currentVersion: string) {
    super(
      428,
      ErrorCodes.TERMS_REQUIRED,
      'Antes de enviar o primeiro áudio, leia e aceite o termo de uso de gravações.',
      { current_version: currentVersion }
    )
  }
}

/** Aceite enviado para uma versão do termo que não é a vigente. 409 */
export class AudioTermsVersionMismatchError extends AppError {
  constructor(currentVersion: string) {
    super(409, ErrorCodes.TERMS_VERSION_MISMATCH, 'O termo foi atualizado. Leia a versão atual e aceite de novo.', {
      current_version: currentVersion,
    })
  }
}

/** Áudio acima da duração máxima (FR-002). 422 */
export class AudioTooLongError extends AppError {
  constructor(maxSeconds: number) {
    const horas = Math.round((maxSeconds / 3600) * 10) / 10
    super(422, ErrorCodes.AUDIO_TOO_LONG, `O áudio passa do limite de ${horas} hora(s). Divida a gravação em partes menores.`, {
      max_seconds: maxSeconds,
    })
  }
}

/** O mesmo arquivo já foi enviado nesta conversa (FR-006). 409 */
export class AudioDuplicateError extends AppError {
  constructor(existingAudioId: string, originalName: string) {
    super(409, ErrorCodes.AUDIO_DUPLICATE, `Este áudio já foi enviado nesta conversa ("${originalName}").`, {
      existing_audio_id: existingAudioId,
    })
  }
}

/** Ainda não há transcrição para ler ou revisar. 409 */
export class AudioNotTranscribedError extends AppError {
  constructor(message = 'A transcrição deste áudio ainda não está pronta.') {
    super(409, ErrorCodes.AUDIO_NOT_TRANSCRIBED, message)
  }
}

/** A ação usa a versão revisada: é preciso concluir a revisão antes (FR-017). 409 */
export class AudioReviewRequiredError extends AppError {
  constructor(message = 'Conclua a revisão da transcrição antes de continuar.') {
    super(409, ErrorCodes.REVIEW_REQUIRED, message)
  }
}

/** A revisão foi alterada em outra janela desde a leitura. 409 */
export class AudioRevisionConflictError extends AppError {
  constructor(currentRevision: number) {
    super(409, ErrorCodes.REVISION_CONFLICT, 'A transcrição foi alterada em outra janela. Recarregue para ver a versão atual.', {
      current_revision: currentRevision,
    })
  }
}

/** Reprocessar um áudio já revisado precisa de confirmação (FR-019). 409 */
export class AudioConfirmReplaceRevisedError extends AppError {
  constructor() {
    super(
      409,
      ErrorCodes.CONFIRM_REPLACE_REVISED,
      'Este áudio já foi revisado. Confirme se a nova transcrição automática deve substituir a sua revisão.'
    )
  }
}

/** O status atual do áudio não permite a ação. 409 */
export class AudioInvalidStateError extends AppError {
  constructor(message: string) {
    super(409, ErrorCodes.AUDIO_INVALID_STATE, message)
  }
}

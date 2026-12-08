// chat.dto.ts

export interface AskQuestionDTO {
    question: string;
    conversation_id?: string;
    response_style?: 'objetiva' | 'equilibrada' | 'detalhada' | 'didatica';
    /** Dica do tipo de peça quando a pergunta nasce de um atalho (spec 001, US6). Inválida = ignorada. */
    document_type?: string | null;
}

export interface SourceDTO {
    titulo: string;
    numero_norma?: string;
    artigo?: string;
    url_oficial?: string;
    trecho: string;
    score: number | null;
    ano_norma?: number;
    source_type?: string;
}

/** Operação idempotente que gerou a resposta (spec 003, contracts A.2). */
export interface OperationDTO {
    id: string;
    status: 'completed';
    /** true = devolvida do registro local, sem nova chamada ao RAG */
    replayed: boolean;
}

/** Custo como veio do RAG; null = pendente/indisponível (nunca zero inventado). */
export interface CostDTO {
    total: { usd: number | null; brl: number | null; pricing_status: string | null };
    exchange_rate: { usd_brl: number | null; exchange_status: string | null } | null;
}

export interface ChatResponseDTO {
    answer: string;
    sources: SourceDTO[];
    /** id da interação no RAG; null quando não há (ex.: oferta de Word, que não chama o RAG) */
    interaction_id: string | null;
    /** 'docx_offer' = resposta curta a um pedido só de Word (não passou pelo RAG) */
    kind?: 'docx_offer';
    conversation_id?: string;
    confidence?: number | null;
    risk_level?: string | null;
    validation_status?: string | null;
    pdf_url?: string | null;

    // Spec 001 (contracts/api.md §6)
    /** id da resposta do assistente salva */
    message_id?: string;
    legal_doc_type?: string | null;
    document_offer?: DocumentOfferDTO | null;

    // Spec 003
    operation?: OperationDTO;
    /** `metadata.usage` do RAG sem alteração */
    usage?: Record<string, unknown> | null;
    cost?: CostDTO | null;
}

/** Oferta de Word na resposta do chat (spec 001). */
export interface DocumentOfferDTO {
    requested: true;
    /** null → não há peça na conversa */
    source_message_id: string | null;
    /** presente quando o usuário marcou "não perguntar novamente" */
    document?: unknown;
    download_url?: string;
}

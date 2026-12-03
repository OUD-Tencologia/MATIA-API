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

export interface ChatResponseDTO {
    answer: string;
    sources: SourceDTO[];
    interaction_id: string;
    conversation_id?: string;
    confidence?: number;
    risk_level?: string;
    validation_status?: string;
    pdf_url?: string | null;

    // Spec 001 (contracts/api.md §6)
    /** id da resposta do assistente salva */
    message_id?: string;
    legal_doc_type?: string | null;
    document_offer?: DocumentOfferDTO | null;


    usage?: {
        llm: {
            input_tokens: number;
            output_tokens: number;
            total_tokens: number;
            thoughts_tokens?: number;
        };
        embedding?: {
            total_tokens: number;
        };
    };

    cost?: {
        total: {
            usd: number;
            brl: number;
        };
        exchange_rate?: {
            usd_brl: number;
        };
    };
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

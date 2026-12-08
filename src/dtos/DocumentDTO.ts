import type { CostDTO, OperationDTO } from './ChatDTO.js'

// DTO para upload de documento
export interface UploadDocumentDTO {
    conversation_id?: string | null;
    response_style?: 'objetiva' | 'equilibrada' | 'detalhada' | 'didatica';
}

// DTO para pergunta sobre documento
export interface AskDocumentDTO {
    question: string;
    conversation_id: string; // obrigatório — precisa saber de qual conversa buscar os document_ids
    response_style?: 'objetiva' | 'equilibrada' | 'detalhada' | 'didatica';
}

// Resposta do upload
export interface UploadDocumentResponseDTO {
    document_id: string;         // ID interno do banco (Documents)
    rag_document_id: string;     // UUID devolvido pelo RAG
    filename: string;
    status: string;
    chunks_created: number;
    conversation_id: string;     // conversa vinculada (nova ou existente)
    usage: {
        embedding: {
            total_tokens: number;
        };
    };
    cost: {
        total: {
            brl: number;
            usd: number;
        };
    };
}

// Resposta do ask sobre documento (spec 003, contracts A.3)
export interface AskDocumentResponseDTO {
    answer: string;
    conversation_id: string;
    message_id?: string;
    interaction_id: string | null;
    /** document_id = ID LOCAL do documento (nunca o ID do RAG) */
    sources: Array<{
        document_id: string | null;
        filename: string | null;
        trecho: string;
        score: number | null;
        page_start?: number | null;
        page_end?: number | null;
    }>;
    confidence: number | null;
    validation_status: string | null;
    risk_level: string | null;
    pdf_url?: string | null;
    operation: OperationDTO;
    usage: Record<string, unknown> | null;
    cost: CostDTO | null;
}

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
    /** ID LOCAL do documento (o ID do RAG não sai do servidor — contracts A.4) */
    document_id: string;
    filename: string;
    status: string;
    /** trechos indexados; null no replay (não é guardado) */
    chunks_created: number | null;
    conversation_id: string;     // conversa vinculada (nova ou existente)
    operation: OperationDTO;
    usage: Record<string, unknown> | null;
    cost: CostDTO | null;
    /** Spec 007 (US6): citações de áudio de prova conferidas contra a transcrição revisada */
    audio_citations?: Array<{ audio_id: string; original_name: string; label: string; text: string; corrected: boolean }>;
    /** Spec 007: minutagens citadas que não existem na transcrição (retiradas da resposta) */
    audio_citation_warnings?: string[];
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

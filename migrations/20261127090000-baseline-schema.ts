import type { QueryInterface } from 'sequelize'

/**
 * Baseline do schema do backend, extraída do banco de produção em 2026-12-03 (pg_dump --schema-only).
 *
 * Por quê: até aqui as tabelas eram criadas/alteradas por `sequelize.sync({ alter: true })` no boot,
 * e as 13 migrations antigas não rodavam num banco vazio (a primeira referenciava `profile` antes de
 * ela existir). Esta migration substitui aquelas: num banco vazio cria tudo; num banco existente
 * (produção, dev) não altera nada — todo comando é idempotente (IF NOT EXISTS / checagem por nome).
 *
 * Só tabelas do backend. As tabelas do RAG (tb_*, rag_*, lei_*, dim_lei, legal_area_release_event)
 * vivem no mesmo banco, mas pertencem ao serviço Api-Rag-Matia e não são tocadas aqui.
 */
const SQL = `
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'enum_activity_logs_action') THEN
    CREATE TYPE public.enum_activity_logs_action AS ENUM ('login', 'upload_document', 'delete_user');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'enum_activity_logs_entity_type') THEN
    CREATE TYPE public.enum_activity_logs_entity_type AS ENUM ('document', 'user', 'conversation');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'enum_company_plano') THEN
    CREATE TYPE public.enum_company_plano AS ENUM ('trial', 'basico', 'profissional', 'enterprise');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'enum_documents_analysis_analysis_type') THEN
    CREATE TYPE public.enum_documents_analysis_analysis_type AS ENUM ('sumario', 'analise_legal', 'extracao_entidade');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'enum_documents_status') THEN
    CREATE TYPE public.enum_documents_status AS ENUM ('enviando', 'processando', 'completo', 'erro');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'enum_llm_configs_ia') THEN
    CREATE TYPE public.enum_llm_configs_ia AS ENUM ('gpt', 'claude', 'gemini');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'enum_llm_configs_provider') THEN
    CREATE TYPE public.enum_llm_configs_provider AS ENUM ('openai', 'anthropic', 'gemini');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'enum_messages_role') THEN
    CREATE TYPE public.enum_messages_role AS ENUM ('user', 'assistant', 'system');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'enum_profile_role') THEN
    CREATE TYPE public.enum_profile_role AS ENUM ('SUPER-ADMIN', 'ADMIN', 'USER');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'enum_profile_status') THEN
    CREATE TYPE public.enum_profile_status AS ENUM ('ativo', 'inativo');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'enum_user_activity_logs_action_type') THEN
    CREATE TYPE public.enum_user_activity_logs_action_type AS ENUM ('login', 'logout', 'conversation_created', 'message_sent', 'document_uploaded', 'document_viewed', 'document_deleted', 'profile_updated', 'password_changed');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'enum_user_role_role') THEN
    CREATE TYPE public.enum_user_role_role AS ENUM ('admin', 'publico', 'SUPER-ADMIN', 'ADMIN', 'USER');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.company (
    id uuid NOT NULL,
    name character varying(255) NOT NULL,
    code character varying(255) NOT NULL,
    cnpj character varying(255) NOT NULL,
    email character varying(255) NOT NULL,
    phone character varying(255) NOT NULL,
    active boolean DEFAULT true,
    data_cadastro timestamp with time zone NOT NULL,
    usuarios_count integer DEFAULT 0,
    consulta_mes integer DEFAULT 0,
    custo_mes integer DEFAULT 0,
    plano public.enum_company_plano NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL
);

CREATE TABLE IF NOT EXISTS public.profile (
    id uuid NOT NULL,
    creation_time timestamp with time zone NOT NULL,
    updated_at timestamp with time zone,
    profile_password character varying(60) NOT NULL,
    cpf character varying(14) NOT NULL,
    telefone character varying(15),
    data_nascimento date NOT NULL,
    avatar_url text,
    nome character varying(255) NOT NULL,
    email character varying(255) NOT NULL,
    role public.enum_profile_role DEFAULT 'USER'::public.enum_profile_role NOT NULL,
    empresa_id uuid,
    area_juridica character varying(255) DEFAULT 'Todas'::character varying,
    status public.enum_profile_status DEFAULT 'ativo'::public.enum_profile_status NOT NULL,
    ultimo_acesso timestamp with time zone,
    permissoes jsonb,
    total_consultas integer DEFAULT 0 NOT NULL,
    total_tokens bigint DEFAULT 0 NOT NULL,
    total_custo_brl numeric(12,4) DEFAULT 0 NOT NULL,
    two_factor_secret character varying(255),
    two_factor_enabled boolean DEFAULT false NOT NULL,
    refresh_token text,
    password_reset_token text,
    password_reset_expires timestamp with time zone,
    primeiro_acesso boolean DEFAULT true NOT NULL
);

CREATE TABLE IF NOT EXISTS public.user_role (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    role public.enum_user_role_role NOT NULL,
    created_at timestamp with time zone NOT NULL
);

CREATE TABLE IF NOT EXISTS public.user_activity_logs (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    action_type public.enum_user_activity_logs_action_type NOT NULL,
    resource_type text,
    resource_id character varying(255),
    details jsonb,
    ip_address character varying(45),
    user_agent text,
    created_at timestamp with time zone NOT NULL
);

CREATE TABLE IF NOT EXISTS public.activity_logs (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    action public.enum_activity_logs_action NOT NULL,
    entity_type public.enum_activity_logs_entity_type,
    entity_id uuid,
    metadata jsonb DEFAULT '{}'::jsonb,
    ip_address character varying(255),
    created_at timestamp with time zone NOT NULL
);

CREATE TABLE IF NOT EXISTS public.llm_configs (
    id uuid NOT NULL,
    provider public.enum_llm_configs_provider NOT NULL,
    ia public.enum_llm_configs_ia NOT NULL,
    ia_model character varying(255) NOT NULL,
    api_key text NOT NULL,
    nome character varying(255) NOT NULL,
    ativo boolean DEFAULT true NOT NULL,
    padrao boolean DEFAULT false NOT NULL,
    max_tokens integer DEFAULT 4096 NOT NULL,
    temperatura double precision DEFAULT '0.5'::double precision NOT NULL,
    limite_custo double precision DEFAULT '100'::double precision NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL
);

CREATE TABLE IF NOT EXISTS public.conversation (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    company_id uuid,
    title text NOT NULL,
    is_favorite boolean DEFAULT false NOT NULL,
    last_message_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL
);

CREATE TABLE IF NOT EXISTS public.messages (
    id uuid NOT NULL,
    conversations_id uuid NOT NULL,
    content text NOT NULL,
    role public.enum_messages_role NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb,
    created_at timestamp with time zone NOT NULL
);

CREATE TABLE IF NOT EXISTS public.documents (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    original_name text NOT NULL,
    storage_path text NOT NULL,
    file_type text NOT NULL,
    file_size bigint NOT NULL,
    rag_document_id uuid,
    status public.enum_documents_status DEFAULT 'enviando'::public.enum_documents_status,
    progress integer DEFAULT 0,
    uploaded_at timestamp with time zone NOT NULL,
    processed_at timestamp with time zone
);

CREATE TABLE IF NOT EXISTS public.documents_tag (
    id uuid NOT NULL,
    name text NOT NULL,
    color text,
    created_at timestamp with time zone NOT NULL
);

CREATE TABLE IF NOT EXISTS public.document_tag_association (
    id uuid NOT NULL,
    document_id uuid NOT NULL,
    tag_id uuid NOT NULL,
    created_at timestamp with time zone NOT NULL
);

CREATE TABLE IF NOT EXISTS public.document_tag_relation (
    id uuid NOT NULL,
    document_id uuid NOT NULL,
    tag_id uuid NOT NULL,
    created_at timestamp with time zone NOT NULL
);

CREATE TABLE IF NOT EXISTS public.documents_analysis (
    id uuid NOT NULL,
    document_id uuid NOT NULL,
    conversation_id uuid,
    analysis_type public.enum_documents_analysis_analysis_type,
    result jsonb DEFAULT '{}'::jsonb,
    confidence_score double precision,
    created_at timestamp with time zone NOT NULL
);

CREATE TABLE IF NOT EXISTS public.conversation_document (
    id uuid NOT NULL,
    conversation_id uuid NOT NULL,
    document_id uuid NOT NULL,
    linked_at timestamp with time zone NOT NULL
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_pkey') THEN
    ALTER TABLE ONLY public.company ADD CONSTRAINT company_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profile_pkey') THEN
    ALTER TABLE ONLY public.profile ADD CONSTRAINT profile_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_role_pkey') THEN
    ALTER TABLE ONLY public.user_role ADD CONSTRAINT user_role_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_activity_logs_pkey') THEN
    ALTER TABLE ONLY public.user_activity_logs ADD CONSTRAINT user_activity_logs_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'activity_logs_pkey') THEN
    ALTER TABLE ONLY public.activity_logs ADD CONSTRAINT activity_logs_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'llm_configs_pkey') THEN
    ALTER TABLE ONLY public.llm_configs ADD CONSTRAINT llm_configs_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'conversation_pkey') THEN
    ALTER TABLE ONLY public.conversation ADD CONSTRAINT conversation_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'messages_pkey') THEN
    ALTER TABLE ONLY public.messages ADD CONSTRAINT messages_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'documents_pkey') THEN
    ALTER TABLE ONLY public.documents ADD CONSTRAINT documents_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'documents_tag_pkey') THEN
    ALTER TABLE ONLY public.documents_tag ADD CONSTRAINT documents_tag_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'document_tag_association_pkey') THEN
    ALTER TABLE ONLY public.document_tag_association ADD CONSTRAINT document_tag_association_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'document_tag_relation_pkey') THEN
    ALTER TABLE ONLY public.document_tag_relation ADD CONSTRAINT document_tag_relation_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'documents_analysis_pkey') THEN
    ALTER TABLE ONLY public.documents_analysis ADD CONSTRAINT documents_analysis_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'conversation_document_pkey') THEN
    ALTER TABLE ONLY public.conversation_document ADD CONSTRAINT conversation_document_pkey PRIMARY KEY (id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_cnpj_key') THEN
    ALTER TABLE ONLY public.company ADD CONSTRAINT company_cnpj_key UNIQUE (cnpj);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_code_key') THEN
    ALTER TABLE ONLY public.company ADD CONSTRAINT company_code_key UNIQUE (code);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_email_key') THEN
    ALTER TABLE ONLY public.company ADD CONSTRAINT company_email_key UNIQUE (email);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_phone_key') THEN
    ALTER TABLE ONLY public.company ADD CONSTRAINT company_phone_key UNIQUE (phone);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profile_cpf_key') THEN
    ALTER TABLE ONLY public.profile ADD CONSTRAINT profile_cpf_key UNIQUE (cpf);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profile_email_key') THEN
    ALTER TABLE ONLY public.profile ADD CONSTRAINT profile_email_key UNIQUE (email);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profile_telefone_key') THEN
    ALTER TABLE ONLY public.profile ADD CONSTRAINT profile_telefone_key UNIQUE (telefone);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'documents_tag_name_key') THEN
    ALTER TABLE ONLY public.documents_tag ADD CONSTRAINT documents_tag_name_key UNIQUE (name);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profile_empresa_id_fkey') THEN
    ALTER TABLE ONLY public.profile ADD CONSTRAINT profile_empresa_id_fkey FOREIGN KEY (empresa_id) REFERENCES public.company(id) ON UPDATE CASCADE ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_role_user_id_fkey') THEN
    ALTER TABLE ONLY public.user_role ADD CONSTRAINT user_role_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profile(id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'activity_logs_user_id_fkey') THEN
    ALTER TABLE ONLY public.activity_logs ADD CONSTRAINT activity_logs_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profile(id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'conversation_company_id_fkey') THEN
    ALTER TABLE ONLY public.conversation ADD CONSTRAINT conversation_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.company(id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'conversation_user_id_fkey') THEN
    ALTER TABLE ONLY public.conversation ADD CONSTRAINT conversation_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profile(id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'messages_conversations_id_fkey') THEN
    ALTER TABLE ONLY public.messages ADD CONSTRAINT messages_conversations_id_fkey FOREIGN KEY (conversations_id) REFERENCES public.conversation(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'documents_user_id_fkey') THEN
    ALTER TABLE ONLY public.documents ADD CONSTRAINT documents_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profile(id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'document_tag_association_document_id_fkey') THEN
    ALTER TABLE ONLY public.document_tag_association ADD CONSTRAINT document_tag_association_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.documents(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'document_tag_association_tag_id_fkey') THEN
    ALTER TABLE ONLY public.document_tag_association ADD CONSTRAINT document_tag_association_tag_id_fkey FOREIGN KEY (tag_id) REFERENCES public.documents_tag(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'document_tag_relation_document_id_fkey') THEN
    ALTER TABLE ONLY public.document_tag_relation ADD CONSTRAINT document_tag_relation_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.documents(id) ON UPDATE CASCADE ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'document_tag_relation_tag_id_fkey') THEN
    ALTER TABLE ONLY public.document_tag_relation ADD CONSTRAINT document_tag_relation_tag_id_fkey FOREIGN KEY (tag_id) REFERENCES public.documents_tag(id) ON UPDATE CASCADE ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'documents_analysis_conversation_id_fkey') THEN
    ALTER TABLE ONLY public.documents_analysis ADD CONSTRAINT documents_analysis_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversation(id);
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'documents_analysis_document_id_fkey') THEN
    ALTER TABLE ONLY public.documents_analysis ADD CONSTRAINT documents_analysis_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.documents(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'conversation_document_conversation_id_fkey') THEN
    ALTER TABLE ONLY public.conversation_document ADD CONSTRAINT conversation_document_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversation(id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'conversation_document_document_id_fkey') THEN
    ALTER TABLE ONLY public.conversation_document ADD CONSTRAINT conversation_document_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.documents(id) ON DELETE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_conversation_user_id ON public.conversation USING btree (user_id);

CREATE INDEX IF NOT EXISTS idx_documents_status ON public.documents USING btree (status);

CREATE INDEX IF NOT EXISTS idx_documents_user_id ON public.documents USING btree (user_id);

CREATE INDEX IF NOT EXISTS idx_user_activity_logs_action_type ON public.user_activity_logs USING btree (action_type);

CREATE INDEX IF NOT EXISTS idx_user_activity_logs_created_at ON public.user_activity_logs USING btree (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_user_activity_logs_resource ON public.user_activity_logs USING btree (resource_type, resource_id);

CREATE INDEX IF NOT EXISTS idx_user_activity_logs_user_id ON public.user_activity_logs USING btree (user_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_llm_configs_single_active_default ON public.llm_configs USING btree ((1)) WHERE ((ativo = true) AND (padrao = true));
`

export async function up(queryInterface: QueryInterface): Promise<void> {
  await queryInterface.sequelize.transaction(async (transaction) => {
    await queryInterface.sequelize.query(SQL, { transaction })
  })
}

export async function down(): Promise<void> {
  // Baseline: não há "desfazer" seguro (apagaria o schema inteiro com os dados).
}

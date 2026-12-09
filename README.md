# 🏛️ Matia Server (Fastify) — Documentação do Projeto

API REST desenvolvida com **Fastify + TypeScript** para o sistema **Matia Legal AI**, focada em gerenciamento de usuários, documentos, conversas, mensagens e logs de atividade.

---

## 📋 Índice

- [Tecnologias](#-tecnologias)
- [Bibliotecas](#-bibliotecas)
- [Funcionalidades](#-funcionalidades)
- [Documentos Word, templates e assinatura](#-documentos-word-templates-e-assinatura)
- [Segurança](#-segurança)
- [Integração com o motor de IA](#-integração-com-o-motor-de-ia-api-rag-matia)
- [Instalação](#-instalação)
- [Variáveis de Ambiente](#-variáveis-de-ambiente)
- [Executando o Projeto](#-executando-o-projeto)
- [Estrutura do Projeto](#-estrutura-do-projeto)
- [Arquitetura e Funcionamento](#-arquitetura-e-funcionamento)
- [Rotas da API](#-rotas-da-api)
- [Autenticação](#-autenticação)
- [Documentação Swagger](#-documentação-swagger)
- [Banco de Dados](#-banco-de-dados)
- [Scripts Disponíveis](#-scripts-disponíveis)
- [Contribuindo](#-contribuindo)

---

## 🚀 Tecnologias

| Tecnologia | Versão | Descrição |
|------------|--------|-----------|
| **Node.js** | 18+ | Runtime JavaScript (ESM) |
| **TypeScript** | 5.x | Tipagem estática |
| **Fastify** | 5.x | Framework web de alta performance |
| **Sequelize** | 6.x | ORM para PostgreSQL |
| **PostgreSQL** | 14+ | Banco de dados relacional |
| **Zod** | 4.x | Validação de schemas em runtime |
| **Biome** | 2.x | Linter e formatter |
| **Vitest** | 4.x | Framework de testes |

---

## 📦 Bibliotecas

### Dependências de Produção

| Biblioteca | Descrição |
|-----------|-----------|
| `fastify` | Core do servidor web |
| `@fastify/cors` | Controle de Cross-Origin Resource Sharing |
| `@fastify/env` | Carregamento e validação de variáveis de ambiente |
| `@fastify/helmet` | Headers HTTP de segurança (CSP, XSS, etc.) |
| `@fastify/jwt` | Autenticação via JSON Web Tokens |
| `@fastify/rate-limit` | Limitação de taxa de requisições |
| `@fastify/swagger` | Geração automática de documentação OpenAPI |
| `@fastify/swagger-ui` | Interface gráfica Swagger UI |
| `@fastify/type-provider-json-schema-to-ts` | Integração de tipo com JSON Schema |
| `fastify-type-provider-zod` | Integração do Zod como provedor de tipos |
| `zod` | Validação declarativa de schemas |
| `sequelize` | ORM para banco de dados relacional |
| `pg` | Driver PostgreSQL para Node.js |
| `bcrypt` | Hash seguro de senhas com salt |
| `cpf-cnpj-validator` | Validação de CPF/CNPJ brasileiros |
| `openai` | Integração com API da OpenAI (LLM) |
| `uuid` | Geração de identificadores únicos |
| `umzug` | Runner de migrations Sequelize |
| `glob` | Localização de arquivos por padrões |
| `yamljs` | Parsing de arquivos YAML |
| `sqlite3` | Banco SQLite (utilizado em testes) |

### Dependências de Desenvolvimento

| Biblioteca | Descrição |
|-----------|-----------|
| `@biomejs/biome` | Linter e formatter (Biome) |
| `vitest` | Framework de testes unitários |
| `@vitest/coverage-v8` | Cobertura de código com V8 |
| `@vitest/ui` | Interface visual para testes |
| `typescript` | Compilador TypeScript |
| `tsx` | Execução direta de TypeScript via ESM |
| `ts-node` | Execução de TypeScript no Node.js |
| `sequelize-cli` | CLI para criação e execução de migrations |
| `c8` | Gerador de relatórios de cobertura |
| `tsconfig-paths` | Suporte a path aliases do TypeScript |

---

## ✨ Funcionalidades

- ✅ Autenticação JWT
- ✅ CRUD completo de usuários (profiles)
- ✅ Gerenciamento de documentos
- ✅ Sistema de conversas e mensagens
- ✅ Chat jurídico com o motor de IA (Api-Rag-Matia), com fontes, validação, risco e custo
- ✅ Perguntas sobre documentos enviados (PDF, TXT, PNG, JPEG até 15 MB)
- ✅ Idempotência: reenvio da mesma pergunta não gera nova resposta nem nova cobrança
- ✅ Tags e categorização de documentos
- ✅ Análise de documentos
- ✅ Logs de atividade e auditoria
- ✅ Documentação automática (Swagger/OpenAPI)
- ✅ Migrations de banco de dados
- ✅ Geração de documentos Word (DOCX) a partir das respostas do chat, no papel timbrado do usuário
- ✅ Templates (upload de .docx ou formulário guiado com 5 layouts e escolha de fontes)
- ✅ Assinatura do advogado (texto + imagem opcional) inserida no fecho do documento
- ✅ Textos prontos e atalhos de peças (da plataforma e do usuário)
- ✅ "Meus Documentos": histórico com busca, filtros, renomear e excluir
- ✅ Pergunta por voz (transcrição com Gemini ou OpenAI, com troca automática de provedor)

---

## 📄 Documentos Word, templates e assinatura

Funcionalidades da spec `001-docx-template-signature` (detalhes em `specs/001-docx-template-signature/`).

| Rota | O que faz |
|------|-----------|
| `/api/document-templates` | Templates do usuário: upload de `.docx` (≤ 10 MB) ou formulário guiado (layouts `classic`, `side_band`, `centered`, `top_band`, `footer_band`), padrão, duplicar, excluir |
| `/api/signature` | Assinatura: nome, qualificação, OAB/UF, cidade, fecho e imagem PNG/JPG (≤ 1 MB) |
| `/api/text-snippets` | Textos prontos (`snippet`) e atalhos de peças (`shortcut`); itens da plataforma (`owner_id` nulo) só o SUPER-ADMIN altera |
| `/api/generated-documents` | Sugestão (janela "Gerar Word"), geração, lista paginada ("Meus Documentos"), renomear, excluir, URL de download (15 min) |
| `/api/chat/transcribe` | Transcreve a pergunta falada; responde 503 `TRANSCRIPTION_UNAVAILABLE` explicando a causa (chave, cota) |

**Fluxo de geração** (`GeneratedDocumentService.generate`, caminho único do botão "Gerar Word" e do pedido por texto no chat):

1. Escolhe a resposta da IA (a selecionada ou a última peça da conversa) e o tipo de peça (`LegalDocTypeDetector`).
2. Resolve o template: o escolhido, o padrão do usuário ou o Modelo MATIA (A4, margens ABNT, Arial 12).
3. Monta o corpo a partir do markdown, aplica o fecho (cidade, data por extenso em `APP_TIMEZONE`, assinatura e imagem) e compõe no template (`docx/DocumentAssembler`).
4. Salva no MinIO em `users/{userId}/generated/{id}.docx`, registra em `generated_documents` e devolve uma URL assinada.

**Armazenamento (MinIO)**: tudo do usuário fica sob `users/{userId}/` (`templates/`, `signature/`, `generated/`). Excluir um usuário apaga esse prefixo, `avatars/{userId}/` e os PDFs do chat (`pdfs/{empresa ou super-admin}/{userId}/`) antes do registro; os registros dependentes saem em cascata. Excluir uma conversa apaga os documentos gerados nela.

**Isolamento**: toda consulta filtra pelo dono do token; item de outro usuário responde `404`. Empresa suspensa recebe `403 COMPANY_SUSPENDED` nas operações de escrita e geração.

**Textos da plataforma**: a migration `20261127100500-seed-platform-text-snippets` insere 12 textos e 6 atalhos (idempotente; não sobrescreve edições do SUPER-ADMIN).

---

## 🛡️ Segurança

| Recurso | Descrição | Status |
|---------|-----------|--------|
| **Helmet** | Headers HTTP de segurança em toda a API (CSP, HSTS, X-Frame-Options, nosniff) | ✅ Ativo |
| **Rate Limiting** | 100 req/min global, 5 req/15min no login | ✅ Ativo |
| **CORS** | Origens vindas de `CORS_ORIGINS` | ✅ Ativo |
| **JWT** | Autenticação stateless com tokens | ✅ Ativo |
| **Bcrypt** | Hash de senhas com salt | ✅ Ativo |
| **Validação CPF** | Validação de documentos brasileiros | ✅ Ativo |
| **Error Handler** | Tratamento centralizado de erros | ✅ Ativo |

### Endurecimento (spec 005)

- **Empresas**: criar, editar e excluir só SUPER-ADMIN; ADMIN e USER veem só a própria empresa (USER, só
  `id` e `name`).
- **Tokens**: o token intermediário do 2FA (`typ: 'pre-auth'`, assinado com chave derivada do
  `JWT_SECRET`) não vale como token de acesso, e vice-versa. Sem `JWT_SECRET`/`JWT_REFRESH_SECRET` a API não
  sobe (sem valor padrão).
- **Usuário inativo**: não faz login, não renova a sessão e perde o acesso em até 15 minutos (fim do token
  de acesso); ao inativar, a sessão renovável é apagada.
- **Login**: e-mail inexistente, senha errada e usuário inativo têm a mesma resposta (`ERR_2001`) e o mesmo
  custo de bcrypt.
- **Senha**: trocar a senha (`/change-password`, `/first-access`) devolve token e cookie novos e encerra as
  outras sessões; redefinir pelo link encerra todas. O token de recuperação fica guardado como SHA-256.
- **Documentação**: `/docs` e `/docs/json` só existem com `API_DOCS_ENABLED=true` (desligado em produção).
- **MinIO**: na VPS, as portas 9000/9001 escutam só em `127.0.0.1`. Os downloads dos usuários passam pelo
  nginx (`/matia-documentos/`, porta 443). Para abrir o console, use um túnel SSH:
  `ssh -L 9001:127.0.0.1:9001 matia@192.168.17.16` e acesse `http://localhost:9001`.

### Configuração de CORS

Em `src/config/cors.ts` (testado em `tests/cors.test.ts`). As origens aceitas vêm **só** da variável
`CORS_ORIGINS`, separadas por vírgula (espaços e barra final são ignorados). Nada fica fixo no código.

- Produção: `CORS_ORIGINS=https://192.168.17.16`. O front é servido pelo mesmo endereço, então o CORS só
  importa para origens diferentes.
- Desenvolvimento com `ng serve`: `CORS_ORIGINS=http://localhost:4200` (o front chama `http://localhost:3002`).
- Vazio: nenhuma origem cruzada é aceita e a API registra um aviso no log ao subir.

Cabeçalhos aceitos: `Content-Type`, `Authorization`, `X-Requested-With` e `Idempotency-Key`; expõe
`Retry-After`.

### Rate Limiting

Plugin global em `src/plugins/ratelimit.ts` (testado em `tests/rateLimit.test.ts`), contado por cliente.

| Rota | Limite | Janela | Chave |
|------|--------|--------|-------|
| Global (toda a API, menos `GET /api/health`) | 100 requisições | 1 minuto | IP |
| Login (`POST /api/auth/login`) | 5 | 15 minutos | IP |
| Renovação de sessão (`POST /api/auth/refresh`) | 10 | 15 minutos | IP |
| 2FA (`POST /api/auth/login-2fa`) | 5 | 5 minutos | IP |
| Recuperação de senha (`POST /api/auth/forgot-password`) | 3 | 15 minutos | IP |
| Criação de usuário pelo admin (`POST /api/profile`) | 3 | 1 hora | IP |
| Foto do perfil (`POST /api/profile/me/avatar`) | 20 | 1 hora | IP |
| Pergunta por voz (`POST /api/chat/transcribe`) | 30 | 1 minuto | IP |
| Geração de Word (`POST /api/generated-documents`) | 20 | 1 minuto | usuário |

Ao passar do limite, a resposta é `429` no envelope padrão (`ERR_7000`), com a mensagem em português
("Muitas tentativas. Tente novamente em 15 minutos."), `details.retry_after_seconds` e o cabeçalho
`Retry-After`.

**IP real atrás do nginx**: a API só confia no `X-Forwarded-For` quando `TRUST_PROXY` está definido
(`1` na VPS). O nginx (`infra/vps/nginx.conf`) **substitui** esse cabeçalho pelo endereço de quem conectou
(`$remote_addr`), então um valor forjado pelo cliente não troca o IP. Sem `TRUST_PROXY` atrás do nginx,
todos os clientes contariam como um só e o limite de login bloquearia todo mundo junto; com `TRUST_PROXY`
ligado e uma requisição sem `X-Forwarded-For`, a API avisa uma vez no log.

---

## 🤖 Integração com o motor de IA (Api-Rag-Matia)

Spec: `specs/003-rag-integration-acceptance` (na raiz do workspace). Resumo do que vale para quem mexe aqui:

- **Um único cliente**: toda chamada ao RAG passa por `src/services/rag/RagClient.ts`, que monta a
  identidade (`company_id`/`user_id` no corpo e em `X-MATIA-Company-ID`/`X-MATIA-User-ID`), a chave do
  gateway e a configuração de LLM padrão (tela "Config. LLMs"). Nada disso vem do navegador.
- **Idempotência**: `POST /api/matia/ask`, `/api/documents/ask` e `/api/documents/upload` exigem o
  cabeçalho `Idempotency-Key` (16–128 caracteres `[A-Za-z0-9_-]`). Cada operação fica em `rag_operations`
  (único por usuário + tipo + chave) com a impressão digital do pedido:
  - mesma chave e mesmo pedido concluído → replay do resultado gravado, sem chamar o RAG nem somar consulta;
  - mesma chave com pedido diferente → `409 IDEMPOTENCY_KEY_CONFLICT`;
  - resultado desconhecido (tempo esgotado, rede) → `504 OPERATION_UNCERTAIN`; o usuário verifica com a mesma chave.
- **Custo**: lido de `metadata.cost` do RAG. `brl: null` é pendente (conta em `consultas_custo_pendente`),
  nunca zero.
- **Upload**: tipo conferido pelo conteúdo (`src/utils/fileSignature.ts`), limite `MATIA_DOCUMENT_MAX_BYTES`;
  ordem RAG → MinIO → banco, e o objeto é apagado se algo falhar depois de gravá-lo. O `document_id` do RAG
  fica só no banco; a API devolve o ID local.
- **Erros**: tabela completa no Swagger (`/docs`) de cada rota acima e em `contracts/api.md` A.6 da spec.

---

## 📥 Instalação

### Pré-requisitos

- Node.js 18+
- PostgreSQL 14+
- npm ou yarn

### Passos

```bash
# 1. Clone o repositório
git clone https://github.com/gedsss/matia-server-fastify-teste.git
cd matia-server-fastify-teste

# 2. Instale as dependências
npm install

# 3. Configure as variáveis de ambiente
cp .env.example .env
# Edite o arquivo .env com suas configurações

# 4. Execute as migrations
npm run migrate

# 5. Inicie o servidor
npm run dev
```

---

## 🔐 Variáveis de Ambiente

Crie um arquivo `.env` baseado no `.env.example`:

```env
# Servidor
NODE_ENV=development
LOG_LEVEL=info

# JWT
JWT_SECRET=sua_chave_secreta_muito_segura_aqui

# Banco de Dados
DB_HOST=localhost
DB_PORT=5432
DB_NAME=matia_db
DB_USER=seu_usuario
DB_PASS=sua_senha

# LLM (OpenAI)
OPENAI_API_KEY=sk-...
OPENAI_MODEL=gpt-4-turbo-preview
OPENAI_TEMPERATURE=0.7
OPENAI_MAX_TOKENS=2000

# Chat
CHAT_HISTORY_LIMIT=10
CHAT_RATE_LIMIT_MAX=30
CHAT_RATE_LIMIT_WINDOW=1m

# Feature Flags
ENABLE_STREAMING=false
ENABLE_RAG=false

# RAG (Api-Rag-Matia)
MATIA_RAG_BASE_URL=http://localhost:4001
MATIA_RAG_API_KEY=
# Envia o tipo de peça (contestacao, peticao_inicial...) ao RAG no /ask. Ligar só quando o RAG aceitar o campo.
MATIA_RAG_SEND_DOCUMENT_TYPE=false
# Prazos das chamadas ao RAG (ms). Um pouco acima dos do RAG (120 s / 900 s); o nginx espera 150 s / 960 s
MATIA_RAG_TIMEOUT_MS=130000
MATIA_RAG_DOCUMENT_TIMEOUT_MS=910000
# Limite do upload de documentos, em bytes (decimal: 15 MB)
MATIA_DOCUMENT_MAX_BYTES=15000000

# Documentos: fuso das datas por extenso ("Cuiabá, 3 de dezembro de 2026")
APP_TIMEZONE=America/Cuiaba

# Pergunta por voz: usa a chave de um modelo Gemini/OpenAI ativo em Config. LLMs;
# sem isso (ou se falhar), tenta GEMINI_API_KEY e depois OPENAI_API_KEY
GEMINI_API_KEY=
TRANSCRIBE_GEMINI_MODEL=gemini-2.5-flash
TRANSCRIBE_OPENAI_MODEL=whisper-1

# CORS: origens aceitas, separadas por vírgula (vazio = só a mesma origem, com aviso no log)
# Produção: https://192.168.17.16 · desenvolvimento com ng serve: http://localhost:4200
CORS_ORIGINS=http://localhost:4200

# Proxies confiáveis para o IP real do cliente (rate limit): "1" atrás do nginx da VPS,
# ou lista de IPs/CIDR. Vazio = não confia (desenvolvimento sem proxy)
TRUST_PROXY=

# Documentação interativa da API em /docs e /docs/json: true só em desenvolvimento.
# Ausente ou false (produção) = as duas rotas respondem 404
API_DOCS_ENABLED=true

# MinIO (arquivos de templates, assinaturas e documentos gerados)
MINIO_ENDPOINT=localhost
MINIO_PORT=9000
MINIO_USE_SSL=false
MINIO_ROOT_USER=
MINIO_ROOT_PASSWORD=
MINIO_BUCKET=matia-documentos
MINIO_PUBLIC_HOST=localhost
MINIO_PUBLIC_PORT=9000
MINIO_PUBLIC_USE_SSL=false
```

---

## ▶️ Executando o Projeto

```bash
# Desenvolvimento (com hot reload via tsx)
npm run dev

# Produção
npm run build
npm start

# Verificar lint
npm run lint

# Formatar código
npm run format

# Testes
npm test

# Testes com cobertura
npm run coverage
```

O servidor estará disponível em: `http://localhost:3002`

---

## 📁 Estrutura do Projeto

```
matia-server-fastify-teste/
├── migrations/                          # Migrations do banco de dados (Sequelize CLI)
├── scripts/                             # Scripts utilitários (ex.: runMigrations.ts)
├── src/
│   ├── config/
│   │   └── config.json                  # Configuração do Sequelize por ambiente
│   ├── controllers/                     # Lógica de negócio de cada recurso
│   │   ├── loginController.ts           # Autenticação e geração de JWT
│   │   ├── ProfileController.ts         # CRUD de usuários (valida CPF, hash bcrypt)
│   │   ├── chatController.ts            # Integração com LLM (OpenAI)
│   │   ├── documentsController.ts
│   │   ├── documents_tagsController.ts
│   │   ├── documents_tags_relationController.ts
│   │   ├── documents_analysisController.ts
│   │   ├── conversationController.ts
│   │   ├── activity_logsController.ts
│   │   ├── user_activity_logController.ts
│   │   └── user_roleController.ts
│   ├── errors/                          # Classes de erro customizadas
│   │   ├── appError.ts                  # Classe base AppError
│   │   ├── errorCodes.ts                # Códigos de erro padronizados
│   │   └── errors.ts                    # Erros específicos da aplicação
│   ├── middleware/                      # Middlewares Fastify
│   │   ├── asyncHandler.ts              # Wrapper para handlers assíncronos
│   │   └── errorHandler.ts              # Tratamento centralizado de erros
│   ├── models/                          # Modelos Sequelize (TypeScript)
│   │   ├── index.ts                     # Bootstrap de modelos e associações
│   │   ├── foreignKeys.ts               # Definição de todas as associações
│   │   ├── profile.ts
│   │   ├── user_roles.ts
│   │   ├── user_activity_log.ts
│   │   ├── messages.ts
│   │   ├── documents.ts
│   │   ├── documents_tags.ts
│   │   ├── documents_tags_relation.ts
│   │   ├── documents_analysis.ts
│   │   ├── conversation.ts
│   │   ├── conversation_documents.ts
│   │   └── activity_logs.ts
│   ├── plugins/                         # Plugins Fastify registrados no servidor
│   │   ├── authPlugin.ts                # Autenticação JWT (@fastify/jwt)
│   │   ├── helmet.ts                    # Headers de segurança (@fastify/helmet)
│   │   └── ratelimit.ts                 # Rate limiting (@fastify/rate-limit)
│   ├── routes/                          # Definição de rotas e associação com controllers
│   │   ├── loginRoutes.ts
│   │   ├── profileRoutes.ts
│   │   ├── chatRoutes.ts
│   │   ├── documentsRoutes.ts
│   │   ├── documents_tagsRoutes.ts
│   │   ├── documents_tags_relationsRoutes.ts
│   │   ├── documents_analysisRoutes.ts
│   │   ├── conversationRoutes.ts
│   │   ├── activity_logsRoutes.ts
│   │   ├── user_activity_logRoutes.ts
│   │   └── user_roleRoutes.ts
│   ├── schemas/                         # Schemas de validação Zod / JSON Schema
│   │   ├── profileSchema.ts
│   │   ├── chatSchema.ts
│   │   ├── documentsSchema.ts
│   │   ├── documents_tagsSchema.ts
│   │   ├── documents_tags_relationSchema.ts
│   │   ├── documents_analysisSchema.ts
│   │   ├── conversationSchema.ts
│   │   ├── conversation_documentsSchema.ts
│   │   ├── activity_logsSchema.ts
│   │   ├── user_activity_logSchema.ts
│   │   └── user_rolesSchema.ts
│   ├── services/                        # Serviços de domínio
│   │   └── llmService.ts                # Comunicação com a API da OpenAI
│   ├── utils/                           # Funções auxiliares
│   │   ├── logger.ts                    # Configuração de logging
│   │   ├── response.ts                  # Helpers de resposta HTTP (success/fail)
│   │   └── verifyCredentials.ts         # Verificação de credenciais no login
│   ├── db.ts                            # Instância e conexão com o banco (Sequelize)
│   └── server.ts                        # Ponto de entrada: Fastify, plugins e rotas
├── tests/                               # Testes automatizados (Vitest)
├── .env.example                         # Template de variáveis de ambiente
├── .gitignore
├── biome.json                           # Configuração do Biome (linter/formatter)
├── package.json
├── swagger.yaml                         # Especificação OpenAPI complementar
├── tsconfig.json                        # Configuração TypeScript
└── vitest.config.ts                     # Configuração do Vitest
```

---

## 🏗️ Arquitetura e Funcionamento

### Fluxo da API

```
Requisição HTTP
      │
      ▼
  Fastify (server.ts)
      │  ├── Plugins: helmet, rate-limit, cors, jwt, swagger
      │
      ▼
  Route (routes/*.ts)
      │  └── Aplica schema de validação (Zod / JSON Schema)
      │
      ▼
  Controller (controllers/*.ts)
      │  ├── Valida dados de entrada
      │  ├── Acessa Model (Sequelize) ou Service
      │  └── Retorna resposta padronizada (utils/response.ts)
      │
      ▼
  Model (models/*.ts)
      │  └── Sequelize ↔ PostgreSQL
      │
      ▼
  Resposta JSON
```

### Autenticação JWT

1. O cliente envia `POST /api/auth/login` com `email` e `password`.
2. `loginController` verifica as credenciais via `verifyCredentials.ts` (bcrypt compare).
3. Em caso de sucesso, gera um token JWT assinado com `JWT_SECRET` via `@fastify/jwt`.
4. Rotas protegidas verificam o token no header `Authorization: Bearer <token>` através do `authPlugin.ts`.

### Validação com Zod

Cada rota possui um schema Zod definido em `src/schemas/`. O `fastify-type-provider-zod` integra a validação automaticamente ao ciclo de vida do Fastify, garantindo que dados inválidos sejam rejeitados antes de chegarem ao controller.

### Integração com o motor de IA

As perguntas vão para a API RAG (`/api/matia/ask` e `/api/documents/ask`), descrita na seção de integração
acima. O chat antigo, que chamava a OpenAI direto (`chatController` + `llmService`), foi removido na spec 004.

### Banco de Dados

- `src/db.ts` exporta a instância única do Sequelize configurada via `src/config/config.json`.
- `src/models/foreignKeys.ts` centraliza todas as associações (`belongsTo` / `hasMany`) entre os modelos, e é importado antes de qualquer `sync`.
- Migrations são gerenciadas pelo `sequelize-cli` com o runner `umzug` via `scripts/runMigrations.ts`.

---

## 🛣️ Rotas da API

### 🔓 Rotas Públicas (sem autenticação)

| Método | Rota | Descrição |
|--------|------|-----------|
| `POST` | `/api/auth/login` | Realizar login |
| `POST` | `/api/profile/profile` | Criar novo usuário (registro) |

### 🔐 Rotas Protegidas (requer JWT)

#### Profile (Usuários)
| Método | Rota | Descrição |
|--------|------|-----------|
| `GET` | `/api/profile/profile/:id` | Buscar usuário por ID |
| `PUT` | `/api/profile/profile/:id` | Atualizar usuário |
| `DELETE` | `/api/profile/profile/:id` | Deletar usuário |

#### Mensagens
As mensagens são lidas pelo histórico da própria conversa (`GET /api/conversations/:id/messages`, só o dono).
O CRUD genérico `/api/messages` foi removido na spec 003 (expunha mensagens de qualquer usuário).

#### Documents (Documentos para análise)
| Método | Rota | Descrição |
|--------|------|-----------|
| `POST` | `/api/documents/upload` | Envia um documento (PDF, TXT, PNG ou JPEG) para análise e vincula à conversa |
| `POST` | `/api/documents/ask` | Pergunta sobre os documentos de uma conversa do próprio usuário |

O CRUD genérico de `/api/documents` e as rotas `/api/conversation_documents` foram removidos na spec 003.

#### Painel
| Método | Rota | Descrição |
|--------|------|-----------|
| `GET` | `/api/dashboard?period=7d\|30d\|90d\|1y&company_id=` | Consultas, tokens e custo (ADMIN: a própria empresa; SUPER-ADMIN: todas ou uma) |

#### Pergunta por voz
| Método | Rota | Descrição |
|--------|------|-----------|
| `POST` | `/api/chat/transcribe` | Transcreve um áudio (multipart, campo `file`) |

#### Rotas removidas na spec 004
Os CRUDs genéricos sem conferência de dono (`/api/documents_tags`, `/api/documents_tags_relations`,
`/api/documents_analyses`, `/api/activity_logs`, `/api/user_activity_log`, `/api/user_roles`) e o chat antigo
(`/api/chat/message`, `/new`, `/history/:id`, `/conversations`, `/conversation/:id`) respondem `404`.

#### Conversations (Conversas)
| Método | Rota | Descrição |
|--------|------|-----------|
| `POST` | `/api/conversations/conversations` | Criar conversa |
| `GET` | `/api/conversations/conversations/:id` | Buscar conversa |
| `PUT` | `/api/conversations/conversations/:id` | Atualizar conversa |
| `DELETE` | `/api/conversations/conversations/:id` | Deletar conversa |

---

## 🔑 Autenticação

A API utiliza **JWT (JSON Web Tokens)** para autenticação.

### Login

```bash
curl -X POST http://localhost:3002/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{
    "email": "usuario@email.com",
    "password": "senha123"
  }'
```

**Resposta:**
```json
{
  "message": "Login bem-sucedido",
  "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "userData": {
    "user_id": "uuid-do-usuario",
    "user_role": "publico"
  }
}
```

### Usando o Token

Inclua o token no header `Authorization`:

```bash
curl -X GET http://localhost:3002/api/profile/profile/uuid-do-usuario \
  -H "Authorization: Bearer SEU_TOKEN_JWT"
```

### Registro de Novo Usuário

```bash
curl -X POST http://localhost:3002/api/profile/profile \
  -H "Content-Type: application/json" \
  -d '{
    "nome": "João Silva",
    "email": "joao@email.com",
    "cpf": "12345678901",
    "telefone": "11999999999",
    "data_nascimento": "1990-01-01",
    "profile_password": "senha123"
  }'
```

---

## 📖 Documentação Swagger

A documentação interativa da API fica em `/docs` (JSON em `/docs/json`) **só quando
`API_DOCS_ENABLED=true`** (o `.env.example` já vem assim para desenvolvimento). Ausente ou `false`, como em
produção, as duas rotas respondem 404.

```
http://localhost:3002/docs
```

Funcionalidades:
- 📋 Lista todas as rotas disponíveis
- 🧪 Permite testar endpoints diretamente
- 📝 Mostra schemas de request/response
- 🔐 Suporta autenticação JWT

A especificação OpenAPI complementar está disponível em [swagger.yaml](swagger.yaml).

---

## 🗄️ Banco de Dados

### Modelos

| Modelo | Tabela | Descrição |
|--------|--------|-----------|
| `Profile` | `profile` | Usuários do sistema |
| `UserRole` | `user_roles` | Funções/papéis dos usuários |
| `UserActivityLog` | `user_activity_log` | Log de ações dos usuários |
| `Messages` | `messages` | Mensagens das conversas |
| `Documents` | `documents` | Documentos enviados |
| `DocumentsTags` | `documents_tags` | Tags para documentos |
| `DocumentsTagsRelation` | `documents_tags_relation` | Relação documento-tag |
| `DocumentsAnalysis` | `documents_analysis` | Análises de documentos |
| `Conversation` | `conversations` | Conversas/chats |
| `ConversationDocuments` | `conversation_documents` | Documentos por conversa |
| `ActivityLogs` | `activity_logs` | Logs administrativos |

### Diagrama de Relacionamentos

```
Profile (1) ────────── (N) UserRole
   │
   ├──────────────────── (N) UserActivityLog
   │
   ├──────────────────── (N) Documents
   │                          │
   │                          ├── (N) DocumentsTagsRelation ── (N) DocumentsTags
   │                          │
   │                          └── (N) DocumentsAnalysis
   │
   └──────────────────── (N) Conversation
                              │
                              ├── (N) Messages
                              │
                              └── (N) ConversationDocuments
```

---

## 📜 Scripts Disponíveis

| Script | Comando | Descrição |
|--------|---------|-----------|
| `dev` | `npm run dev` | Inicia em modo desenvolvimento (tsx, hot reload) |
| `build` | `npm run build` | Compila TypeScript para `dist/` |
| `start` | `npm start` | Inicia em produção (`dist/server.js`) |
| `migrate` | `npm run migrate` | Executa migrations via umzug |
| `test` | `npm test` | Executa testes com Vitest |
| `test:watch` | `npm run test:watch` | Testes em modo watch |
| `coverage` | `npm run coverage` | Relatório de cobertura de código |

---

## 🤝 Contribuindo

1. Faça um fork do projeto
2. Crie uma branch para sua feature (`git checkout -b feature/nova-feature`)
3. Commit suas mudanças (`git commit -m 'Adiciona nova feature'`)
4. Push para a branch (`git push origin feature/nova-feature`)
5. Abra um Pull Request

---

## 👤 Autor

**gedsss**

- GitHub: [@gedsss](https://github.com/gedsss)

---
# Changelog

## [Unreleased] - 2026-12-08

### UI / UX & Modo Escuro
- **Largura total**: removidas restrições `max-w-7xl` / `max-w-screen-xl` / `max-w-3xl` / `max-w-2xl` em `AppShell`, `ArticleForm`, `ArticleView` e `PublicWidget` para que todas as telas ocupem toda a largura disponível.
- **Contraste no modo escuro**: ajustados tokens `[data-theme='dark']` (`--background`, `--card`, `--border`, `--input`, `--muted-foreground`), adicionadas variáveis `--tw-prose-*` em `.prose` para inversão automática de textos Markdown/TipTap, sincronização da classe `.dark` em `applyTheme`, preservação da escala escura em `applyBrand` e variantes `dark:` nos badges de status.
- **Limpeza visual (anti-slop)**: removidos ícones decorativos em `PageHeader`, substituído `Sparkles` por `Bot`, removidos subtítulos redundantes nas telas administrativas/KB e restaurado o cursor padrão de links, botões e inputs.

### Inteligência Artificial & RAG
- **Streaming real**: `AIProvider::chat()` agora lê o stream PSR-7 linha a linha (`parseSseStream`) em vez de carregar o corpo completo em memória.
- **Busca híbrida (vetorial + lexical)**: `VectorSearchService::search()` combina similaridade de cosseno (`pgvector`) com `ts_rank_cd` em português e retorna os títulos dos artigos.
- **Fontes citadas (`sources`) e idioma**: `ChatController` e `PublicWidgetController` passam `sources`, `confidence` e `confidence_level` no SSE, persistem `sources` na mensagem e injetam o idioma configurado (`pt-BR`, `en-US`, `es`) no system prompt.
- **Prompt injection**: `PromptInjectionDetector` normaliza caracteres zero-width/espaços e inclui padrões em português.
- **Métricas RAG**: `HealthController` expõe `rag_metrics` (`high`, `low`, `none`) exibido na tela de Saúde do Sistema.
- **Remoção temporária de imagens na IA**: removido `AIProvider::analyzeImages()`, validação de `images` em `ChatController` e UI de upload/anexo de imagens no chat.

### Segurança
- **Auditoria sem senhas**: `UserController` exclui `password` do log de auditoria, bloqueia autodesativação e revoga tokens Sanctum ao desativar usuário.
- **Proteção contra SSRF**: criada a regra `SafeExternalUrl` aplicada em `SettingsController` para `endpoint`, `embedding_endpoint` e `teams_webhook_url` (restrito a domínios Microsoft via HTTPS), além de criptografia (`Encryptable`) e mascaramento de `teams_webhook_url`.
- **Widget & Headers**: `SecurityHeaders` agora cobre `api/widget*`; rotas `close` e `transfer` do widget usam `throttle:widget-chat`; `sabia-widget` valida `primaryColor` contra injeção CSS e valida `event.origin` no `postMessage`; `PublicWidget` abre links externos com `noopener,noreferrer`.
- **Frontend & Sidecar**: `api.ts` limpa sessão em `401` e evita `SyntaxError` em respostas vazias; `TipTapEditor` valida protocolo de links; `MarkdownRenderer` escapa HTML no fallback de código; `embedding-sidecar` usa `hmac.compare_digest`, `min_length=1`, `HF_HOME` compartilhado e usuário não-root `appuser`.

### Desempenho & Correções de Bugs
- **Filas assíncronas**: criados `ProcessArticleChunksJob` e `SendTeamsNotificationJob` para processamento de chunks/embeddings e notificações do Teams fora do ciclo HTTP, com worker em background no `docker-entrypoint.sh` quando `QUEUE_CONNECTION != sync`.
- **Sem mensagens órfãs**: `ChatController` e `PublicWidgetController` geram o embedding antes de persistir `Conversation` e `Message`.
- **Correções diversas**: proteção contra loop infinito quando `chunk_overlap >= chunk_size`, alinhamento do versionamento de artigos em `adminUpdate`/`revert`, reset explícito do contexto RLS em `SetRlsContext`, `source` adicionado em `KnowledgeGap::$fillable`, validação de datas nos logs de auditoria/sistema, correção de `<SelectItem value="">` no Radix Select, modais de revisão/rejeição em `ArticleSuggestionReview`, reset da busca em `KnowledgeBase`, fallback de erro em `ErrorBoundary`, sincronização de `convIdRef` em `useChat`, debounce em `ArticleSuggestions` e `React.memo` em `MessageBubble`/`MarkdownRenderer`.

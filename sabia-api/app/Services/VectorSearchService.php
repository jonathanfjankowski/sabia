<?php

namespace App\Services;

use App\Models\AiSettings;
use App\Models\Article;
use Illuminate\Support\Facades\DB;

/**
 * Busca vetorial nativa via pgvector (cosine similarity).
 *
 * Substitui o loop PHP em ChatController/PublicWidgetController que
 * carregava 100 chunks e computava cosseno em memória — lento e não escala.
 *
 * Usa operador `<=>` do pgvector (cosine distance) + filtros RLS
 * via current_role (sabia_internal / sabia_widget / sabia_bypass).
 */
class VectorSearchService
{
    public function __construct(
        private ?AiSettings $settings = null,
    ) {
        $this->settings ??= AiSettings::current();
    }

    /**
     * Busca chunks relevantes para um embedding, com boost lexical opcional.
     *
     * @param  array<float>  $embedding  Vetor 1024 dims (BAAI/bge-m3)
     * @param  int|null  $topN  Quantidade (default: ai_settings.rag_top_n)
     * @param  string  $accessLevel  'internal' ou 'public' — filtra articles.access_level
     * @param  string|null  $queryText  Texto da pergunta para busca híbrida (vetorial + lexical)
     * @return array<int, array{id: int, content: string, article_id: int, title: string, similarity: float}>
     */
    public function search(array $embedding, ?int $topN = null, string $accessLevel = 'internal', ?string $queryText = null): array
    {
        $topN = $topN ?? (int) $this->settings->rag_top_n;

        // Guard: pgvector rejeita '[]::vector'. Se o embedding veio vazio
        // (provider fora, chave inválida, modelo não-suporta embeddings),
        // retornamos sem query — evita abortar a transação RLS do request.
        if (empty($embedding)) {
            return [];
        }

        $vector = '['.implode(',', $embedding).']';

        // RLS já garante isolamento (sabia_internal vê internal+public ativos; sabia_widget vê só public ativos)
        // accessLevel serve como filtro extra para clareza de intenção.
        $accessFilter = $accessLevel === 'public' ? "AND a.access_level = 'public'" : '';
        $cleanQuery = trim((string) $queryText);

        if ($cleanQuery !== '') {
            [$sql, $bindings] = $this->buildHybridQuery($vector, $accessFilter, $cleanQuery, $topN);
        } else {
            $sql = <<<SQL
                SELECT
                    ac.id,
                    ac.content,
                    ac.article_id,
                    a.title,
                    1 - (ac.embedding <=> ?::vector) AS similarity
                FROM article_chunks ac
                JOIN articles a ON a.id = ac.article_id
                WHERE a.status = 'active'
                  {$accessFilter}
                ORDER BY ac.embedding <=> ?::vector
                LIMIT ?
            SQL;
            $bindings = [$vector, $vector, $topN];
        }

        try {
            $rows = DB::select($sql, $bindings);

            return array_map(fn ($r) => [
                'id' => $r->id,
                'content' => $r->content,
                'article_id' => $r->article_id,
                'title' => (string) ($r->title ?? ''),
                'similarity' => (float) $r->similarity,
            ], $rows);
        } catch (\Throwable $e) {
            app(SystemLogService::class)->log(
                'error', 'vector_search', 'Falha na busca vetorial',
                ['error' => $e->getMessage(), 'topN' => $topN, 'accessLevel' => $accessLevel]
            );

            return [];
        }
    }

    /**
     * Extrai fontes únicas por artigo ordenadas por relevância.
     *
     * @return array<int, array{article_id: int, title: string, similarity: float}>
     */
    public function extractSources(array $results, int $limit = 5): array
    {
        $seen = [];
        $sources = [];

        foreach ($results as $r) {
            $articleId = (int) ($r['article_id'] ?? 0);
            if ($articleId <= 0 || isset($seen[$articleId])) {
                continue;
            }
            $seen[$articleId] = true;
            $sources[] = [
                'article_id' => $articleId,
                'title' => (string) ($r['title'] ?? ''),
                'similarity' => round((float) ($r['similarity'] ?? 0.0), 4),
            ];
            if (count($sources) >= $limit) {
                break;
            }
        }

        return $sources;
    }

    /**
     * Estima confiança baseada no top-N score.
     * Reutiliza os mesmos chunks da busca (evita query extra).
     */
    public function estimateConfidence(array $results, float $threshold): string
    {
        if (empty($results)) {
            return 'none';
        }

        $topScore = $results[0]['similarity'] ?? 0.0;

        if ($topScore >= $threshold) {
            return 'high';
        }
        if ($topScore >= $threshold * 0.6) {
            return 'low';
        }

        return 'none';
    }

    /**
     * Formata chunks para injeção no system prompt, incluindo imagens
     * presentes nos artigos referenciados e títulos de outros artigos
     * relacionados quando houver múltiplas variantes na base.
     *
     * @param  array<int, string>  $relatedTitles
     */
    public function formatContext(array $results, array $relatedTitles = []): string
    {
        if (empty($results)) {
            return '(Sem artigos relevantes na base de conhecimento.)';
        }

        $articleIds = collect($results)
            ->pluck('article_id')
            ->filter()
            ->unique()
            ->values()
            ->all();

        $articlesContent = empty($articleIds)
            ? collect()
            : Article::whereIn('id', $articleIds)->pluck('content', 'id');

        $seenImagesForArticle = [];

        $formatted = collect($results)
            ->map(function ($r) use ($articlesContent, &$seenImagesForArticle) {
                $block = '[relevância: '.round($r['similarity'], 3).($r['title'] ? ' | artigo: '.$r['title'] : '')."]\n".$r['content'];

                $articleId = $r['article_id'] ?? null;
                if ($articleId && ! isset($seenImagesForArticle[$articleId])) {
                    $seenImagesForArticle[$articleId] = true;
                    $images = $this->extractMarkdownImages((string) ($articlesContent[$articleId] ?? ''));
                    if ($images !== []) {
                        $block .= "\n\n[Imagens disponíveis neste artigo — pode exibir em Markdown na resposta:\n".implode("\n", $images).']';
                    }
                }

                return $block;
            })
            ->implode("\n\n---\n\n");

        if ($relatedTitles !== []) {
            $formatted .= "\n\n---\n\n[Outros artigos relacionados disponíveis na base de conhecimento (use estes títulos para listar opções quando a pergunta for ampla):\n- ".implode("\n- ", $relatedTitles).']';
        }

        return $formatted;
    }

    /**
     * Formata o contexto já buscando títulos de outros artigos relacionados
     * que não couberam no top-N de chunks, para ajudar na desambiguação.
     */
    public function formatContextWithRelated(array $results, array $embedding, string $accessLevel = 'internal', ?string $queryText = null): string
    {
        $topScore = (float) ($results[0]['similarity'] ?? 0.0);
        $excludeIds = array_values(array_unique(array_filter(array_column($results, 'article_id'))));

        $relatedTitles = $topScore > 0
            ? $this->searchRelatedTitles($embedding, $accessLevel, $queryText, $excludeIds, max(0.35, $topScore - 0.18), 12)
            : [];

        return $this->formatContext($results, $relatedTitles);
    }

    /**
     * Retorna títulos de artigos distintos relevantes além dos já incluídos no top-N.
     *
     * @param  array<float>  $embedding
     * @param  array<int>  $excludeArticleIds
     * @return array<int, string>
     */
    public function searchRelatedTitles(
        array $embedding,
        string $accessLevel = 'internal',
        ?string $queryText = null,
        array $excludeArticleIds = [],
        float $minSimilarity = 0.35,
        int $limit = 12,
    ): array {
        if (empty($embedding)) {
            return [];
        }

        $cleanQuery = trim((string) $queryText);
        if ($cleanQuery === '') {
            return [];
        }

        $vector = '['.implode(',', $embedding).']';
        $accessFilter = $accessLevel === 'public' ? "AND a.access_level = 'public'" : '';

        [$sql, $bindings] = $this->buildHybridQuery(
            $vector,
            $accessFilter,
            $cleanQuery,
            $limit,
            $excludeArticleIds,
            $minSimilarity,
            true,
        );

        try {
            $rows = DB::select($sql, $bindings);

            return array_values(array_filter(array_map(
                fn ($r) => trim((string) ($r->title ?? '')),
                $rows,
            )));
        } catch (\Throwable) {
            return [];
        }
    }

    /**
     * Monta a query híbrida (vetorial + lexical + ajuste de intenção).
     *
     * @param  array<int>  $excludeArticleIds
     * @return array{0: string, 1: array<int, mixed>}
     */
    private function buildHybridQuery(
        string $vector,
        string $accessFilter,
        string $cleanQuery,
        int $limit,
        array $excludeArticleIds = [],
        float $minSimilarity = 0.0,
        bool $groupByArticle = false,
    ): array {
        preg_match_all('/\b\d{2,6}\b/', $cleanQuery, $codeMatches);
        $codes = array_values(array_unique($codeMatches[0] ?? []));
        $codeBoostSql = '0';
        $codeBindings = [];
        $codeUnionSql = '';
        $codeUnionBindings = [];

        if ($codes !== []) {
            $codeRegex = '\m('.implode('|', $codes).')\M';
            $codeBoostSql = '(CASE WHEN c.title ~* ? THEN 0.35 ELSE 0 END + CASE WHEN c.content ~* ? THEN 0.15 ELSE 0 END)';
            $codeBindings = [$codeRegex, $codeRegex];
            $codeUnionSql = <<<SQL
                UNION
                (
                    SELECT
                        ac.id,
                        ac.content,
                        ac.article_id,
                        a.title,
                        (1 - (ac.embedding <=> ?::vector)) AS similarity
                    FROM article_chunks ac
                    JOIN articles a ON a.id = ac.article_id
                    WHERE a.status = 'active'
                      {$accessFilter}
                      AND a.title ~* ?
                    LIMIT 20
                )
            SQL;
            $codeUnionBindings = [$vector, $codeRegex];
        }

        $isErrorQuery = $codes !== [] || (bool) preg_match('/\b(rejei\w*|erro\w*|falha\w*|bloque\w*|inval\w*|invál\w*)\b/iu', $cleanQuery);
        $intentAdjustSql = $isErrorQuery
            ? '0'
            : "(CASE WHEN c.title ~* '^\\d+\\s*[-–]\\s*rejei' THEN -0.08 ELSE 0 END)";

        $expandedTerms = $this->expandQueryTerms($cleanQuery);

        $hybridExpr = <<<SQL
            (
                0.70 * c.similarity
                + 0.30 * COALESCE(ts_rank(
                    setweight(to_tsvector('portuguese', coalesce(c.title, '')), 'A')
                    || setweight(to_tsvector('portuguese', coalesce(c.content, '')), 'B'),
                    NULLIF(replace(plainto_tsquery('portuguese', ?)::text, ' & ', ' | '), '')::tsquery,
                    32
                ), 0)
                + {$codeBoostSql}
                + {$intentAdjustSql}
            )
        SQL;

        if (! $groupByArticle) {
            $sql = <<<SQL
                WITH candidates AS (
                    (
                        SELECT
                            ac.id,
                            ac.content,
                            ac.article_id,
                            a.title,
                            (1 - (ac.embedding <=> ?::vector)) AS similarity
                        FROM article_chunks ac
                        JOIN articles a ON a.id = ac.article_id
                        WHERE a.status = 'active'
                          {$accessFilter}
                        ORDER BY ac.embedding <=> ?::vector
                        LIMIT 60
                    )
                    {$codeUnionSql}
                )
                SELECT
                    c.id,
                    c.content,
                    c.article_id,
                    c.title,
                    c.similarity,
                    {$hybridExpr} AS hybrid_score
                FROM candidates c
                ORDER BY hybrid_score DESC
                LIMIT ?
            SQL;
            $bindings = array_merge([$vector, $vector], $codeUnionBindings, [$expandedTerms], $codeBindings, [$limit]);

            return [$sql, $bindings];
        }

        $excludeSql = '';
        $excludeBindings = [];
        if ($excludeArticleIds !== []) {
            $placeholders = implode(',', array_fill(0, count($excludeArticleIds), '?'));
            $excludeSql = "AND c.article_id NOT IN ({$placeholders})";
            $excludeBindings = array_map('intval', $excludeArticleIds);
        }

        $sql = <<<SQL
            WITH candidates AS (
                (
                    SELECT
                        ac.id,
                        ac.content,
                        ac.article_id,
                        a.title,
                        (1 - (ac.embedding <=> ?::vector)) AS similarity
                    FROM article_chunks ac
                    JOIN articles a ON a.id = ac.article_id
                    WHERE a.status = 'active'
                      {$accessFilter}
                    ORDER BY ac.embedding <=> ?::vector
                    LIMIT 60
                )
                {$codeUnionSql}
            )
            SELECT
                c.article_id,
                c.title,
                MAX(c.similarity) AS max_similarity,
                MAX({$hybridExpr}) AS max_score
            FROM candidates c
            WHERE c.title IS NOT NULL
              AND c.title <> ''
              {$excludeSql}
            GROUP BY c.article_id, c.title
            HAVING MAX(c.similarity) >= ?
            ORDER BY max_score DESC
            LIMIT ?
        SQL;
        $bindings = array_merge(
            [$vector, $vector],
            $codeUnionBindings,
            [$expandedTerms],
            $codeBindings,
            $excludeBindings,
            [$minSimilarity, $limit],
        );

        return [$sql, $bindings];
    }

    /**
     * Extrai imagens Markdown únicas de um artigo (e normaliza eventuais <img> HTML),
     * preservando um trecho do texto imediatamente anterior para que a IA associe
     * cada imagem ao passo correto.
     *
     * @return array<int, string>
     */
    private function extractMarkdownImages(string $content): array
    {
        if ($content === '') {
            return [];
        }

        $imagesByUrl = [];

        if (preg_match_all('/!\[[^\]]*\]\(([^)\s]+)\)/', $content, $mdMatches, PREG_OFFSET_CAPTURE)) {
            foreach ($mdMatches[0] as $i => [$fullTag, $offset]) {
                $url = $mdMatches[1][$i][0] ?? '';
                if ($url === '' || isset($imagesByUrl[$url])) {
                    continue;
                }
                $snippet = $this->extractImageContextSnippet($content, (int) $offset);
                $imagesByUrl[$url] = $snippet !== ''
                    ? $fullTag.' (referente a: "'.$snippet.'")'
                    : $fullTag;
            }
        }

        if (preg_match_all('/<img[^>]+src=["\']([^"\']+)["\'][^>]*>/i', $content, $htmlMatches, PREG_OFFSET_CAPTURE)) {
            foreach ($htmlMatches[1] as $i => [$src, $offset]) {
                if ($src === '' || isset($imagesByUrl[$src])) {
                    continue;
                }
                $snippet = $this->extractImageContextSnippet($content, (int) $offset);
                $tag = '![Imagem]('.$src.')';
                $imagesByUrl[$src] = $snippet !== ''
                    ? $tag.' (referente a: "'.$snippet.'")'
                    : $tag;
            }
        }

        return array_values($imagesByUrl);
    }

    /** Extrai ~110 caracteres de texto limpo imediatamente anteriores à imagem. */
    private function extractImageContextSnippet(string $content, int $offset): string
    {
        if ($offset <= 0) {
            return '';
        }

        $before = substr($content, max(0, $offset - 350), min($offset, 350));
        $before = (string) preg_replace('/!\[[^\]]*\]\([^)]*\)/', '', $before);
        $before = (string) preg_replace('/<[^>]+>/', '', $before);
        $before = trim((string) preg_replace('/\s+/', ' ', $before));

        if ($before === '') {
            return '';
        }

        if (mb_strlen($before) > 110) {
            $before = '...'.ltrim(mb_substr($before, -110));
        }

        return str_replace('"', "'", $before);
    }

    /**
     * Expande termos fiscais/verbos comuns (ex.: cte ↔ ct-e, emito ↔ emissão)
     * para melhorar o recall da busca lexical no PostgreSQL.
     */
    private function expandQueryTerms(string $query): string
    {
        $synonyms = [
            'cte' => ['cte', 'ct-e'],
            'ct-e' => ['ct-e', 'cte'],
            'nfe' => ['nfe', 'nf-e'],
            'nf-e' => ['nf-e', 'nfe'],
            'mdfe' => ['mdfe', 'mdf-e'],
            'mdf-e' => ['mdf-e', 'mdfe'],
            'nfce' => ['nfce', 'nfc-e'],
            'nfc-e' => ['nfc-e', 'nfce'],
            'nfse' => ['nfse', 'nfs-e'],
            'nfs-e' => ['nfs-e', 'nfse'],
            'emito' => ['emitir', 'emissão'],
            'emite' => ['emitir', 'emissão'],
            'emitir' => ['emitir', 'emissão'],
            'emissao' => ['emissão', 'emitir'],
            'emissão' => ['emissão', 'emitir'],
            'cancelo' => ['cancelar', 'cancelamento'],
            'cancelar' => ['cancelar', 'cancelamento'],
            'cancelamento' => ['cancelamento', 'cancelar'],
            'inutilizo' => ['inutilizar', 'inutilização'],
            'inutilizar' => ['inutilizar', 'inutilização'],
            'cadastro' => ['cadastro', 'cadastrar'],
            'cadastrar' => ['cadastrar', 'cadastro'],
        ];

        $tokens = preg_split('/\s+/u', mb_strtolower($query)) ?: [];
        $out = [];

        foreach ($tokens as $raw) {
            $clean = preg_replace('/[^\p{L}\p{N}-]/u', '', $raw) ?? '';
            if ($clean === '') {
                continue;
            }
            $out[] = $clean;
            if (isset($synonyms[$clean])) {
                foreach ($synonyms[$clean] as $syn) {
                    $out[] = $syn;
                }
            }
        }

        return implode(' ', array_values(array_unique($out))) ?: $query;
    }

    /**
     * Combina a pergunta atual com as últimas mensagens do usuário no histórico
     * quando não há um código numérico específico, permitindo busca contextual.
     *
     * @param  array<int, array{role: string, content: string}>  $history
     */
    public function buildContextualQuery(string $message, array $history): string
    {
        if (empty($history)) {
            return $message;
        }

        // Se a pergunta já cita um código numérico específico (ex.: "rejeição 698"),
        // evita poluir a busca com termos de turnos anteriores.
        if (preg_match('/\b\d{2,6}\b/', $message)) {
            return $message;
        }

        $prevUserMessages = collect($history)
            ->where('role', 'user')
            ->pluck('content')
            ->filter(fn ($c) => is_string($c) && trim($c) !== '')
            ->slice(-2)
            ->map(fn ($c) => mb_substr(trim($c), 0, 140))
            ->values()
            ->all();

        if (empty($prevUserMessages)) {
            return $message;
        }

        return trim(implode(' ', $prevUserMessages).' '.$message);
    }
}

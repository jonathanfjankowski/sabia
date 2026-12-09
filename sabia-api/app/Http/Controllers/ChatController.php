<?php

namespace App\Http\Controllers;

use App\Models\AiSettings;
use App\Models\Conversation;
use App\Models\KnowledgeGap;
use App\Models\Message;
use App\Services\AIProvider;
use App\Services\PromptInjectionDetector;
use App\Services\SystemLogService;
use App\Services\VectorSearchService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\StreamedResponse;

class ChatController extends Controller
{
    public function __construct(
        private PromptInjectionDetector $injectionDetector = new PromptInjectionDetector,
        private VectorSearchService $vectorSearch = new VectorSearchService,
    ) {}

    // Config de cliente para o chat: timeout de resposta configurado pelo
    // gestor (operador também usa o chat, por isso endpoint próprio em vez
    // de /admin/settings/ai).
    public function config(): JsonResponse
    {
        return response()->json([
            'stream_timeout_seconds' => AiSettings::current()->stream_timeout_seconds,
        ]);
    }

    public function send(Request $request): StreamedResponse|JsonResponse
    {
        $data = $request->validate([
            'message' => 'required|string|max:10000',
            'conversation_id' => 'nullable|uuid',
        ]);

        $message = trim($data['message']);

        // 1) Prompt injection check
        if ($this->injectionDetector->detect($message)) {
            app(SystemLogService::class)->log('warning', 'prompt_injection', 'Detectada tentativa de prompt injection', [
                'user_id' => $request->user()?->id,
                'input' => substr($message, 0, 500),
            ]);

            return response()->json(['message' => 'Mensagem bloqueada por segurança.'], 400);
        }

        // 2) Load existing conversation + history (para busca contextual)
        $conversation = null;
        $history = [];
        $convId = $data['conversation_id'] ?? null;
        if ($convId) {
            $conversation = Conversation::findOrFail($convId);

            // IDOR check — RLS é a segunda camada, não a única
            if (! $request->user()->profile?->isGestor()
                && $conversation->user_id !== $request->user()->profile?->id) {
                return response()->json(['message' => 'Não autorizado.'], 403);
            }

            $history = Message::where('conversation_id', $conversation->id)
                ->orderByDesc('created_at')
                ->limit(20)
                ->get()
                ->reverse()
                ->map(fn ($m) => ['role' => $m->role, 'content' => $m->content])
                ->values()
                ->toArray();
        }

        // 3) Load settings + generate contextual embedding before persisting rows
        $settings = AiSettings::current();
        $confidenceThreshold = (float) $settings->confidence_threshold;
        $ragTopN = (int) $settings->rag_top_n;

        $searchQuery = $this->vectorSearch->buildContextualQuery($message, $history);

        $provider = new AIProvider($settings);
        $embedding = $provider->embed($searchQuery);

        if (empty($embedding)) {
            app(SystemLogService::class)->log(
                'error', 'chat.embed', 'Embedding vazio do provedor de IA',
                ['user_id' => $request->user()?->id, 'conversation_id' => $data['conversation_id'] ?? null]
            );

            return response()->json([
                'message' => 'Serviço de IA temporariamente indisponível. Tente novamente em instantes.',
            ], 503);
        }

        if (! $conversation) {
            $conversation = Conversation::create([
                'user_id' => $request->user()?->profile?->id,
                'source' => 'direct',
                'access_level' => 'internal',
                'title' => mb_substr($message, 0, 60),
            ]);
        }

        // 4) Save user message
        Message::create([
            'conversation_id' => $conversation->id,
            'role' => 'user',
            'content' => $message,
            'has_images' => false,
        ]);

        // 5) RAG: vector search (pgvector nativo) com contexto da conversa
        $searchResults = $this->vectorSearch->search($embedding, $ragTopN, 'internal', $searchQuery);
        $context = $this->vectorSearch->formatContextWithRelated($searchResults, $embedding, 'internal', $searchQuery);
        $confidenceLevel = $this->vectorSearch->estimateConfidence($searchResults, $confidenceThreshold);
        $sources = $this->vectorSearch->extractSources($searchResults);

        $systemPrompt = $this->buildSystemPrompt($context, $settings->system_prompt, $settings->language);

        // 7) Stream SSE
        return response()->stream(function () use ($provider, $systemPrompt, $history, $conversation, $message, $confidenceLevel, $searchResults, $sources) {
            // 1º evento carrega o id da conversa para o frontend reutilizar
            // na próxima mensagem (sem isso cada mensagem criava conversa nova)
            echo 'data: '.json_encode(['conversation_id' => $conversation->id])."\n\n";
            if (ob_get_level() > 0) {
                @ob_flush();
            }
            flush();

            $fullText = '';

            foreach ($provider->chat($message, $systemPrompt, $history) as $chunk) {
                $fullText .= $chunk;
                echo 'data: '.json_encode(['text' => $chunk])."\n\n";
                if (ob_get_level() > 0) {
                    @ob_flush();
                }
                flush();
            }

            $topScore = $searchResults[0]['similarity'] ?? 0.0;
            echo 'data: '.json_encode([
                'sources' => $sources,
                'confidence' => $topScore,
                'confidence_level' => $confidenceLevel,
            ])."\n\n";
            if (ob_get_level() > 0) {
                @ob_flush();
            }
            flush();

            echo "data: [DONE]\n\n";
            if (ob_get_level() > 0) {
                @ob_flush();
            }
            flush();

            // 8) Save assistant message (best-effort, non-blocking)
            try {
                Message::create([
                    'conversation_id' => $conversation->id,
                    'role' => 'assistant',
                    'content' => $fullText,
                    'sources' => $sources,
                    'confidence' => $topScore,
                    'confidence_level' => $confidenceLevel,
                ]);

                if ($confidenceLevel === 'none') {
                    KnowledgeGap::create([
                        'question' => $message,
                        'conversation_id' => $conversation->id,
                        'source' => 'direct',
                        'session_id' => (string) $conversation->id,
                    ]);
                }

                // TODO: Teams notification on gap / transfer when SupportTransferService is added
            } catch (\Throwable $e) {
                // Non-blocking: stream already sent
            }
        }, 200, [
            'Content-Type' => 'text/event-stream',
            'Cache-Control' => 'no-cache',
            'X-Accel-Buffering' => 'no',
        ]);
    }

    private function buildSystemPrompt(string $context, ?string $customPrompt = null, ?string $language = 'pt-BR'): string
    {
        $base = $customPrompt ?: 'Você é um assistente de suporte. Responda APENAS perguntas baseadas na base de conhecimento fornecida. Responda sempre em markdown.';
        $langInstruction = match ($language) {
            'en-US' => "\n\nRespond in English (US).",
            'es' => "\n\nResponde en español.",
            default => "\n\nResponda em português brasileiro (pt-BR).",
        };

        $detailInstruction = "\nQuando a pergunta for ampla e o contexto trouxer múltiplos tipos, modalidades ou cenários distintos para o assunto, liste brevemente as opções disponíveis no contexto e pergunte qual delas o usuário deseja antes de detalhar o passo a passo. Quando o caso já estiver especificado (ou houver apenas um procedimento aplicável), forneça respostas completas e detalhadas, explicando todos os passos, caminhos de menu, campos, pré-requisitos e observações relevantes presentes no contexto (sem omitir etapas importantes).";
        $imageInstruction = "\nIMPORTANTE: Quando o contexto contiver imagens em Markdown (![descrição](url)), inclua-as na sua resposta usando exatamente a mesma URL para ilustrar os passos ou telas. Nunca invente URLs de imagens que não estejam no contexto.";

        return $base.$langInstruction.$detailInstruction.$imageInstruction."\n\n=== CONTEXTO DA BASE DE CONHECIMENTO ===\n".$context."\n=== FIM DO CONTEXTO ===";
    }
}

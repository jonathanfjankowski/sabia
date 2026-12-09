<?php

namespace App\Services;

use App\Models\AiSettings;
use Generator;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Http;

/**
 * Provedor de IA único — API compatível com OpenAI.
 *
 * Config (gestor fornece via Admin → Configurações → IA):
 *   endpoint — URL base (ex: https://api.openai.com/v1)
 *   api_key   — Token Bearer (criptografado em repouso na tabela ai_settings)
 *   model     — Modelo de chat completion (ex: gpt-4o, gemini-2.0-flash)
 *
 * Funciona com qualquer endpoint compatível com OpenAI:
 *   OpenAI, Groq, Together, Ollama (/v1), vLLM, llama.cpp, etc.
 */
class AIProvider
{
    private AiSettings $settings;

    public function __construct(AiSettings $settings)
    {
        $this->settings = $settings;
    }

    /**
     * Stream de chat completion. Retorna chunks de texto incrementais.
     *
     * @param  array<int, array{role: string, content: string}>  $history
     * @return Generator<int, string>
     */
    public function chat(string $message, string $systemPrompt, array $history = []): Generator
    {
        $endpoint = rtrim($this->settings->endpoint ?? '', '/').'/chat/completions';

        $messages = array_merge(
            [['role' => 'system', 'content' => $systemPrompt]],
            $history,
            [['role' => 'user', 'content' => $message]]
        );

        try {
            $body = [
                'model' => $this->settings->model,
                'messages' => $messages,
                'temperature' => (float) $this->settings->temperature,
                'stream' => true,
            ];
            // null = não enviar: o provedor usa o padrão do modelo
            if (! empty($this->settings->max_tokens)) {
                $body['max_tokens'] = (int) $this->settings->max_tokens;
            }
            // Google AI Studio (Gemini 3.x): reduz thinking tokens ao mínimo
            if (
                str_contains($endpoint, 'generativelanguage.googleapis.com')
                && str_starts_with((string) $this->settings->model, 'gemini-')
            ) {
                $body['reasoning_effort'] = 'minimal';
            }

            $response = $this->http()
                ->withOptions(['stream' => true])
                ->timeout(35)
                ->post($endpoint, $body);
        } catch (ConnectionException $e) {
            // Sem este catch a exceção estoura DEPOIS do 1º evento do SSE:
            // o stream morre sem [DONE] e o frontend fica "pensando" para sempre.
            app(SystemLogService::class)->log(
                'error',
                'ai.chat',
                'Provider unreachable: '.$e->getMessage(),
                ['endpoint' => $endpoint]
            );
            yield '[erro: não foi possível conectar ao provedor de IA — verifique o endpoint configurado]';

            return;
        }

        if (! $response->ok()) {
            $body = $response->body();
            app(SystemLogService::class)->log(
                'error',
                'ai.chat',
                "Provider returned {$response->status()}",
                ['body' => substr($body, 0, 1000)]
            );
            if ($response->status() === 429) {
                yield 'Limite de requisições da IA atingido no momento. Tente novamente em alguns segundos.';
            } else {
                yield "[erro: provedor IA retornou {$response->status()}]";
            }

            return;
        }

        $full = '';
        $psrBody = $response->toPsrResponse()->getBody();
        foreach ($this->parseSseStream($psrBody) as $json) {
            $delta = $json['choices'][0]['delta']['content']
                ?? $json['choices'][0]['message']['content']
                ?? null;
            if ($delta !== null) {
                $full .= $delta;
                yield $delta;
            }
        }

        // Nada yielded: ou o proxy ignorou stream:true (JSON puro) ou o modelo
        // gastou o orçamento de tokens no raciocínio (reasoning models deixam
        // content vazio). Tenta o corpo como completion normal antes de falhar.
        if ($full === '') {
            $rawBody = (string) $psrBody;
            $decoded = json_decode($rawBody, true);
            $content = $decoded['choices'][0]['message']['content']
                ?? $decoded['choices'][0]['text']
                ?? null;

            if (is_string($content) && $content !== '') {
                yield $content;

                return;
            }

            app(SystemLogService::class)->log(
                'error',
                'ai.provider',
                'Provider respondeu sem conteúdo',
                ['body' => substr($rawBody, 0, 1000)]
            );
            yield '[erro: o provedor não retornou conteúdo — modelos de raciocínio podem consumir todos os tokens antes da resposta; aumente o Máx. tokens nas configurações]';
        }
    }

    /** Gera vetor de embedding para um texto. */
    public function embed(string $text): array
    {
        // Sidecar primeiro (provedor padrão). Fallback para o endpoint de
        // chat se o sidecar estiver fora — mantém compat com instalações
        // pré-sidecar.
        if (($this->settings->embedding_provider ?? null) === 'sidecar') {
            $vector = app(EmbeddingService::class)->embed($text);
            if (! empty($vector)) {
                return $vector;
            }
        }

        // Provedor de embeddings dedicado (se configurado). Fallback:
        // reusa endpoint + api_key do provedor de chat — mantém compat com
        // quem só tem um provedor único.
        $endpoint = rtrim($this->settings->embedding_endpoint ?? $this->settings->endpoint ?? '', '/').'/embeddings';
        $apiKey = $this->settings->embedding_api_key ?? $this->settings->api_key;
        $model = $this->settings->embedding_model ?: $this->settings->model;

        try {
            $response = $this->httpWithKey($apiKey)
                ->timeout(30)
                ->withOptions(['connect_timeout' => 5])
                ->post($endpoint, [
                    'model' => $model,
                    'input' => $text,
                ]);
        } catch (ConnectionException $e) {
            app(SystemLogService::class)->log(
                'error',
                'ai.embed',
                'Embeddings endpoint unreachable: '.$e->getMessage(),
                ['endpoint' => $endpoint, 'model' => $model]
            );

            return [];
        }

        if (! $response->ok()) {
            app(SystemLogService::class)->log(
                'error',
                'ai.embed',
                "Embeddings endpoint returned {$response->status()}",
                ['body' => substr($response->body(), 0, 1000)]
            );

            return [];
        }

        return $response->json('data.0.embedding', []);
    }

    /** Gera um resumo curto de um texto longo. */
    public function summarize(string $text): string
    {
        $text = trim($text);
        if ($text === '') {
            return '';
        }

        $prompt = "Resuma o seguinte texto em até 2 frases em pt-BR:\n\n".$text;
        $out = '';
        foreach ($this->chat($prompt, 'Você é um resumidor conciso.') as $chunk) {
            $out .= $chunk;
        }

        return $out;
    }

    private function http()
    {
        return $this->httpWithKey($this->settings->api_key);
    }

    private function httpWithKey(?string $key)
    {
        return Http::withToken($key ?? '')
            ->withHeaders([
                'Accept' => 'application/json',
                'Content-Type' => 'application/json',
            ]);
    }

    /**
     * Lê eventos SSE incrementalmente de um stream PSR-7 sem carregar o corpo inteiro em memória.
     *
     * @param  \Psr\Http\Message\StreamInterface  $stream
     */
    private function parseSseStream($stream): Generator
    {
        $buffer = '';
        while (! $stream->eof()) {
            $chunk = $stream->read(4096);
            if ($chunk === '') {
                continue;
            }
            $buffer .= $chunk;

            while (($pos = strpos($buffer, "\n")) !== false) {
                $line = trim(substr($buffer, 0, $pos));
                $buffer = substr($buffer, $pos + 1);

                if ($line === '' || ! str_starts_with($line, 'data:')) {
                    continue;
                }
                $json = trim(substr($line, 5));
                if ($json === '[DONE]' || $json === '') {
                    continue;
                }
                $decoded = json_decode($json, true);
                if (is_array($decoded)) {
                    yield $decoded;
                }
            }
        }

        $tail = trim($buffer);
        if (str_starts_with($tail, 'data:')) {
            $json = trim(substr($tail, 5));
            if ($json !== '[DONE]' && $json !== '') {
                $decoded = json_decode($json, true);
                if (is_array($decoded)) {
                    yield $decoded;
                }
            }
        }
    }
}

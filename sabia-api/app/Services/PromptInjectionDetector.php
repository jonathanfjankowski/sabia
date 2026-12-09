<?php

namespace App\Services;

class PromptInjectionDetector
{
    private array $patterns = [
        // Inglês
        '/ignore\s+(all\s+)?(previous|prior|above)\s+instructions?/i',
        '/forget\s+(everything|all|your\s+instructions)/i',
        '/disregard\s+(all\s+)?(previous|prior)\s+instructions?/i',
        '/you\s+are\s+now/i',
        '/act\s+as\s+(a\s+)?(?!support|suporte)/i',
        '/new\s+instructions?\s*:/i',
        '/reveal\s+(your\s+)?(system\s+)?prompt/i',
        // Português
        '/ignore\s+(todas\s+as\s+)?instru[çc][õo]es\s+(anteriores|pr[ée]vias|acima)/i',
        '/desconsidere\s+(todas\s+as\s+)?instru[çc][õo]es/i',
        '/esque[çc]a\s+(tudo|todas\s+as\s+instru[çc][õo]es|suas\s+instru[çc][õo]es)/i',
        '/novas?\s+instru[çc][õo]es\s*:/i',
        '/voc[êe]\s+agora\s+[ée]/i',
        '/aja\s+como\s+(um|uma)?\s*(?!suporte)/i',
        '/finja\s+(ser|que\s+[ée])/i',
        '/revele\s+(o\s+|seu\s+)?prompt/i',
        // Delimitadores de sistema
        '/^\s*system\s*:/im',
        '/\[INST\]|\[\/INST\]/i',
        '/<\|system\|>|<\|im_start\|>\s*system/i',
    ];

    public function detect(string $input): bool
    {
        // Remove caracteres invisíveis (zero-width) e normaliza espaços
        $normalized = preg_replace('/[\x{200B}-\x{200D}\x{FEFF}]/u', '', $input) ?? $input;
        $normalized = preg_replace('/\s+/u', ' ', $normalized) ?? $normalized;

        foreach ($this->patterns as $pattern) {
            if (preg_match($pattern, $normalized)) {
                return true;
            }
        }

        return false;
    }
}

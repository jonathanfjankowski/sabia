<?php

namespace App\Rules;

use Closure;
use Illuminate\Contracts\Validation\ValidationRule;

class SafeExternalUrl implements ValidationRule
{
    /**
     * @param  array<int, string>  $allowedHostSuffixes
     */
    public function __construct(
        private bool $allowHttp = false,
        private array $allowedHostSuffixes = [],
    ) {}

    public function validate(string $attribute, mixed $value, Closure $fail): void
    {
        if (! is_string($value) || $value === '') {
            return;
        }

        $parts = parse_url($value);
        if (! is_array($parts) || empty($parts['scheme']) || empty($parts['host'])) {
            $fail('A URL informada é inválida.');

            return;
        }

        $scheme = strtolower($parts['scheme']);
        $allowedSchemes = $this->allowHttp ? ['https', 'http'] : ['https'];
        if (! in_array($scheme, $allowedSchemes, true)) {
            $fail('A URL deve usar HTTPS.');

            return;
        }

        $host = strtolower($parts['host']);
        if ($host === 'localhost' || str_ends_with($host, '.local') || str_ends_with($host, '.internal')) {
            $fail('Endereços locais ou internos não são permitidos.');

            return;
        }

        if (! empty($this->allowedHostSuffixes)) {
            $matched = false;
            foreach ($this->allowedHostSuffixes as $suffix) {
                $cleanSuffix = strtolower($suffix);
                if ($host === ltrim($cleanSuffix, '.') || str_ends_with($host, $cleanSuffix)) {
                    $matched = true;
                    break;
                }
            }
            if (! $matched) {
                $fail('O domínio da URL não é permitido.');

                return;
            }
        }

        // Se for IP literal, valida diretamente; se for hostname, resolve para checar IPs privados/reservados
        if (filter_var($host, FILTER_VALIDATE_IP)) {
            if (! filter_var($host, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) {
                $fail('Endereços IP privados ou reservados não são permitidos.');
            }

            return;
        }

        $ips = @gethostbynamel($host);
        if (is_array($ips)) {
            foreach ($ips as $ip) {
                if (! filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) {
                    $fail('O domínio resolve para um endereço IP privado ou reservado.');

                    return;
                }
            }
        }
    }
}

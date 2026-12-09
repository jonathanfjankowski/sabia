#!/bin/sh
# Entry point do container api em produção.
# Re-cacheia config com as envs de runtime (EMBEDDING_URL, DB_*, etc.)
# que chegam via docker-compose — o `config:cache` do build não as vê.
set -e

# Garante que o .env existe (caso o build não tenha gerado)
if [ ! -f .env ]; then
    cp .env.example .env 2>/dev/null || true
    php artisan key:generate --force
fi

# Aplica migrations em produção
php artisan migrate --force --no-interaction

# Cacheia config com envs de runtime corretas
php artisan config:cache
php artisan route:cache
php artisan view:cache

# Inicia worker de fila em background quando QUEUE_CONNECTION != sync
if [ "${QUEUE_CONNECTION:-sync}" != "sync" ]; then
    php artisan queue:work --sleep=3 --tries=3 --timeout=180 >/dev/null 2>&1 &
fi

# Habilita múltiplos workers no servidor embutido (php artisan serve)
# para evitar fila única (1 req por vez) bloqueando /kb, /articles e SSE.
export PHP_CLI_SERVER_WORKERS="${PHP_CLI_SERVER_WORKERS:-8}"

exec "$@"

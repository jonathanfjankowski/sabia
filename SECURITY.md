# Política de Segurança

## Versões suportadas

| Versão | Suportada |
|---|---|
| `main` (desenvolvimento) | ✅ |
| Releases antigas (quando existirem) | ❌ (atualize para a mais recente) |

## Reportando uma vulnerabilidade

**Não abra uma issue pública** para vulnerabilidades de segurança.

Use o canal privado do GitHub: acesse a aba **Security** do repositório
e clique em **Report a vulnerability** (Private Vulnerability Reporting):

<https://github.com/jonathanfjankowski/sabia/security/advisories/new>

Inclua, se possível:

- descrição do problema e do impacto;
- passos para reproduzir (e, se houver, um proof-of-concept);
- versão/commit afetado e ambiente (PHP, Node, banco);
- sugestão de correção, se tiver uma.

Faremos a divulgação de forma coordenada: a correção é publicada e,
em seguida, o advisory é aberto com os créditos a quem reportou
(salvo pedido contrário).

## Notas para quem implanta (self-host)

- **Nunca use as credenciais do seed em produção** (`gestor@sabia.com` /
  `password123` são apenas para desenvolvimento local). Troque a senha
  imediatamente após o primeiro acesso.
- Defina `APP_KEY`, `DB_PASSWORD` e (se aplicável) `EMBEDDING_SIDECAR_TOKEN`
  apenas por variáveis de ambiente — nunca versionadas no Git.
- Em produção: `APP_ENV=production`, `APP_DEBUG=false`, domínios reais em
  `SANCTUM_STATEFUL_DOMAINS`/`ALLOWED_ORIGINS` e HTTPS na frente da API.
- Mantenha as dependências atualizadas (o repositório tem Dependabot
  configurado) e ative **secret scanning** e **Dependabot alerts** nas
  configurações do fork.

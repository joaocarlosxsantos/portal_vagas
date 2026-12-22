# RadarDev

Portal de busca e acompanhamento de vagas para desenvolvedores em modo **só links** — a candidatura continua no site de origem.

## Funcionalidades atuais

- **Interface:** shell **RadarDev** com alternância de tema claro/escuro e idioma (`src/components/theme-toggle.tsx`, `src/components/language-toggle.tsx`).
- **Catálogo e busca:** busca de demonstração na landing page (`/api/v1/demo/jobs`) e catálogo autenticado (`/vagas`, `/api/v1/jobs`, `/api/v1/jobs/[id]`).
- **Autenticação:** sessão, CSRF e validação de `Origin` em `/entrar`, `/cadastro` e `/api/v1/auth/*` (`register`, `login`, `logout`, `session`, `csrf`). Cadastro controlado por `SIGNUP_MODE`.
- **Candidaturas:** vagas salvas, atualização de status e registro de clique para o link externo (`/candidaturas`, `/api/v1/me/job-actions`, `/api/v1/me/jobs/[id]/{saved,status,apply-click}`).
- **Perfil, match e documentos:** perfil profissional (`/perfil`, `/api/v1/me/profile`), compatibilidade determinística vaga-perfil (`/api/v1/me/jobs/[id]/match`) e gerador/editor de currículos e cartas (`/documentos`, `/documentos/[id]`, `/api/v1/me/documents/*`).
- **Privacidade e dados:** exportação JSON (`/api/v1/me/data/export`) e exclusão de perfil e documentos (`/api/v1/me/data`). Veja [docs/privacidade.md](docs/privacidade.md).
- **IA opcional (BYOK):** reescrita assistida de documentos com chave do próprio usuário, desligada por padrão (`AI_FEATURES_ENABLED`). Veja [docs/ia-opcional.md](docs/ia-opcional.md).
- **MCP externo e API para bot:** servidor Streamable HTTP em `/api/mcp`, endpoints REST em `/api/v1/external/jobs/*` e gestão/revogação de tokens em `/integracao` (`/api/v1/me/api-token`). Veja [docs/mcp-externo-bot.md](docs/mcp-externo-bot.md).
- **Sincronização de fontes:** cron diário em `vercel.json` (`0 8 * * *` -> `/api/internal/cron/sync`) e refresh manual (`/api/v1/sources/[id]/refresh`). Adaptadores registrados em `src/adapters/registry.ts`: `gupy`, `jobgether`, `freehire`, `github-issues-br`, `remoteok`, `himalayas`, `jobicy` e `programathor`.
- **Saúde e telemetria opcional:** `GET /api/v1/health` e integração opcional com Mutano Pulse (`/api/pulse/hit`, `/api/pulse/snapshot`).

## Banco de dados e segurança

- Schema PostgreSQL `app` com **12 tabelas** via Drizzle ORM (`src/db/schema.ts`) e migrações SQL versionadas em `drizzle/` (`0000_schema.sql` a `0007_ai_credentials.sql`).
- Papéis restritos (`radardev_owner`, `radardev_app`, `radardev_sync` sem `SUPERUSER`/`BYPASSRLS`) e `FORCE ROW LEVEL SECURITY` em `app.user_job_actions`, `app.profiles`, `app.documents` e `app.user_ai_credentials`.
- Guardas estritas de destino (`src/db/guard.ts`) por allowlists (`DB_ALLOWED_DEV_TARGETS`, `DB_ALLOWED_TEST_TARGETS`, `DB_PRODUCTION_TARGETS`) sem fallback para `DATABASE_URL`.

## Requisitos

- **Node.js `24.x`** (definido em `engines.node` no `package.json`)
- **PostgreSQL 18** em CI/Neon (compatível com PostgreSQL 17+)
- **npm** compatível

## Como executar localmente

```bash
npm ci
cp .env.example .env.local
npm run dev
```

Aplicação disponível em `http://localhost:3000` e healthcheck em `http://localhost:3000/api/v1/health`.

## Variáveis de ambiente

Consulte `.env.example` para os nomes e formatos completos (não versione segredos):

- **Aplicação e banco:** `APP_ENV`, `APP_ORIGIN`, `SIGNUP_MODE`, `SYNC_ENABLED`, `DB_DRIVER`, `DB_MIGRATION_TARGET`, `DATABASE_URL`, `DATABASE_MIGRATION_URL`, `SYNC_DATABASE_URL`, `TEST_DATABASE_URL`, `TEST_SYNC_DATABASE_URL`, `TEST_DATABASE_MIGRATION_URL`, `DB_ALLOWED_DEV_TARGETS`, `DB_ALLOWED_TEST_TARGETS`, `DB_PRODUCTION_TARGETS`.
- **Segredos:** `CRON_SECRET`, `CSRF_SECRET`, `RATE_LIMIT_HMAC_SECRET`, `INGEST_HMAC_SECRET`, `EXTERNAL_API_SECRET`.
- **Opcionais:** `AI_FEATURES_ENABLED` e `AI_KEY_ENCRYPTION_SECRET` (veja [docs/ia-opcional.md](docs/ia-opcional.md)); `PULSE_REPORT_SECRET`, `PULSE_INGEST_URL` e `PULSE_SITE_KEY`.

## Scripts disponíveis

| Script | Descrição |
|---|---|
| `npm run dev` | Inicia servidor de desenvolvimento Next.js |
| `npm run build` | Gera build de produção |
| `npm run start` | Sobe build de produção localmente |
| `npm run lint` | Executa ESLint (`--max-warnings=0`) |
| `npm run typecheck` | Valida tipos com `tsc --noEmit` |
| `npm test` | Executa todos os projetos Vitest (`vitest run`) |
| `npm run test:unit` | Executa testes unitários (`vitest run --project unit`) |
| `npm run test:integration` | Executa testes de integração contra `TEST_DATABASE_URL` |
| `npm run test:e2e` | Executa testes E2E (`playwright test`) |
| `npm run test:e2e:auth` | Executa testes E2E autenticados (`playwright.auth.config.ts`) |
| `npm run db:generate` | Gera migrações SQL a partir de `src/db/schema.ts` |
| `npm run db:migrate` | Aplica migrações pendentes após validar `DB_MIGRATION_TARGET` e allowlists |
| `npm run db:seed` | Popula fixtures sintéticas em `dev` ou `test` |
| `npm run db:check` | Valida versão do Postgres, roles, tabelas, índices e `FORCE RLS` |

Scripts utilitários em `scripts/`:

- `scripts/generate-bot-token.ts` — gera token Bearer para o servidor MCP e API externa.
- `scripts/db/backfill-stack-tags.ts` — backfill de tags de stack.

## Estrutura do repositório

- `app/` — rotas Next.js (App Router), páginas públicas, área autenticada (`(private)/`) e API routes (`api/`).
- `src/` — adaptadores de fontes (`adapters/`), componentes UI (`components/`), banco/RLS (`db/`), serviços de domínio (`services/`), fixtures e i18n.
- `drizzle/` — migrações SQL versionadas.
- `scripts/` — utilitários de banco e geração de token de bot.
- `docs/` — documentação de funcionalidades e privacidade.
- `tests/` — suítes `unit`, `integration`, `e2e` e `e2e-auth`.

## Documentação adicional

- [docs/privacidade.md](docs/privacidade.md) — dados armazenados, RLS, exportação e exclusão.
- [docs/ia-opcional.md](docs/ia-opcional.md) — camada opcional de IA (BYOK) e modelo de ameaça.
- [docs/mcp-externo-bot.md](docs/mcp-externo-bot.md) — servidor MCP, tokens e API REST para bots.

# RadarDev

Portal de busca e acompanhamento de vagas para desenvolvedores em modo **só links**.

## Estado atual (PR-02 — Schema PostgreSQL, Roles e FORCE RLS)

Esta etapa inclui toda a fundação do PR-01 mais a camada de dados e segurança de banco:

- Shell **RadarDev** com alternância de tema **Claro / Escuro** (preferência do sistema + cookie não sensível limitado ao host, sem fontes externas).
- Endpoint público de saúde `GET /api/v1/health` retornando `200 OK` com `{"status":"ok","service":"radardev"}` e `Cache-Control: no-store` (`405` para métodos não suportados).
- Schema PostgreSQL `app` (9 tabelas via Drizzle ORM + migrações SQL versionadas em `drizzle/`), índice GIN `tsvector` (`portuguese` + `simple`), `stack_tags` GIN, B-tree parciais e triggers de `updated_at`.
- Papéis restritos (`radardev_owner`, `radardev_app`, `radardev_sync` sem `SUPERUSER`/`BYPASSRLS`), função `app.current_user_id()`, `FORCE ROW LEVEL SECURITY` em `app.user_job_actions` e helper transacional `withUserTransaction`.
- Guardas estritas de destino (`src/db/guard.ts`) por allowlists (`DB_ALLOWED_DEV_TARGETS`, `DB_ALLOWED_TEST_TARGETS`, `DB_PRODUCTION_TARGETS`) sem fallback para `DATABASE_URL`.
- Seeds sintéticos idempotentes (`@example.invalid`, 12 vagas variadas e 13 fontes Tier 1 com `permission_status=owner_approved` e `enabled=false`).

> **Nota:** Cadastro é aberto no MVP (`SIGNUP_MODE=open`), sem envio de e-mail transacional ou recuperação de senha nesta fase. Rotas de autenticação, catálogo público e adaptadores HTTP serão implementados nos próximos PRs.

## Requisitos

- **Node.js `24.x`** (definido em `engines.node` e usado no CI e na Vercel)
- **PostgreSQL 18** em CI/Neon (compatível com PostgreSQL 17+)
- **npm** compatível

## Como executar localmente

```bash
npm ci
cp .env.example .env.local
npm run dev
```

Aplicação disponível em `http://localhost:3000` e healthcheck em `http://localhost:3000/api/v1/health`.

## Scripts disponíveis

| Script | Descrição |
|---|---|
| `npm run dev` | Inicia servidor de desenvolvimento Next.js |
| `npm run build` | Gera build de produção (sem exigir banco ou segredos) |
| `npm run start` | Sobe build de produção localmente |
| `npm run lint` | Executa ESLint (`--max-warnings=0`) |
| `npm run typecheck` | Valida tipos com `tsc --noEmit` |
| `npm run test:unit` | Executa testes unitários (`vitest run --project unit`) |
| `npm run test:integration` | Executa testes de integração SQL/RLS contra `TEST_DATABASE_URL` |
| `npm run test:e2e` | Executa testes E2E (`playwright test`) contra build de produção |
| `npm run db:generate` | Gera migrações SQL a partir de `src/db/schema.ts` |
| `npm run db:migrate` | Aplica migrações pendentes após validar `DB_MIGRATION_TARGET` e allowlists |
| `npm run db:seed` | Popula fixtures sintéticas em `dev` ou `test` (recusa `production`) |
| `npm run db:check` | Valida versão do Postgres, roles, tabelas, índices e `FORCE RLS` |

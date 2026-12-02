# RadarDev

Portal de busca e acompanhamento de vagas para desenvolvedores em modo **só links**.

## Estado atual (PR-01 — Setup Base)

Esta entrega inicial estabelece a fundação executável da aplicação:

- Shell inicial **RadarDev** com alternância de tema **Claro / Escuro** (preferência do sistema + cookie não sensível limitado ao host, sem fontes externas).
- Endpoint público de saúde `GET /api/v1/health` retornando `200 OK` com `{"status":"ok","service":"radardev"}` e `Cache-Control: no-store` (`405` para métodos não suportados).
- Contratos tipados de ambiente (`src/lib/env.ts`), erros (`src/lib/errors.ts`), banco (`src/db/contracts.ts`) e adaptadores (`src/adapters/contracts.ts`).
- Suíte inicial de testes unitários (Vitest), E2E (Playwright) e workflow de CI no GitHub Actions em **Node 24.x**.

> **Nota:** Autenticação, conexão/migrações com PostgreSQL e adaptadores de fontes de vagas ainda **não** estão conectados nesta etapa.

## Requisitos

- **Node.js `24.x`** (definido em `engines.node` e usado no CI e na Vercel)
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
| `npm run test:e2e` | Executa testes E2E (`playwright test`) contra build de produção |

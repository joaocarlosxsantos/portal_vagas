# Dev — Jobgether, Freehire e Gupy

Data: 2026-12-04
Branch: `feat/tier1-adapters-b`

## Alterações

- Jobgether: atingir a página 10 encerra a rodada como válida (`hasMore=false`, cursor nulo), sempre com `scopeAuthoritative=false`. Uma página vazia que ainda declare `hasMore=true` continua sendo rejeitada como `pagination_stalled`. As rodadas repetidas recomeçam na página 1, sem declarar snapshot completo nem tombstone.
- Freehire: a listagem ao vivo confirmou `apply_url` como campo separado e `url` vazio em amostras. O adapter agora lê `apply_url` antes de `url`; a fixture foi sanitizada para reproduzir esse contrato. Links de candidatura externos continuam em quarentena (`applicationUrl=null`). A listagem ao vivo não reproduziu a rejeição do smoke: o resumo coletado não permite atribuir a rejeição a um campo específico, e não foi feita uma segunda chamada.
- Gupy: uma listagem ao vivo trouxe 66 registros. Nenhum falhou no esquema local, nos campos de texto NUL inspecionados ou na checagem de host da URL. Os 2 rejeitados observados na coleta de produção não foram reproduzidos; as validações de URL, NUL e quarentena não foram relaxadas.

## Verificação

- `npm run lint` — passou.
- `npm run typecheck` — passou.
- `npm run test:unit` — 131/131.
- `npm run test:integration -- --pool=forks` com `APP_ENV=test`, `DB_CHECK_TARGET=test` — 54/54 em `radardev_test`.
- Regressão focada de integração do Jobgether — passou: duas rodadas, dez páginas por rodada, sucesso e zero desativações.
- `npm run build` — passou.
- `npm run test:e2e` — 56/56.
- `git diff --check` — passou.

Nenhuma dependência, migração, configuração de produção ou Vercel foi alterada. `.env.local` não foi aberto nem impresso.
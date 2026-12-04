# Dev — Freehire rejeições e listings desativadas

Data: 2026-12-04
Branch: `fix/freehire-rejeicoes` (base `origin/main`, `95d2b96`)

## Rejeições Freehire

- O relatório de produção registra 1.389 rejeições em 1.500 recebidos (92,6%), 111 inseridos. O pipeline incrementa esse contador apenas quando o registro não passa o schema, quando normalização o classifica como `malformed`/`oversize`, ou quando o texto contém NUL. Isso significa que as linhas foram corretamente recusadas pelo contrato de ingestão; não há contagem histórica por submotivo nos dados fornecidos.
- As duas listagens ao vivo autorizadas usaram o mesmo contrato de busca, em `offset=0` e `offset=1400`. A primeira teve 100/100 registros válidos. A segunda teve 98/100 válidos: 1 registro com `countries` fora do formato de códigos de país de duas letras e 1 com `skills` fora do schema (lista/tamanho/itens). Nos 200 registros amostrados, não foram encontrados slug/título/id/data/descrição inválidos nem NUL.
- Conclusão: o pico histórico foi rejeição correta sob as regras atuais, mas a causa específica de 1.389 linhas não pode ser reconstruída: produção persistiu apenas o total agregado, sem motivo por registro, e as duas amostras atuais não reproduziram a taxa. Não relaxei schema, SSRF, quarentena de link ou rejeição de NUL. O ajuste `apply_url` já está em `origin/main`; não explica a taxa de rejeição porque o campo é opcional e a URL de origem usa o `public_slug`.
- Filtro de busca recomendado para investigar relevância: substituir a palavra ampla `developer` por termos de cargo/stack específicos (por exemplo, `backend`, `software engineer`, `.NET`, `TypeScript`) em buscas distintas e comparar totais e amostras antes de alterar o catálogo de ingestão. As respostas atuais anunciam cerca de 806 mil resultados para `developer`, portanto essa consulta é ampla demais para diagnosticar sozinha a qualidade dos itens.

## Listings de fonte desativada

- Sim, listings de uma fonte desativada devem sumir dos resultados da busca normal. O código calculava `state=disabled`, mas a busca ainda considerava seu listing ativo se `last_success_at` estivesse dentro de sete dias. Isso explica por que os 6 listings Freehire persistidos ainda apareciam depois que a fonte foi desligada; não explica as 1.389 rejeições.
- Corrigido localmente: busca só considera fontes habilitadas e passa lista vazia como zero fontes elegíveis, sem cair no caminho de compatibilidade que inclui listings antigos. Teste de integração cobre listing ativo de fonte desabilitada.
- Nenhuma escrita ou alteração foi feita em produção.

## Verificação

- `npm run lint` — passou.
- `npm run typecheck` — passou.
- `npm run test:unit` — 131/131.
- `APP_ENV=test`, `DB_CHECK_TARGET=test`, `npm run test:integration -- --pool=forks --reporter=verbose` — 54/54 em `radardev_test`.
- `npm run build` — passou.
- `npm run test:e2e` — 56/56.
- `.env.local` não foi aberto nem impresso; `db:seed` não foi executado.

## Adendo — correção da reprovação QA (2026-12-04)

- A busca agora projeta a fonte, atribuição e URLs a partir de listing ativo cuja fonte está elegível para a consulta. Detalhe e apply-click também escolhem listing ativo de fonte habilitada e dentro da janela de atualização; quando há listing secundário elegível, rótulo, link e candidatura apontam para ele.
- Regressão de integração cobre fonte primária desativada com fonte secundária ativa nos fluxos de busca, detalhe e apply-click; valida `source.id`, `source.key` e URL externa.
- O adapter agrega uma razão segura por registro (por exemplo, `schema_countries_invalid` ou `schema_skills_invalid`). O servidor emite uma linha JSON `sync_records_rejected` por lote com `sourceKey`, `runId`, total e mapa de códigos/contagens, sem valores dos registros recebidos.
- Sem migration, `db:seed`, leitura/impressão manual de `.env.local` ou alterações de produção.

### Verificações desta correção

- `npm run lint` — passou.
- `npm run typecheck` — passou.
- `npm run test:unit` — 131/131.
- `APP_ENV=test`, `DB_CHECK_TARGET=test`, `npm run test:integration -- --pool=forks` — 54/54 em 11 arquivos (`radardev_test`); os dois testes focados passaram 7/7.
- `npm run build` — passou.
- `npm run test:e2e` — 56/56.
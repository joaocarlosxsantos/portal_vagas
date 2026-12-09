# Revisão geral RadarDev: tarefas priorizadas

Data: 2026-12-09. Escopo: somente leitura, nenhum código alterado, nada instalado, sem uso do banco de Production. Testes de integração e E2E que dependem de banco ficaram de fora.

Resumo: nenhuma vulnerabilidade crítica confirmada. Os controles de autenticação (cookies, CSRF, origem, cron com comparação em tempo constante, validação de URL externa e escopo por usuário nas ações de vaga) foram verificados e estão corretos. Os achados são de configuração, cobertura de testes, SEO e manutenção.

Limites desta revisão: os adapters foram lidos só em parte (safe-http.ts); a UI foi checada por amostragem contra DESIGN.md, sem medir contraste nem tamanhos de tela; as docs do Next.js em node_modules não foram lidas porque node_modules não existe.

## Grupos de dependência

- G0 (ambiente): T1. Vem antes de qualquer outra tarefa, para validar as demais.
- G1 (segurança de IP): T2 antes de T3.
- G2 (SEO): T6 antes de T7.
- G3 (API e headers): T5 é independente.
- G4 (refresh de fonte): T4 precisa de decisão do dono sobre o modelo de permissão.
- G5 (refatoração): T9 e T10 não devem rodar juntas; cada uma mexe em arquivos grandes.
- Demais tarefas são independentes entre si.

## Tarefas

T1 | alta | package.json:13-16 | node_modules ausente: `npm run lint`, `npm run typecheck` e `npm run test:unit` falham com "eslint/tsc/vitest is not recognized". Nenhuma das três checagens foi validada nesta revisão. | Dono ou CI roda `npm ci` (Node 24.x) e depois os três comandos; abrir tarefa separada para cada falha encontrada. | Os três comandos saem com código 0 após `npm ci`.

T2 | média | src/lib/http/client-ip.ts:30-31 | Fora de Preview/Produção na Vercel o código usa `x-vercel-forwarded-for`. Se o app rodar fora da Vercel, esse cabeçalho pode ser forjado pelo cliente e burlar o rate limit por IP de login e registro. | Usar o cabeçalho só quando o ambiente for Vercel (ex.: `process.env.VERCEL === "1"`); fora dele, usar o IP do socket ou falhar fechado. | Com cabeçalho forjado fora da Vercel, o IP usado para rate limit não muda.

T3 | média | tests/unit (não existe teste para client-ip.ts) | Nenhum teste cobre o cabeçalho forjado nem o ramo local de client-ip.ts. | Criar tests/unit/client-ip.test.ts com casos: cabeçalho válido, inválido, ausente, ambiente local e ambiente Vercel. | `npm run test:unit` passa com os cinco casos. Depende de T2.

T4 | média | app/api/v1/sources/[id]/refresh/route.ts; src/services/sync/refresh.ts:48-100 | Qualquer usuário logado pode disparar a sincronização de uma fonte compartilhada. O limite é por usuário, então várias contas multiplicam a carga sobre o upstream. | Decisão do dono: exigir papel admin, ou adicionar cooldown por fonte além do limite por usuário (chave com sourceId em enforceSourceRefreshRateLimit). | Duas contas diferentes disparando a mesma fonte dentro do cooldown: a segunda recebe 429 ou resposta de bloqueio. Antes de implementar, confirmar com o dono.

T5 | média | proxy.ts:43; next.config.ts (sem `headers()`) | O matcher exclui `/api/`, então as respostas JSON da API não recebem X-Content-Type-Options, Referrer-Policy, X-Frame-Options nem Permissions-Policy. A exclusão da CSP para API é intencional; os demais headers não precisam ser excluídos. | Adicionar em next.config.ts `headers()` para `/api/:path*` os headers de segurança sem CSP. | `curl -I` em /api/v1/health mostra `X-Content-Type-Options: nosniff` e `Referrer-Policy`.

T6 | média | app/layout.tsx:26-30; app/page.tsx (sem metadata própria) | A metadata global só tem title e description. Não há openGraph, twitter, metadataBase nem alternates.canonical. Compartilhamentos em redes sociais saem sem imagem e sem URL canônica. | Adicionar metadataBase no layout, openGraph e alternates.canonical; exportar metadata própria em app/page.tsx. | O HTML da home tem `<meta property="og:title">` e `<link rel="canonical">`. Grupo G2.

T7 | média | app/ (não existem app/sitemap.ts nem app/robots.ts) | Sem sitemap e sem robots, buscadores não têm mapa das páginas públicas nem regras para /api/ e rotas privadas (grupo (private)). | Criar app/robots.ts (permite a home, bloqueia /api/ e (private)) e app/sitemap.ts com a home. Depende de T6 para a URL base. | `GET /robots.txt` e `GET /sitemap.xml` respondem 200 com conteúdo válido.

T8 | média | tests/integration/jobs-actions-rls.test.ts (único teste de ações; exige banco); src/services/jobs/actions.ts | Os handlers de ações de vaga (PUT saved, PATCH status, POST apply-click) não têm teste unitário. A checagem de dono está no código (userId vem da sessão e o SQL usa parâmetro), mas nada impede regressão sem banco. | Criar tests/unit/jobs-actions.test.ts com repositório mockado: 401 sem sessão, 404 para id inexistente ou de outro usuário, 400 para body inválido. | `npm run test:unit` cobre ao menos um caso de erro em cada uma das três rotas.

T9 | média | src/components/jobs/jobs-explorer.tsx (1120 linhas) | Componente de 1120 linhas concentra filtros, busca, lista e modal. Isso dificulta revisão e aumenta o risco de regressão. | Extrair subcomponentes (painel de filtros, lista, paginação) em arquivos próprios, sem mudar comportamento, começando pelo bloco de filtros. | Testes jobs-stack-facets-ui e jobs-client passam sem alteração; arquivo principal abaixo de ~400 linhas. Grupo G5.

T10 | baixa | src/db/repositories/sync-runs.ts (1108 linhas) | Repositório de sincronização com leitura e escrita no mesmo arquivo. | Separar consultas de leitura das transições de status em dois módulos, sem mudar SQL. | `npm run typecheck` passa; testes sync-core passam. Grupo G5, não junto com T9.

T11 | baixa | .claudeignore (ausente na raiz) | O CLAUDE.md do projeto exige .claudeignore (seção 4). Sem ele, node_modules, .next e .maestri/ entram no contexto do agente. | Criar .claudeignore com node_modules, .next, build, dist, coverage e .maestri/. | O arquivo existe e lista essas pastas.

T12 | baixa | src/services/auth/csrf.ts | Tokens CSRF não são de uso único; a verificação é por MAC, sem nonce consumido. Em double-submit isso é aceitável, mas há janela de reuso dentro do TTL de 15 minutos. (Achado provável, não confirmado como falha.) | Registrar a decisão em comentário ou AGENTS.md; só endurecer com nonce consumido se o dono pedir. | Decisão registrada; nenhum comportamento muda sem aprovação.

T13 | baixa | src/services/jobs/external-links.ts:193 | No ramo `input.applicationUrl === null ? null : ...`, null e undefined têm comportamentos diferentes: undefined cai no fallback de canonicalUrl. Não há teste explícito para essa diferença. (Achado provável.) | Decidir se null e undefined devem se comportar igual; documentar ou unificar e adicionar caso em tests/unit/jobs-external-links.test.ts. | Teste cobre null e undefined com o resultado esperado.

T14 | baixa | src/lib/http/error-response.ts; tests/unit (sem teste) | toErrorResponse mapeia ConfigError para 503, AppError para o próprio status e o resto para 500 genérico. Nenhum teste unitário verifica que o 500 não vaza mensagem interna. | Criar tests/unit/error-response.test.ts: ConfigError gera 503; erro desconhecido gera 500 com mensagem genérica e Cache-Control no-store. | Teste passa em `npm run test:unit`.

## Não verificado nesta revisão

- Adapters além de safe-http.ts (programathor, himalayas, jobicy, freehire, normalização): SSRF e tratamento de HTML não foram lidos em detalhe.
- Contraste e focus de DESIGN.md em componentes (job-card, login-form, register-form): só foram conferidos os 44px em globals.css.
- Docs do Next.js 16 em node_modules/next/dist/docs: não lidas, pois node_modules não existe.

## Observação de local

O REGRAS.md do vault pede que relatórios fiquem no vault (C:\Obsidian\mutano). O pedido explícito foi o caminho em C:\Projetos\portal_vagas\relatorios, então o arquivo ficou aqui. Pode ser copiado para o vault se o dono quiser.

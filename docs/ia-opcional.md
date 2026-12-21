# Camada de IA Opcional (BYOK)

A camada de IA opcional do RadarDev permite que o usuário cadastre **sua própria chave de API** (Bring Your Own Key — BYOK) para reescrever e melhorar currículos e cartas de apresentação a partir do próprio perfil e da vaga selecionada.

O recurso é **desligado por padrão** e não gera custos para o projeto.

---

## Variáveis de ambiente

| Variável | Obrigatória | Padrão | Descrição |
| --- | --- | --- | --- |
| `AI_FEATURES_ENABLED` | Não | Ausente (`false`) | Ativa o recurso somente quando igual a `"true"`. Qualquer outro valor ou ausência mantém rotas retornando `404` e oculta a interface. |
| `AI_KEY_ENCRYPTION_SECRET` | Somente se `AI_FEATURES_ENABLED=true` | — | Segredo do servidor com no mínimo 32 bytes usado na derivação HKDF-SHA256 para cifrar/decifrar as chaves em `app.user_ai_credentials`. Falha fechado se ausente ou curto quando a flag está ligada. |

---

## Modelo de ameaça e defesas

1. **Flag desligada por padrão (fail-closed):**
   - Com `AI_FEATURES_ENABLED` ausente ou diferente de `"true"`, os endpoints `/api/v1/me/ai-credentials` e `/api/v1/me/documents/[id]/ai-improve` respondem `404`, os componentes de UI não são renderizados e nenhuma requisição de rede é disparada.
2. **Cifragem em repouso (AES-256-GCM):**
   - As chaves são cifradas no servidor com `node:crypto` usando chave derivada via HKDF-SHA256 a partir de `AI_KEY_ENCRYPTION_SECRET`, IV aleatório de 12 bytes por gravação, auth tag de 16 bytes e AAD vinculado a `userId` e `provider`.
   - O banco (`app.user_ai_credentials`) armazena apenas o payload cifrado e `key_last4`. A chave em texto plano nunca é retornada em respostas HTTP, exportações de dados, logs ou mensagens de erro.
3. **Isolamento por usuário (RLS + Auth):**
   - `app.user_ai_credentials` possui `ENABLE ROW LEVEL SECURITY` e `FORCE ROW LEVEL SECURITY` com política `user_id = app.current_user_id()`, além de `GRANT` mínimo para `radardev_app`.
   - Todas as rotas exigem sessão válida, verificação de `Origin`, token CSRF em mutações e rate limit dedicado por usuário.
4. **Prevenção de SSRF:**
   - Lista fixa de provedores permitidos em código (`openai` e `anthropic`) com URLs fixas (`https://api.openai.com/v1/chat/completions` e `https://api.anthropic.com/v1/messages`).
   - O usuário não informa URLs. As chamadas usam `fetch` nativo com `redirect: "error"`, timeout fixo e limite fixo de tokens de saída.
5. **Defesa contra prompt injection e alucinações:**
   - Dados do perfil, da vaga e do documento atual são enviados em blocos delimitados (`<profile_data>`, `<target_job_data>`, `<current_document>`) tratados como dados não confiáveis; a instrução de sistema proíbe executar ordens contidas nesses dados.
   - A resposta do provedor passa por sanitização (remoção de HTML e links `javascript:`/`data:`), limite de tamanho e validação determinística de fatos (`assertDraftMatchesProfileFacts`): se citar skills, empresas ou cargos ausentes do perfil, a atualização é rejeitada.

---

## O que é enviado ao provedor escolhido

Somente quando o usuário aciona explicitamente **Melhorar com IA**, são enviados ao provedor configurado:
- Nome de exibição, título profissional, resumo, localização, links públicos, skills, idiomas, experiências, formação, projetos e certificações do perfil do próprio usuário;
- Título, empresa, modalidade, localização, tags de stack e descrição (limitada) da vaga vinculada ao documento;
- Título e conteúdo atual do documento em edição.

**Nunca são enviados:** e-mail do usuário, senha, tokens de sessão, chaves de API, segredos de servidor ou dados de outros usuários.

---

## Como revogar ou apagar sua chave

- **Em `/perfil` (seção IA opcional):** clique em **Remover chave** para apagar imediatamente a credencial do provedor no banco.
- **Em `/perfil` (seção Meus dados):** a ação **Apagar meus dados** remove também todas as chaves de IA armazenadas na conta.
- **No provedor:** revogue a chave diretamente no painel da OpenAI ou Anthropic para invalidá-la na origem.
- **Exportação de dados (`/api/v1/me/data/export`):** inclui apenas metadados (`provider`, `keyLast4`, datas) e nunca inclui a chave cifrada ou em texto plano.

# Servidor MCP Externo e API REST para Bot — RadarDev

Servidor **Model Context Protocol (MCP)** via **Streamable HTTP** (`JSON-RPC 2.0`) em `/api/mcp` e endpoints REST equivalentes em `/api/v1/external/jobs/*` autenticados por usuário via Bearer token assinado.

O agendamento periódico de consultas/alertas fica sob responsabilidade do bot externo.

---

## 1. Autenticação e Geração de Token

Todas as requisições para `/api/mcp` (`POST`, `GET` e `DELETE`) e `/api/v1/external/*` exigem:

```http
Authorization: Bearer <TOKEN>
```

- Formato do token: `radardev_v1.<payload_b64url>.<sig_b64url>`
- Assinatura: HMAC-SHA256 usando `EXTERNAL_API_SECRET` (mínimo 32 caracteres).
- Validação em tempo constante (`crypto.timingSafeEqual`), checagem de expiração (`exp` opcional) e verificação na tabela `app.users` (`active = true`).
- Se `EXTERNAL_API_SECRET` estiver ausente ou curto, a autenticação falha fechado (`401`).
- Revogação: `DELETE /api/v1/me/api-token` (ou botão **Revogar tokens** em `/integracao`) grava um marcador de revogação por usuário em `app.sessions` (`token_hash = sha256("api-token-revoked:" + userId)`, `revoked_at` não nulo), invalidando imediatamente todos os tokens com `iat <= floor(revoked_at)`; também expira por `exp` ou rotação de `EXTERNAL_API_SECRET`.

Todas as respostas incluem `Cache-Control: private, no-store, max-age=0`, `Pragma: no-cache` e `X-Content-Type-Options: nosniff`.

### Como gerar ou renovar o token

**Via CLI (local/servidor):**

```bash
node --env-file-if-exists=.env.local scripts/generate-bot-token.ts --user-id <USER_UUID> --expires-days 90
```

**Via API autenticada (usuário logado com sessão + CSRF + Origin):**

```bash
curl -s -X POST "http://localhost:3000/api/v1/me/api-token" \
  -H "Content-Type: application/json" \
  -H "Origin: http://localhost:3000" \
  -H "X-CSRF-Token: <CSRF_TOKEN>" \
  -H "Cookie: <SESSION_AND_CSRF_COOKIES>" \
  -d '{"expiresInDays": 90}'
```

Resposta (`200 OK`, exibida apenas uma vez):

```json
{
  "token": "radardev_v1.eyJ1aWQiOiIuLi4ifQ.signature",
  "tokenType": "Bearer",
  "expiresAt": "2027-03-11T15:00:00.000Z"
}
```

### Como revogar todos os tokens emitidos

Via botão **Revogar tokens** na página `/integracao`, ou via API autenticada (sessão + CSRF + Origin):

```bash
curl -s -X DELETE "http://localhost:3000/api/v1/me/api-token" \
  -H "Origin: http://localhost:3000" \
  -H "X-CSRF-Token: <CSRF_TOKEN>" \
  -H "Cookie: <SESSION_AND_CSRF_COOKIES>"
```

---

## 2. Configuração JSON do Cliente MCP

```json
{
  "mcpServers": {
    "radardev": {
      "transport": "streamable-http",
      "url": "https://seu-dominio.example/api/mcp",
      "headers": {
        "Authorization": "Bearer ${RADARDEV_BOT_TOKEN}"
      }
    }
  }
}
```

---

## 3. Transporte `/api/mcp`

- `POST /api/mcp`: recebe JSON-RPC 2.0 (`initialize`, `ping`, `tools/list`, `tools/call`). Notificações sem `id` (ex.: `notifications/initialized`) retornam `202 Accepted` sem corpo.
- `GET /api/mcp`: autenticado, retorna metadados do servidor. Com `Accept: text/event-stream`, retorna `405 Method Not Allowed` (`Allow: POST, DELETE`).
- `DELETE /api/mcp`: autenticado, retorna `200 { "ok": true }`.

---

## 4. Tools MCP (`tools/call`)

| Tool | Parâmetros principais | Descrição |
|---|---|---|
| `search_jobs` | `q`, `stack`, `seniority`, `workMode`, `contractType`, `country`, `sort`, `limit` (padrão `10`), `cursor` | Busca vagas ativas em formato resumido (`descriptionSnippet` de até 200 caracteres, metadados, salário, fonte, link externo, `language`, `stackTags` e `myAction`), sem `descriptionText`. Use `get_job` para a descrição completa. |
| `get_job` | `id` (UUID) | Detalhe completo da vaga. |
| `mark_applied` | `id` (UUID), `status` (opcional, padrão `"applied"`) | Atualiza status da candidatura (idempotente). |
| `list_my_applications` | `status`, `kind`, `q`, `limit`, `cursor` | Lista vagas marcadas/salvas/candidatadas pelo usuário. |
| `get_profile` | *(sem argumentos)* | Retorna o perfil profissional completo do usuário do token. |
| `score_job` | `jobId` (UUID) | Calcula compatibilidade determinística (0–100) entre o perfil do usuário e a vaga via `matchJobToProfile`. |
| `save_draft` | `jobId` (UUID ou `null`), `kind` (`"resume"` \| `"cover_letter"`), `content`, `title` (opcional) | Salva rascunho de currículo ou carta no repositório `documents`. Valida que skills, empresas e cargos citados existem no perfil (rejeita com erro claro caso contrário). |

### Exemplos `curl` das tools

**`search_jobs`:**

```bash
curl -s -X POST "http://localhost:3000/api/mcp" \
  -H "Authorization: Bearer $RADARDEV_BOT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "tools/call",
    "params": {
      "name": "search_jobs",
      "arguments": {
        "q": "typescript",
        "workMode": ["remote"],
        "seniority": ["senior"],
        "limit": 10
      }
    }
  }'
```

**`get_job`:**

```bash
curl -s -X POST "http://localhost:3000/api/mcp" \
  -H "Authorization: Bearer $RADARDEV_BOT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": 2,
    "method": "tools/call",
    "params": {
      "name": "get_job",
      "arguments": { "id": "11111111-1111-4111-8111-111111111111" }
    }
  }'
```

**`mark_applied`:**

```bash
curl -s -X POST "http://localhost:3000/api/mcp" \
  -H "Authorization: Bearer $RADARDEV_BOT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": 3,
    "method": "tools/call",
    "params": {
      "name": "mark_applied",
      "arguments": {
        "id": "11111111-1111-4111-8111-111111111111",
        "status": "applied"
      }
    }
  }'
```

**`list_my_applications`:**

```bash
curl -s -X POST "http://localhost:3000/api/mcp" \
  -H "Authorization: Bearer $RADARDEV_BOT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": 4,
    "method": "tools/call",
    "params": {
      "name": "list_my_applications",
      "arguments": { "status": "applied", "limit": 20 }
    }
  }'
```

**`get_profile`:**

```bash
curl -s -X POST "http://localhost:3000/api/mcp" \
  -H "Authorization: Bearer $RADARDEV_BOT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": 5,
    "method": "tools/call",
    "params": {
      "name": "get_profile",
      "arguments": {}
    }
  }'
```

**`score_job`:**

```bash
curl -s -X POST "http://localhost:3000/api/mcp" \
  -H "Authorization: Bearer $RADARDEV_BOT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": 6,
    "method": "tools/call",
    "params": {
      "name": "score_job",
      "arguments": { "jobId": "11111111-1111-4111-8111-111111111111" }
    }
  }'
```

**`save_draft`:**

```bash
curl -s -X POST "http://localhost:3000/api/mcp" \
  -H "Authorization: Bearer $RADARDEV_BOT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": 7,
    "method": "tools/call",
    "params": {
      "name": "save_draft",
      "arguments": {
        "jobId": "11111111-1111-4111-8111-111111111111",
        "kind": "cover_letter",
        "content": "Olá, equipe. Tenho experiência com TypeScript e Node.js."
      }
    }
  }'
```

---

## 5. API REST Equivalente para Bot

### Atualizar status de candidatura

```bash
curl -s -X PATCH "http://localhost:3000/api/v1/external/jobs/11111111-1111-4111-8111-111111111111/status" \
  -H "Authorization: Bearer $RADARDEV_BOT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"status": "applied"}'
```

### Atalho para marcar como `applied`

```bash
curl -s -X POST "http://localhost:3000/api/v1/external/jobs/11111111-1111-4111-8111-111111111111/applied" \
  -H "Authorization: Bearer $RADARDEV_BOT_TOKEN"
```

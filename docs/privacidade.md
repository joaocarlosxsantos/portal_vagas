# Privacidade e Dados de Perfil (RadarDev)

Este documento descreve quais dados pessoais e profissionais são armazenados pelo RadarDev nas funcionalidades de **Perfil**, **Match** e **Documentos**, bem como os mecanismos de isolamento, exportação e exclusão.

## 1. Dados armazenados

### 1.1 Conta de acesso (`app.users` e `app.sessions`)
- Nome completo, e-mail normalizado e hash de senha (`scrypt`).
- Sessões ativas (hash do token, expiração) e tokens de API pessoal (hash SHA-256).

### 1.2 Perfil profissional (`app.profiles`)
Armazenado exclusivamente quando o usuário preenche e salva `/perfil` (`PUT /api/v1/me/profile`), vinculado a `user_id`:
- **Dados principais:** título profissional (`headline`), resumo (`summary`) e localidade (`location`).
- **Links (`links`):** URLs `https://` opcionais para LinkedIn, GitHub e site/portfólio.
- **Competências e idiomas (`skills`, `languages`):** lista de skills (nome e anos opcionais) e idiomas (nome e nível).
- **Histórico (`experiences`, `education`, `projects`, `certifications`):** experiências profissionais, formação acadêmica, projetos e certificações informados pelo usuário.
- **Metadados:** datas de criação e atualização (`created_at`, `updated_at`).

### 1.3 Documentos gerados (`app.documents`)
Armazenados quando o usuário gera ou edita currículos e cartas de apresentação em `/documentos` (`POST/PATCH /api/v1/me/documents`):
- Tipo (`resume` ou `cover_letter`), título, conteúdo em Markdown, versão, vaga associada opcional (`job_id`) e datas (`created_at`, `updated_at`).
- A geração é determinística e utiliza apenas fatos já presentes no perfil do usuário e na descrição da vaga, sem chamadas a LLMs ou serviços externos.

### 1.4 Ações em vagas (`app.user_job_actions`)
- Vagas salvas, status de candidatura e registro de clique para candidatura externa.

## 2. Isolamento e segurança
- **Row-Level Security (RLS):** As tabelas `app.profiles`, `app.documents` e `app.user_job_actions` possuem RLS habilitado e forçado (`FORCE ROW LEVEL SECURITY`). Toda consulta autenticada executa em transação com `app.user_id` definido pela sessão validada.
- **Logs:** Nenhum dado de perfil, documento, e-mail ou segredo é registrado em logs de aplicação.
- **Cache:** Respostas autenticadas e de exportação utilizam `Cache-Control: private, no-store`.

## 3. Exportação de dados (`GET /api/v1/me/data/export`)
- Disponível na seção **Meus dados** em `/perfil`.
- Retorna um arquivo JSON (`Content-Disposition: attachment; filename="radardev-meus-dados.json"`) contendo `schemaVersion`, `exportedAt`, `profile` e `documents` do usuário autenticado.
- Protegido por sessão autenticada e rate limit dedicado (`5` requisições a cada `15` minutos por usuário).

## 4. Exclusão de perfil e documentos (`DELETE /api/v1/me/data`)
- Disponível na seção **Meus dados** em `/perfil`, exigindo confirmação explícita digitando `APAGAR`.
- Protegido por sessão autenticada, validação de origem (`Origin`), token CSRF e rate limit dedicado.
- Remove em uma única transação RLS todos os registros do usuário em `app.documents` e `app.profiles`.
- **A conta de acesso (`app.users`), sessões e candidaturas (`app.user_job_actions`) são preservadas**, permitindo que o usuário continue autenticado ou preencha um novo perfil quando desejar.

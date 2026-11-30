# API do SolarSystem

Documentação dos **59 endpoints**. Base: `/api` (porta 3333 em desenvolvimento; o painel usa o proxy do Vite). As permissões abaixo são **geradas dos decorators** dos controllers e o gerador **falha** se uma rota existir no código sem estar documentada (ou vice-versa); o teste `apps/api/test/permissions.e2e-spec.ts` também falha se um método HTTP novo não entrar na matriz de permissões. Descrições, validações e exemplos foram conferidos por leitura dos esquemas Zod e dos serviços; os exemplos **não** foram executados contra um servidor ao vivo (os fluxos equivalentes estão nos testes E2E).

## Autenticação e proteção CSRF

- `POST /api/auth/login` valida e-mail e senha e devolve `{ "usuario": {...} }`. O token **não** vai no corpo: vem no cookie `solarsystem_sessao` (`HttpOnly`, `SameSite=Strict`, caminho `/api`, `Secure` em produção).
- Toda requisição que **altera estado** (POST, PATCH, DELETE) precisa do cabeçalho `X-CSRF-Protection: 1`; se houver `Origin`, deve ser igual a `WEB_ORIGIN`. Sem isso: **403** "Requisição bloqueada pela proteção CSRF.".
- `POST /api/auth/logout` apaga o cookie **e revoga o token** no servidor. Um token copiado antes passa a receber **401**.

```bash
# Credenciais fictícias do seed demonstrativo. -c/-b guardam e reenviam o cookie.
curl -i -c cookies.txt -H "Content-Type: application/json" -H "X-CSRF-Protection: 1" \
  -d '{"email":"demo.admin@example.test","senha":"<SEED_DEMO_PASSWORD>"}' http://localhost:3333/api/auth/login
curl -b cookies.txt http://localhost:3333/api/auth/me
curl -b cookies.txt -H "X-CSRF-Protection: 1" -X POST http://localhost:3333/api/auth/logout
```

## Convenções

- **Validação:** Zod no servidor, antes do serviço. Corpos usam esquemas **estritos** (campo desconhecido → 400). Consultas de medições, relatórios e inversores também são estritas; as demais listagens ignoram parâmetros desconhecidos (decisão: tolerar parâmetros extras de navegador/proxy, sem efeito nenhum sobre o resultado).
- **Paginação:** `?pagina=1&porPagina=20` (máximo 100, exceto medições: 1000). Listas: `{ "itens": [...], "total": n, "pagina": 1, "porPagina": 20 }`.
- **Concorrência otimista:** edição/exclusão de usinas, inversores, integrações e políticas exige `revision`; desatualizada → **409**.
- **Erros:** `{ "statusCode": 400, "message": "Dados inválidos", "erros": [{ "campo": "capacityKwp", "mensagem": "..." }] }`. Erro interno devolve só "Não foi possível concluir a requisição." e um `requestId`: **nunca** pilha nem detalhes do banco.
- **Escopo por cliente:** `CLIENT` só alcança o que é do próprio cliente; recurso de outro cliente responde **404**.

| Código                | Quando                                                         |
| --------------------- | -------------------------------------------------------------- |
| 200 / 201 / 202 / 204 | Sucesso (201 criação, 202 aceito, 204 sem conteúdo)            |
| 400                   | Validação falhou (corpo, rota ou consulta)                     |
| 401                   | Sem sessão, sessão expirada/revogada ou credenciais incorretas |
| 403                   | Perfil sem permissão ou bloqueio CSRF                          |
| 404                   | Inexistente ou de outro cliente                                |
| 409                   | Conflito: duplicidade, revisão desatualizada, regra de negócio |
| 413                   | Corpo maior que o limite                                       |
| 429                   | Muitas tentativas (login, recuperação, CEP)                    |
| 503                   | Serviço externo indisponível (ex.: CEP)                        |

## Resumo de permissões

| Método | Caminho                                                 | Acesso                                               |
| ------ | ------------------------------------------------------- | ---------------------------------------------------- |
| GET    | `/api/alerts`                                           | Qualquer autenticado (escopo por cliente no serviço) |
| PATCH  | `/api/alerts/:id/ack`                                   | ADMIN, OPERATOR                                      |
| GET    | `/api/alerts/:id/history`                               | Qualquer autenticado (escopo por cliente no serviço) |
| PATCH  | `/api/alerts/:id/resolve`                               | ADMIN, OPERATOR                                      |
| GET    | `/api/alerts/notification-settings`                     | ADMIN                                                |
| PATCH  | `/api/alerts/notification-settings`                     | ADMIN                                                |
| GET    | `/api/alerts/notifications`                             | ADMIN                                                |
| POST   | `/api/auth/login`                                       | Pública                                              |
| POST   | `/api/auth/logout`                                      | Pública                                              |
| GET    | `/api/auth/me`                                          | Qualquer autenticado (escopo por cliente no serviço) |
| POST   | `/api/auth/password/change`                             | Qualquer autenticado (escopo por cliente no serviço) |
| POST   | `/api/auth/password/forgot`                             | Pública                                              |
| POST   | `/api/auth/password/reset`                              | Pública                                              |
| GET    | `/api/cep/:cep`                                         | ADMIN, OPERATOR                                      |
| GET    | `/api/clients`                                          | Qualquer autenticado (escopo por cliente no serviço) |
| POST   | `/api/clients`                                          | ADMIN, OPERATOR                                      |
| DELETE | `/api/clients/:id`                                      | ADMIN, OPERATOR                                      |
| GET    | `/api/clients/:id`                                      | Qualquer autenticado (escopo por cliente no serviço) |
| PATCH  | `/api/clients/:id`                                      | ADMIN, OPERATOR                                      |
| POST   | `/api/clients/:id/first-access`                         | ADMIN, OPERATOR                                      |
| GET    | `/api/health`                                           | Pública                                              |
| GET    | `/api/integrations`                                     | ADMIN, OPERATOR                                      |
| POST   | `/api/integrations`                                     | ADMIN                                                |
| DELETE | `/api/integrations/:id`                                 | ADMIN                                                |
| PATCH  | `/api/integrations/:id`                                 | ADMIN                                                |
| GET    | `/api/integrations/:id/discoveries`                     | ADMIN, OPERATOR                                      |
| POST   | `/api/integrations/:id/discoveries/:discoveryId/import` | ADMIN                                                |
| POST   | `/api/integrations/:id/sync`                            | ADMIN, OPERATOR                                      |
| GET    | `/api/inverter-catalog`                                 | Qualquer autenticado (escopo por cliente no serviço) |
| GET    | `/api/plants`                                           | Qualquer autenticado (escopo por cliente no serviço) |
| POST   | `/api/plants`                                           | ADMIN, OPERATOR                                      |
| DELETE | `/api/plants/:id`                                       | ADMIN, OPERATOR                                      |
| GET    | `/api/plants/:id`                                       | Qualquer autenticado (escopo por cliente no serviço) |
| PATCH  | `/api/plants/:id`                                       | ADMIN, OPERATOR                                      |
| PATCH  | `/api/plants/:id/client`                                | ADMIN, OPERATOR                                      |
| POST   | `/api/plants/:id/demo`                                  | ADMIN                                                |
| POST   | `/api/plants/:id/external-link`                         | ADMIN                                                |
| POST   | `/api/plants/:id/external-link/detach`                  | ADMIN                                                |
| GET    | `/api/plants/:id/external-links`                        | ADMIN                                                |
| GET    | `/api/plants/:plantId/alert-policy`                     | ADMIN                                                |
| PATCH  | `/api/plants/:plantId/alert-policy`                     | ADMIN                                                |
| GET    | `/api/plants/:plantId/inverters`                        | Qualquer autenticado (escopo por cliente no serviço) |
| POST   | `/api/plants/:plantId/inverters`                        | ADMIN, OPERATOR                                      |
| DELETE | `/api/plants/:plantId/inverters/:id`                    | ADMIN                                                |
| GET    | `/api/plants/:plantId/inverters/:id`                    | Qualquer autenticado (escopo por cliente no serviço) |
| PATCH  | `/api/plants/:plantId/inverters/:id`                    | ADMIN, OPERATOR                                      |
| GET    | `/api/plants/:plantId/measurements`                     | Qualquer autenticado (escopo por cliente no serviço) |
| GET    | `/api/plants/:plantId/measurements/aggregations`        | Qualquer autenticado (escopo por cliente no serviço) |
| GET    | `/api/plants/:plantId/measurements/sources`             | Qualquer autenticado (escopo por cliente no serviço) |
| GET    | `/api/plants/:plantId/reports`                          | Qualquer autenticado (escopo por cliente no serviço) |
| GET    | `/api/plants/:plantId/reports/csv`                      | Qualquer autenticado (escopo por cliente no serviço) |
| GET    | `/api/plants/:plantId/reports/pdf`                      | Qualquer autenticado (escopo por cliente no serviço) |
| GET    | `/api/plants/map`                                       | Qualquer autenticado (escopo por cliente no serviço) |
| GET    | `/api/providers`                                        | ADMIN, OPERATOR                                      |
| GET    | `/api/users`                                            | ADMIN                                                |
| POST   | `/api/users`                                            | ADMIN                                                |
| DELETE | `/api/users/:id`                                        | ADMIN, OPERATOR                                      |
| GET    | `/api/users/:id`                                        | ADMIN                                                |
| PATCH  | `/api/users/:id`                                        | ADMIN                                                |

"Qualquer autenticado" = ADMIN, OPERATOR ou CLIENT (para CLIENT o serviço restringe ao próprio cliente).

## Endpoints

### POST `/api/auth/login`

- **Finalidade:** Autenticar e abrir a sessão.
- **Autenticação:** Não exige sessão. Exige `X-CSRF-Protection: 1`.
- **Permissões:** Pública
- **Parâmetros:** —
- **Corpo:** `{ "email", "senha" }`
- **Validações:** E-mail válido; senha preenchida; corpo estrito.
- **Resposta de sucesso:** 200 — `{ "usuario": { id, nome, email, role } }` e cookie `solarsystem_sessao`
- **Falhas:** 400 validação · 401 credenciais incorretas ou usuário inativo · 429 muitas tentativas
- **Exemplo de requisição/resposta:** `{ "email": "demo.admin@example.test", "senha": "<senha>" }`
- **Exemplo de falha:** 401 `{ "statusCode": 401, "message": "E-mail ou senha incorretos" }`

### POST `/api/auth/logout`

- **Finalidade:** Encerrar a sessão e **revogar** o token no servidor.
- **Autenticação:** Não exige sessão. Exige `X-CSRF-Protection: 1`.
- **Permissões:** Pública
- **Parâmetros:** —
- **Corpo:** vazio
- **Validações:** Token inválido ou ausente é ignorado (idempotente).
- **Resposta de sucesso:** 204 sem corpo; cookie removido
- **Falhas:** 403 sem cabeçalho CSRF
- **Exemplo de falha:** 403 `{ "message": "Requisição bloqueada pela proteção CSRF." }`

### GET `/api/auth/me`

- **Finalidade:** Devolver o usuário da sessão atual.
- **Autenticação:** Cookie de sessão.
- **Permissões:** Qualquer autenticado (escopo por cliente no serviço)
- **Parâmetros:** —
- **Corpo:** —
- **Validações:** —
- **Resposta de sucesso:** 200 — `{ id, nome, email, role, clientId }`
- **Falhas:** 401 sem sessão/revogada
- **Exemplo de requisição/resposta:** `{ "id": "<uuid>", "nome": "Demo Administrador", "role": "ADMIN" }`
- **Exemplo de falha:** 401 `{ "message": "Faça login para continuar" }`

### POST `/api/auth/password/change`

- **Finalidade:** Trocar a própria senha (encerra as outras sessões).
- **Autenticação:** Cookie de sessão. Exige `X-CSRF-Protection: 1`.
- **Permissões:** Qualquer autenticado (escopo por cliente no serviço)
- **Parâmetros:** —
- **Corpo:** `{ "senhaAtual", "novaSenha" }`
- **Validações:** Nova senha com 10+ caracteres e até 72 bytes; senha atual correta; corpo estrito.
- **Resposta de sucesso:** 204
- **Falhas:** 400 validação · 401 senha atual incorreta
- **Exemplo de requisição/resposta:** `{ "senhaAtual": "...", "novaSenha": "..." }`
- **Exemplo de falha:** 400 `{ "erros": [{ "campo": "novaSenha", "mensagem": "A senha deve ter pelo menos 10 caracteres" }] }`

### POST `/api/auth/password/forgot`

- **Finalidade:** Pedir link de recuperação por e-mail.
- **Autenticação:** Não exige sessão. Exige `X-CSRF-Protection: 1`.
- **Permissões:** Pública
- **Parâmetros:** —
- **Corpo:** `{ "email" }`
- **Validações:** E-mail válido; resposta **igual** para conta existente, inativa ou inexistente.
- **Resposta de sucesso:** 202 — mensagem genérica
- **Falhas:** 400 validação · 429
- **Exemplo de requisição/resposta:** `{ "email": "pessoa@example.test" }`
- **Exemplo de falha:** 429 `Retry-After` no cabeçalho

### POST `/api/auth/password/reset`

- **Finalidade:** Definir nova senha com o token do e-mail (uso único, expira).
- **Autenticação:** Não exige sessão. Exige `X-CSRF-Protection: 1`.
- **Permissões:** Pública
- **Parâmetros:** —
- **Corpo:** `{ "token", "novaSenha" }`
- **Validações:** Token de 43 caracteres base64url; nova senha válida.
- **Resposta de sucesso:** 204 e cookie removido
- **Falhas:** 400 link inválido ou expirado · 429
- **Exemplo de requisição/resposta:** `{ "token": "<43 caracteres>", "novaSenha": "..." }`
- **Exemplo de falha:** 400 `{ "message": "Link inválido ou expirado" }`

### GET `/api/health`

- **Finalidade:** Verificar se a API e o banco respondem.
- **Autenticação:** Não exige sessão.
- **Permissões:** Pública
- **Parâmetros:** —
- **Corpo:** —
- **Validações:** —
- **Resposta de sucesso:** 200 — estado do serviço
- **Falhas:** 503 banco indisponível
- **Exemplo de falha:** 503 `{ "message": "Não foi possível concluir a requisição." }`

### GET `/api/cep/:cep`

- **Finalidade:** Consultar um CEP (ViaCEP) para preencher o endereço.
- **Autenticação:** Cookie de sessão.
- **Permissões:** ADMIN, OPERATOR
- **Parâmetros:** :cep (8 dígitos, com ou sem hífen)
- **Corpo:** —
- **Validações:** Formato e sequências artificiais (`00000000`, `11111111`...) recusados; limite de consultas por usuário.
- **Resposta de sucesso:** 200 — `{ cep, logradouro, bairro, cidade, uf }`
- **Falhas:** 400 formato · 404 não existe · 429 limite · 503 serviço indisponível
- **Exemplo de requisição/resposta:** `{ "cep": "39900000", "cidade": "Almenara", "uf": "MG" }`
- **Exemplo de falha:** 404 `{ "message": "CEP não encontrado." }`

### GET `/api/clients`

- **Finalidade:** Listar clientes (CLIENT vê só o próprio).
- **Autenticação:** Cookie de sessão.
- **Permissões:** Qualquer autenticado (escopo por cliente no serviço)
- **Parâmetros:** Consulta: `busca`, `pagina` (≥1, padrão 1), `porPagina` (1–100, padrão 20)
- **Corpo:** —
- **Validações:** Consulta validada; paginação limitada a 100.
- **Resposta de sucesso:** 200 — `{ itens, total, pagina, porPagina }`
- **Falhas:** 401
- **Exemplo de requisição/resposta:** `{ "itens": [], "total": 0, "pagina": 1, "porPagina": 20 }`

### POST `/api/clients`

- **Finalidade:** Cadastrar cliente **e** a conta de acesso CLIENT (transação única).
- **Autenticação:** Cookie de sessão. Exige `X-CSRF-Protection: 1`.
- **Permissões:** ADMIN, OPERATOR
- **Parâmetros:** —
- **Corpo:** `{ "name", "email", "document?", "phone?" }`
- **Validações:** Nome 2–120; e-mail válido; CPF (11) ou CNPJ (14) só números; telefone ≤ 20; corpo estrito.
- **Resposta de sucesso:** 201 — cliente criado (+ aviso de primeiro acesso)
- **Falhas:** 400 validação · 409 e-mail ou documento já existe
- **Exemplo de requisição/resposta:** `{ "name": "Cliente Exemplo", "email": "cliente@example.test" }`
- **Exemplo de falha:** 409 `{ "message": "Já existe um cadastro com este e-mail ou CPF/CNPJ" }`

### GET `/api/clients/:id`

- **Finalidade:** Consultar um cliente.
- **Autenticação:** Cookie de sessão.
- **Permissões:** Qualquer autenticado (escopo por cliente no serviço)
- **Parâmetros:** :id (uuid)
- **Corpo:** —
- **Validações:** UUID válido.
- **Resposta de sucesso:** 200
- **Falhas:** 400 uuid inválido · 404 não existe ou não é seu
- **Exemplo de falha:** 404 `{ "message": "Cliente não encontrado" }`

### PATCH `/api/clients/:id`

- **Finalidade:** Editar cliente (mantém conta e cliente coerentes).
- **Autenticação:** Cookie de sessão. Exige `X-CSRF-Protection: 1`.
- **Permissões:** ADMIN, OPERATOR
- **Parâmetros:** :id (uuid)
- **Corpo:** campos do cliente, todos opcionais, ao menos um
- **Validações:** Mesmas regras do cadastro; corpo estrito; vazio é inválido.
- **Resposta de sucesso:** 200
- **Falhas:** 400 · 404 · 409 duplicidade
- **Exemplo de requisição/resposta:** `{ "phone": "(33) 99999-0000" }`
- **Exemplo de falha:** 400 `{ "message": "Envie ao menos um campo para alterar" }`

### DELETE `/api/clients/:id`

- **Finalidade:** Excluir o cliente, a conta CLIENT e **todas as usinas dele**, de forma atômica e auditada. Irreversível.
- **Autenticação:** Cookie de sessão. Exige `X-CSRF-Protection: 1`.
- **Permissões:** ADMIN, OPERATOR
- **Parâmetros:** :id (uuid)
- **Corpo:** —
- **Validações:** Falha em qualquer etapa desfaz tudo; notificação em envio adia a exclusão.
- **Resposta de sucesso:** 204 sem corpo
- **Falhas:** 404 · 409 dependência/operação em andamento
- **Exemplo de falha:** 409 `{ "message": "...A exclusão foi cancelada com segurança." }`

### POST `/api/clients/:id/first-access`

- **Finalidade:** Reenviar o convite de primeiro acesso (reutiliza a conta existente).
- **Autenticação:** Cookie de sessão. Exige `X-CSRF-Protection: 1`.
- **Permissões:** ADMIN, OPERATOR
- **Parâmetros:** :id (uuid)
- **Corpo:** vazio
- **Validações:** —
- **Resposta de sucesso:** 202
- **Falhas:** 404 · 409
- **Exemplo de falha:** 404

### GET `/api/users`

- **Finalidade:** Listar usuários.
- **Autenticação:** Cookie de sessão.
- **Permissões:** ADMIN
- **Parâmetros:** Consulta: `busca`, `role`, `pagina` (≥1, padrão 1), `porPagina` (1–100, padrão 20)
- **Corpo:** —
- **Validações:** role ∈ ADMIN/OPERATOR/CLIENT.
- **Resposta de sucesso:** 200 — lista paginada
- **Falhas:** 400 · 403
- **Exemplo de falha:** 403 `{ "message": "Você não tem permissão para esta ação." }`

### POST `/api/users`

- **Finalidade:** Cadastrar usuário.
- **Autenticação:** Cookie de sessão. Exige `X-CSRF-Protection: 1`.
- **Permissões:** ADMIN
- **Parâmetros:** —
- **Corpo:** `{ "name", "email", "senha", "role?", "clientId?" }`
- **Validações:** Senha 10+; CLIENT exige `clientId`; corpo estrito (campos como `passwordHash` → 400).
- **Resposta de sucesso:** 201
- **Falhas:** 400 · 403 · 409 e-mail já existe
- **Exemplo de requisição/resposta:** `{ "name": "Operador", "email": "op@example.test", "senha": "...", "role": "OPERATOR" }`
- **Exemplo de falha:** 400 `{ "erros": [{ "campo": "role", "mensagem": "Perfil inválido (use ADMIN, OPERATOR ou CLIENT)" }] }`

### GET `/api/users/:id`

- **Finalidade:** Consultar usuário.
- **Autenticação:** Cookie de sessão.
- **Permissões:** ADMIN
- **Parâmetros:** :id (uuid)
- **Corpo:** —
- **Validações:** UUID válido.
- **Resposta de sucesso:** 200
- **Falhas:** 404 · 403
- **Exemplo de falha:** 404

### PATCH `/api/users/:id`

- **Finalidade:** Editar usuário (nome, e-mail, senha, perfil, `active`).
- **Autenticação:** Cookie de sessão. Exige `X-CSRF-Protection: 1`.
- **Permissões:** ADMIN
- **Parâmetros:** :id (uuid)
- **Corpo:** campos opcionais, ao menos um
- **Validações:** Não pode desativar a si mesmo nem remover o próprio perfil ADMIN; corpo estrito.
- **Resposta de sucesso:** 200
- **Falhas:** 400 · 403 · 404 · 409
- **Exemplo de requisição/resposta:** `{ "active": false }`
- **Exemplo de falha:** 400 `{ "message": "Você não pode desativar o seu próprio usuário" }`

### DELETE `/api/users/:id`

- **Finalidade:** Excluir usuário (regras de perfil e de ADMIN no serviço).
- **Autenticação:** Cookie de sessão. Exige `X-CSRF-Protection: 1`.
- **Permissões:** ADMIN, OPERATOR
- **Parâmetros:** :id (uuid)
- **Corpo:** —
- **Validações:** ADMIN protegido; OPERATOR não exclui técnicos; histórico preservado.
- **Resposta de sucesso:** 204 sem corpo
- **Falhas:** 403 · 404 · 409
- **Exemplo de falha:** 403

### GET `/api/plants`

- **Finalidade:** Listar usinas com busca e filtros.
- **Autenticação:** Cookie de sessão.
- **Permissões:** Qualquer autenticado (escopo por cliente no serviço)
- **Parâmetros:** Consulta: `busca` (nome/cidade), `status`, `clientId` (só equipe), `pagina` (≥1, padrão 1), `porPagina` (1–100, padrão 20)
- **Corpo:** —
- **Validações:** status ∈ ONLINE/WARNING/FAULT/OFFLINE/UNKNOWN; clientId uuid; CLIENT só vê as próprias (filtro de cliente ignorado).
- **Resposta de sucesso:** 200 — `{ itens, total, pagina, porPagina }`
- **Falhas:** 400 · 401
- **Exemplo de requisição/resposta:** `{ "itens": [{ "id": "<uuid>", "name": "Usina Exemplo", "status": "ONLINE", ... }], "total": 1 }`
- **Exemplo de falha:** 400 `{ "message": "Dados inválidos", "erros": [{ "campo": "clientId", "mensagem": "Cliente inválido" }] }`

### GET `/api/plants/map`

- **Finalidade:** Dados enxutos do mapa (só usinas com coordenadas; sem telemetria).
- **Autenticação:** Cookie de sessão.
- **Permissões:** Qualquer autenticado (escopo por cliente no serviço)
- **Parâmetros:** —
- **Corpo:** —
- **Validações:** Escopo por perfil na consulta; usinas sem coordenadas vêm em `semLocalizacao`.
- **Resposta de sucesso:** 200 — `{ itens, total, truncado, semLocalizacao }`
- **Falhas:** 401

### POST `/api/plants`

- **Finalidade:** Cadastrar usina.
- **Autenticação:** Cookie de sessão. Exige `X-CSRF-Protection: 1`.
- **Permissões:** ADMIN, OPERATOR
- **Parâmetros:** —
- **Corpo:** ver exemplo (todos obrigatórios exceto potência nominal, inclinação, início da operação, número, complemento, observações)
- **Validações:** Nome; potência > 0; tipo `ROOFTOP`/`GROUND` (os demais valores são recusados); CEP verificado; UF válida; latitude/longitude em par e dentro dos limites; cliente existente; corpo estrito.
- **Resposta de sucesso:** 201 — usina criada (`id`, `revision`...)
- **Falhas:** 400 validação com `erros[]` · 404 cliente inexistente · 503 CEP não verificável
- **Exemplo de requisição/resposta:** `{"name":"Usina Exemplo","capacityKwp":25,"installationType":"ROOFTOP","postalCode":"39900-000","street":"Rua Solar","city":"Almenara","state":"MG","latitude":-16.18,"longitude":-40.69,"clientId":"<uuid>"}`
- **Exemplo de falha:** 400 `{ "erros": [{ "campo": "capacityKwp", "mensagem": "A potência instalada deve ser maior que zero" }] }`

### GET `/api/plants/:id`

- **Finalidade:** Consultar uma usina.
- **Autenticação:** Cookie de sessão.
- **Permissões:** Qualquer autenticado (escopo por cliente no serviço)
- **Parâmetros:** :id (uuid)
- **Corpo:** —
- **Validações:** UUID válido; escopo por cliente.
- **Resposta de sucesso:** 200
- **Falhas:** 404 inexistente ou de outro cliente
- **Exemplo de falha:** 404 `{ "message": "Usina não encontrada" }`

### PATCH `/api/plants/:id`

- **Finalidade:** Editar usina (campos opcionais, com controle de concorrência).
- **Autenticação:** Cookie de sessão. Exige `X-CSRF-Protection: 1`.
- **Permissões:** ADMIN, OPERATOR
- **Parâmetros:** :id (uuid)
- **Corpo:** `revision` + campos a alterar (`useRemote` opcional)
- **Validações:** `revision` (inteiro ≥ 0) igual ao lido; desatualizado → 409. Campo obrigatório não pode ficar vazio; tipo descontinuado só se for o que a usina já tem; CEP reverificado se mudar.
- **Resposta de sucesso:** 200
- **Falhas:** 400 · 404 · 409 revisão desatualizada · 503
- **Exemplo de requisição/resposta:** `{ "revision": 0, "name": "Novo nome" }`
- **Exemplo de falha:** 409 `{ "message": "Usina alterada. Recarregue os dados." }`

### DELETE `/api/plants/:id`

- **Finalidade:** Excluir a usina e os dados dependentes (atômico, auditado, a identidade externa fica reservada). Irreversível.
- **Autenticação:** Cookie de sessão. Exige `X-CSRF-Protection: 1`.
- **Permissões:** ADMIN, OPERATOR
- **Parâmetros:** :id (uuid)
- **Corpo:** —
- **Validações:** Falha desfaz tudo; outras usinas/clientes intactos; integração compartilhada preservada.
- **Resposta de sucesso:** 204 sem corpo
- **Falhas:** 404 · 409 (operação em andamento/dependência inesperada)
- **Exemplo de falha:** 409 `{ "message": "...exclusão foi cancelada com segurança." }`

### PATCH `/api/plants/:id/client`

- **Finalidade:** Trocar o cliente responsável.
- **Autenticação:** Cookie de sessão. Exige `X-CSRF-Protection: 1`.
- **Permissões:** ADMIN, OPERATOR
- **Parâmetros:** :id (uuid)
- **Corpo:** `{ "clientId" }`
- **Validações:** uuid de cliente existente; corpo estrito.
- **Resposta de sucesso:** 200
- **Falhas:** 400 · 404
- **Exemplo de requisição/resposta:** `{ "clientId": "<uuid>" }`
- **Exemplo de falha:** 400 `{ "message": "Selecione um cliente responsável válido" }`

### POST `/api/plants/:id/demo`

- **Finalidade:** Ligar o provedor DEMO à usina: gera ~30 dias de histórico **simulado** e a leitura atual.
- **Autenticação:** Cookie de sessão. Exige `X-CSRF-Protection: 1`.
- **Permissões:** ADMIN
- **Parâmetros:** :id (uuid)
- **Corpo:** `{ "revision" }`
- **Validações:** `revision` (inteiro ≥ 0) igual ao lido; desatualizado → 409. Usina precisa de potência instalada > 0 e não pode ter outra fonte ativa.
- **Resposta de sucesso:** 200 — `{ integrationId, leituras }`
- **Falhas:** 400 sem potência · 404 · 409
- **Exemplo de requisição/resposta:** `{ "revision": 3 }`
- **Exemplo de falha:** 409 `{ "message": "Usina já possui uma fonte ativa. Desvincule antes de gerar dados." }`

### POST `/api/plants/:id/external-link`

- **Finalidade:** Vincular a usina a uma identidade de plataforma.
- **Autenticação:** Cookie de sessão. Exige `X-CSRF-Protection: 1`.
- **Permissões:** ADMIN
- **Parâmetros:** :id (uuid)
- **Corpo:** `{ "integrationId", "externalId", "revision", "discoveryRevision?" }`
- **Validações:** uuid; `externalId` 1–300; revisão; corpo estrito; identidade excluída não pode ser revinculada.
- **Resposta de sucesso:** 201
- **Falhas:** 400 · 404 · 409
- **Exemplo de falha:** 409 `{ "message": "Identidade de usina excluída permanentemente." }`

### GET `/api/plants/:id/external-links`

- **Finalidade:** Histórico de vínculos externos da usina.
- **Autenticação:** Cookie de sessão.
- **Permissões:** ADMIN
- **Parâmetros:** :id (uuid)
- **Corpo:** —
- **Validações:** —
- **Resposta de sucesso:** 200 — lista
- **Falhas:** 404
- **Exemplo de falha:** 404

### POST `/api/plants/:id/external-link/detach`

- **Finalidade:** Desvincular da plataforma (cadastro e histórico preservados; coleta interrompida).
- **Autenticação:** Cookie de sessão. Exige `X-CSRF-Protection: 1`.
- **Permissões:** ADMIN
- **Parâmetros:** :id (uuid)
- **Corpo:** `{ "revision", "reason" }`
- **Validações:** `revision` (inteiro ≥ 0) igual ao lido; desatualizado → 409; motivo 3–500 caracteres.
- **Resposta de sucesso:** 201
- **Falhas:** 400 · 404 · 409
- **Exemplo de requisição/resposta:** `{ "revision": 4, "reason": "Troca de plataforma" }`
- **Exemplo de falha:** 400 motivo curto

### GET `/api/plants/:plantId/inverters`

- **Finalidade:** Listar inversores ativos da usina.
- **Autenticação:** Cookie de sessão.
- **Permissões:** Qualquer autenticado (escopo por cliente no serviço)
- **Parâmetros:** :plantId (uuid); consulta: `pagina` (≥1, padrão 1), `porPagina` (1–100, padrão 20)
- **Corpo:** —
- **Validações:** Consulta estrita (chave desconhecida → 400).
- **Resposta de sucesso:** 200 — lista paginada
- **Falhas:** 400 · 404
- **Exemplo de falha:** 400

### GET `/api/plants/:plantId/inverters/:id`

- **Finalidade:** Consultar um inversor ativo.
- **Autenticação:** Cookie de sessão.
- **Permissões:** Qualquer autenticado (escopo por cliente no serviço)
- **Parâmetros:** :plantId, :id (uuid)
- **Corpo:** —
- **Validações:** Confere inversor e usina juntos.
- **Resposta de sucesso:** 200
- **Falhas:** 404
- **Exemplo de falha:** 404 `{ "message": "Inversor não encontrado" }`

### POST `/api/plants/:plantId/inverters`

- **Finalidade:** Cadastrar inversor (origem MANUAL) com modelo do **catálogo**.
- **Autenticação:** Cookie de sessão. Exige `X-CSRF-Protection: 1`.
- **Permissões:** ADMIN, OPERATOR
- **Parâmetros:** :plantId (uuid)
- **Corpo:** `{ "manufacturer", "model", "serialNumber", "status?" }`
- **Validações:** Fabricante/modelo ∈ catálogo (grafia oficial gravada); série ASCII 1–160 e única globalmente; status padrão UNKNOWN; corpo estrito.
- **Resposta de sucesso:** 201
- **Falhas:** 400 fora do catálogo · 404 · 409 série duplicada
- **Exemplo de requisição/resposta:** `{ "manufacturer": "Demonstrativo", "model": "DEMO-5K", "serialNumber": "SN-0001" }`
- **Exemplo de falha:** 400 `{ "erros": [{ "campo": "model", "mensagem": "Escolha um dos modelos de inversor do catálogo." }] }`

### PATCH `/api/plants/:plantId/inverters/:id`

- **Finalidade:** Editar inversor manual.
- **Autenticação:** Cookie de sessão. Exige `X-CSRF-Protection: 1`.
- **Permissões:** ADMIN, OPERATOR
- **Parâmetros:** :plantId, :id (uuid)
- **Corpo:** `revision` + campos opcionais
- **Validações:** `revision` (inteiro ≥ 0) igual ao lido; desatualizado → 409. Trocar fabricante/modelo exige o catálogo; importado → 409.
- **Resposta de sucesso:** 200
- **Falhas:** 400 · 404 · 409
- **Exemplo de requisição/resposta:** `{ "revision": 0, "status": "ONLINE" }`
- **Exemplo de falha:** 409 `{ "message": "Inversor alterado. Recarregue os dados." }`

### DELETE `/api/plants/:plantId/inverters/:id`

- **Finalidade:** Arquivar inversor (sem exclusão física; identidade reservada).
- **Autenticação:** Cookie de sessão. Exige `X-CSRF-Protection: 1`.
- **Permissões:** ADMIN
- **Parâmetros:** :plantId, :id (uuid)
- **Corpo:** `{ "revision", "confirmSerialNumber", "reason" }`
- **Validações:** Série de confirmação igual à do registro; motivo 3–500; revisão atual.
- **Resposta de sucesso:** 200 — `{ id, archived: true }`
- **Falhas:** 400 · 404 · 409
- **Exemplo de requisição/resposta:** `{ "revision": 1, "confirmSerialNumber": "SN-0001", "reason": "Equipamento substituído" }`
- **Exemplo de falha:** 400 `{ "message": "Confirme o número de série do equipamento" }`

### GET `/api/inverter-catalog`

- **Finalidade:** Listar os modelos de inversor aceitos (fonte única do servidor).
- **Autenticação:** Cookie de sessão.
- **Permissões:** Qualquer autenticado (escopo por cliente no serviço)
- **Parâmetros:** —
- **Corpo:** —
- **Validações:** —
- **Resposta de sucesso:** 200 — `{ definitivo, itens: [{ manufacturer, model }] }`
- **Falhas:** 401
- **Exemplo de requisição/resposta:** `{ "definitivo": false, "itens": [{ "manufacturer": "Demonstrativo", "model": "DEMO-5K" }] }`

### GET `/api/plants/:plantId/measurements`

- **Finalidade:** Histórico de medições da usina.
- **Autenticação:** Cookie de sessão.
- **Permissões:** Qualquer autenticado (escopo por cliente no serviço)
- **Parâmetros:** :plantId; consulta: `from`, `to` (ISO com fuso, até 366 dias), `inverterId?`, `sourceLinkId?`, `includeSimulated` (padrão false), `pagina`, `porPagina` (≤ 1000)
- **Corpo:** —
- **Validações:** Consulta **estrita**; intervalo positivo; escopo por cliente.
- **Resposta de sucesso:** 200 — lista paginada
- **Falhas:** 400 · 404
- **Exemplo de falha:** 400 `{ "message": "Intervalo deve ser positivo e de até 366 dias" }`

### GET `/api/plants/:plantId/measurements/aggregations`

- **Finalidade:** Agregação por dia, mês ou ano.
- **Autenticação:** Cookie de sessão.
- **Permissões:** Qualquer autenticado (escopo por cliente no serviço)
- **Parâmetros:** :plantId; consulta: `from`, `to` (até 3660 dias), `period` (`day`/`month`/`year`), `sourceLinkId` (obrigatório), `timeZone` (IANA, padrão UTC), `includeSimulated`
- **Corpo:** —
- **Validações:** Consulta estrita; fuso válido; períodos sem dados são informados como tal.
- **Resposta de sucesso:** 200
- **Falhas:** 400 · 404
- **Exemplo de falha:** 400 `{ "erros": [{ "campo": "timeZone", "mensagem": "Fuso horário inválido" }] }`

### GET `/api/plants/:plantId/measurements/sources`

- **Finalidade:** Fontes de medição da usina (vínculos, DEMO etc.).
- **Autenticação:** Cookie de sessão.
- **Permissões:** Qualquer autenticado (escopo por cliente no serviço)
- **Parâmetros:** :plantId (uuid)
- **Corpo:** —
- **Validações:** —
- **Resposta de sucesso:** 200
- **Falhas:** 404
- **Exemplo de falha:** 404

### GET `/api/plants/:plantId/reports`

- **Finalidade:** Relatório (indicadores e série) a partir das medições armazenadas.
- **Autenticação:** Cookie de sessão.
- **Permissões:** Qualquer autenticado (escopo por cliente no serviço)
- **Parâmetros:** mesmos parâmetros da agregação
- **Corpo:** —
- **Validações:** Mesma validação da agregação; escopo por cliente.
- **Resposta de sucesso:** 200
- **Falhas:** 400 · 404
- **Exemplo de falha:** 400

### GET `/api/plants/:plantId/reports/csv`

- **Finalidade:** Exportar o relatório em CSV (células iniciadas por `=+@-` neutralizadas).
- **Autenticação:** Cookie de sessão.
- **Permissões:** Qualquer autenticado (escopo por cliente no serviço)
- **Parâmetros:** mesmos parâmetros
- **Corpo:** —
- **Validações:** Idem.
- **Resposta de sucesso:** 200 `text/csv; charset=utf-8` como anexo
- **Falhas:** 400 · 404
- **Exemplo de falha:** 404

### GET `/api/plants/:plantId/reports/pdf`

- **Finalidade:** Exportar o relatório em PDF.
- **Autenticação:** Cookie de sessão.
- **Permissões:** Qualquer autenticado (escopo por cliente no serviço)
- **Parâmetros:** mesmos parâmetros
- **Corpo:** —
- **Validações:** Idem.
- **Resposta de sucesso:** 200 `application/pdf` como anexo
- **Falhas:** 400 · 404
- **Exemplo de falha:** 404

### GET `/api/alerts`

- **Finalidade:** Listar alarmes.
- **Autenticação:** Cookie de sessão.
- **Permissões:** Qualquer autenticado (escopo por cliente no serviço)
- **Parâmetros:** Consulta: `type`, `plantId`, `status`, `ativos` (true/false), `pagina` (≥1, padrão 1), `porPagina` (1–100, padrão 20)
- **Corpo:** —
- **Validações:** Enums e uuid validados; CLIENT só vê alarmes das próprias usinas.
- **Resposta de sucesso:** 200 — lista paginada
- **Falhas:** 400 · 401
- **Exemplo de falha:** 400

### PATCH `/api/alerts/:id/ack`

- **Finalidade:** Reconhecer o alarme ("estou ciente").
- **Autenticação:** Cookie de sessão. Exige `X-CSRF-Protection: 1`.
- **Permissões:** ADMIN, OPERATOR
- **Parâmetros:** :id (uuid)
- **Corpo:** vazio
- **Validações:** Transição de estado validada no serviço e no banco (trigger).
- **Resposta de sucesso:** 200
- **Falhas:** 404 · 409 estado não permite
- **Exemplo de falha:** 409

### PATCH `/api/alerts/:id/resolve`

- **Finalidade:** Resolver o alarme manualmente.
- **Autenticação:** Cookie de sessão. Exige `X-CSRF-Protection: 1`.
- **Permissões:** ADMIN, OPERATOR
- **Parâmetros:** :id (uuid)
- **Corpo:** `{ "reason" }`
- **Validações:** Motivo 3–500; corpo estrito.
- **Resposta de sucesso:** 200
- **Falhas:** 400 · 404 · 409
- **Exemplo de requisição/resposta:** `{ "reason": "Inversor reiniciado" }`
- **Exemplo de falha:** 400 motivo curto

### GET `/api/alerts/:id/history`

- **Finalidade:** Histórico (imutável) de transições do alarme.
- **Autenticação:** Cookie de sessão.
- **Permissões:** Qualquer autenticado (escopo por cliente no serviço)
- **Parâmetros:** :id (uuid)
- **Corpo:** —
- **Validações:** —
- **Resposta de sucesso:** 200
- **Falhas:** 404
- **Exemplo de falha:** 404

### GET `/api/plants/:plantId/alert-policy`

- **Finalidade:** Ler a política de alarme da usina.
- **Autenticação:** Cookie de sessão.
- **Permissões:** ADMIN
- **Parâmetros:** :plantId (uuid)
- **Corpo:** —
- **Validações:** —
- **Resposta de sucesso:** 200
- **Falhas:** 403 · 404
- **Exemplo de falha:** 403

### PATCH `/api/plants/:plantId/alert-policy`

- **Finalidade:** Alterar a política (minutos sem comunicação etc.).
- **Autenticação:** Cookie de sessão. Exige `X-CSRF-Protection: 1`.
- **Permissões:** ADMIN
- **Parâmetros:** :plantId (uuid)
- **Corpo:** campos da política + `revision`
- **Validações:** Corpo estrito; limites numéricos; revisão.
- **Resposta de sucesso:** 200
- **Falhas:** 400 · 403 · 409
- **Exemplo de falha:** 409

### GET `/api/alerts/notification-settings`

- **Finalidade:** Ler a configuração de notificações por e-mail.
- **Autenticação:** Cookie de sessão.
- **Permissões:** ADMIN
- **Parâmetros:** —
- **Corpo:** —
- **Validações:** —
- **Resposta de sucesso:** 200
- **Falhas:** 403
- **Exemplo de falha:** 403

### PATCH `/api/alerts/notification-settings`

- **Finalidade:** Configurar notificações por e-mail.
- **Autenticação:** Cookie de sessão. Exige `X-CSRF-Protection: 1`.
- **Permissões:** ADMIN
- **Parâmetros:** —
- **Corpo:** `{ "revision", "enabled?", "recipients?", "statuses?" }`
- **Validações:** Até 10 destinatários únicos e válidos; ao ativar exige destinatário; corpo estrito. O envio depende de SMTP e do worker habilitados; DEMO nunca envia.
- **Resposta de sucesso:** 200
- **Falhas:** 400 · 403 · 409
- **Exemplo de requisição/resposta:** `{ "revision": 0, "enabled": true, "recipients": ["equipe@example.test"] }`
- **Exemplo de falha:** 400 `{ "message": "Informe ao menos um destinatário" }`

### GET `/api/alerts/notifications`

- **Finalidade:** Listar entregas de e-mail de alarmes.
- **Autenticação:** Cookie de sessão.
- **Permissões:** ADMIN
- **Parâmetros:** Consulta: `pagina` (≥1, padrão 1), `porPagina` (1–100, padrão 20)
- **Corpo:** —
- **Validações:** —
- **Resposta de sucesso:** 200 — lista paginada
- **Falhas:** 403
- **Exemplo de falha:** 403

### GET `/api/providers`

- **Finalidade:** Listar provedores disponíveis e os campos de credencial de cada um.
- **Autenticação:** Cookie de sessão.
- **Permissões:** ADMIN, OPERATOR
- **Parâmetros:** —
- **Corpo:** —
- **Validações:** —
- **Resposta de sucesso:** 200 — `[{ tipo, nome, campos }]` (hoje: DEMO)
- **Falhas:** 403
- **Exemplo de requisição/resposta:** `[{ "tipo": "DEMO", "nome": "DEMO", "campos": [] }]`
- **Exemplo de falha:** 403

### GET `/api/integrations`

- **Finalidade:** Listar integrações (sem credenciais).
- **Autenticação:** Cookie de sessão.
- **Permissões:** ADMIN, OPERATOR
- **Parâmetros:** —
- **Corpo:** —
- **Validações:** Credenciais nunca saem na resposta.
- **Resposta de sucesso:** 200
- **Falhas:** 403
- **Exemplo de falha:** 403

### POST `/api/integrations`

- **Finalidade:** Criar integração (credenciais criptografadas com AES-256-GCM).
- **Autenticação:** Cookie de sessão. Exige `X-CSRF-Protection: 1`.
- **Permissões:** ADMIN
- **Parâmetros:** —
- **Corpo:** `{ "provider", "name", "credentials" }`
- **Validações:** provider ∈ ProviderType; nome 2–120; credenciais `{texto: texto}`; corpo estrito; o adaptador testa a conexão.
- **Resposta de sucesso:** 201
- **Falhas:** 400 · 403 · 409
- **Exemplo de requisição/resposta:** `{ "provider": "DEMO", "name": "Demonstração", "credentials": {} }`
- **Exemplo de falha:** 400 `{ "message": "Plataforma não suportada" }`

### PATCH `/api/integrations/:id`

- **Finalidade:** Pausar/reativar (`enabled`) ou arquivar (`archive: true`).
- **Autenticação:** Cookie de sessão. Exige `X-CSRF-Protection: 1`.
- **Permissões:** ADMIN
- **Parâmetros:** :id (uuid)
- **Corpo:** `{ "revision", "enabled?", "archive?" }`
- **Validações:** Informe `enabled` ou `archive`; revisão; corpo estrito.
- **Resposta de sucesso:** 200
- **Falhas:** 400 · 404 · 409
- **Exemplo de requisição/resposta:** `{ "revision": 2, "enabled": false }`
- **Exemplo de falha:** 400 `{ "message": "Informe enabled ou archive" }`

### DELETE `/api/integrations/:id`

- **Finalidade:** Excluir integração e as usinas vinculadas **a ela** (cascata atômica, com confirmação no painel).
- **Autenticação:** Cookie de sessão. Exige `X-CSRF-Protection: 1`.
- **Permissões:** ADMIN
- **Parâmetros:** :id (uuid)
- **Corpo:** —
- **Validações:** Usinas manuais e outras integrações não são afetadas.
- **Resposta de sucesso:** 204 sem corpo
- **Falhas:** 404 · 409
- **Exemplo de falha:** 409

### POST `/api/integrations/:id/sync`

- **Finalidade:** Sincronizar agora (coleta, grava medições, avalia alarmes).
- **Autenticação:** Cookie de sessão. Exige `X-CSRF-Protection: 1`.
- **Permissões:** ADMIN, OPERATOR
- **Parâmetros:** :id (uuid)
- **Corpo:** vazio
- **Validações:** Falha do provedor é registrada e não quebra o sistema.
- **Resposta de sucesso:** 200
- **Falhas:** 404 · 409 integração pausada/arquivada
- **Exemplo de falha:** 409

### GET `/api/integrations/:id/discoveries`

- **Finalidade:** Listar usinas descobertas na plataforma (ainda não importadas).
- **Autenticação:** Cookie de sessão.
- **Permissões:** ADMIN, OPERATOR
- **Parâmetros:** :id (uuid)
- **Corpo:** —
- **Validações:** —
- **Resposta de sucesso:** 200
- **Falhas:** 404
- **Exemplo de falha:** 404

### POST `/api/integrations/:id/discoveries/:discoveryId/import`

- **Finalidade:** Importar uma descoberta como usina (cliente responsável obrigatório).
- **Autenticação:** Cookie de sessão. Exige `X-CSRF-Protection: 1`.
- **Permissões:** ADMIN
- **Parâmetros:** :id, :discoveryId (uuid)
- **Corpo:** `{ "revision", "clientId" }`
- **Validações:** Revisão; cliente existente; corpo estrito; sem duplicar.
- **Resposta de sucesso:** 201
- **Falhas:** 400 · 404 · 409
- **Exemplo de requisição/resposta:** `{ "revision": 0, "clientId": "<uuid>" }`
- **Exemplo de falha:** 400 `{ "message": "Selecione um cliente responsável" }`

## Coleção Postman

`docs/postman/SolarSystem.postman_collection.json` e `docs/postman/SolarSystem.postman_environment.json` cobrem login, consulta autenticada, cadastro de cliente e usina, edição, exclusão, validação inválida, acesso não autorizado, registro inexistente, conflito e logout. Variáveis no _environment_ (`baseUrl`, `email`, `senha`); nenhuma credencial real nos arquivos. A coleção não foi executada contra um servidor ao vivo.

## OpenAPI

Não adotado: o projeto usa Zod (não decorators do Nest Swagger), então gerar OpenAPI exigiria uma segunda definição de cada contrato, com duplicidade e manutenção desnecessárias. Esta página e a coleção Postman são a referência.

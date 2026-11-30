# Segurança do SolarSystem

Auditoria defensiva baseada nas categorias do OWASP Top 10 que se aplicam a esta aplicação. **Não se declara conformidade integral com o OWASP**: abaixo, cada ponto diz se foi **verificado por teste automatizado (T)** ou apenas **conferido por leitura do código (L)**. Nenhum teste ofensivo foi feito contra sistemas externos; tudo rodou em PostgreSQL descartável local.

## Modelo de segurança

Defesa em camadas, com as regras críticas **no servidor**: o painel React só esconde botões por conveniência; quem decide é a API.

1. **Autenticação** (guard global): toda rota exige sessão, exceto as marcadas `@Public()` (login, logout, health, recuperação de senha).
2. **Autorização por perfil** (guard global, decorator `@Roles`): `ADMIN`, `OPERATOR`, `CLIENT`.
3. **Escopo por cliente** nos serviços: `CLIENT` só alcança o que pertence ao próprio cliente; o resto responde 404.
4. **Validação Zod** de corpo, parâmetros e consultas antes do serviço.
5. **Banco de dados** como última barreira: restrições `CHECK`, `UNIQUE`, chaves estrangeiras e _triggers_ (veja [BANCO_DE_DADOS.md](BANCO_DE_DADOS.md)).

## Autenticação e sessões

| Ponto                              | Situação                                                                                                                                                 | Evidência                              |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| Hash de senha                      | bcrypt, custo 12                                                                                                                                         | L (`auth.service.ts`, `seed.ts`)       |
| Política de senha                  | mínimo 10 caracteres e máximo 72 bytes (limite do bcrypt)                                                                                                | T (`password.schema`)                  |
| E-mail inexistente vs senha errada | mesma mensagem; o bcrypt roda mesmo sem usuário, para não vazar por tempo                                                                                | T (`auth.service.spec.ts`)             |
| JWT                                | assinado com `JWT_SECRET` obrigatório; validade `JWT_EXPIRES_IN` (padrão 8 h)                                                                            | L (`env.ts`, `auth.module.ts`)         |
| Cookie                             | `HttpOnly`, `SameSite=Strict`, caminho `/api`, `Secure` em produção; o token nunca vai no corpo da resposta nem no `localStorage`                        | T (`app.e2e-spec.ts`)                  |
| Usuário inativo                    | login recusado (T); o guard também consulta o banco em toda requisição, então quem for desativado ou removido perde o acesso na hora (L)                 | T/L                                    |
| **Logout com revogação**           | incrementa `sessionVersion`; token copiado antes recebe 401                                                                                              | T (unitário + E2E com PostgreSQL real) |
| Troca/recuperação de senha         | também incrementam `sessionVersion` (encerram sessões antigas); token de recuperação de uso único e com expiração; resposta não revela se a conta existe | T (`password-postgres.test.cjs`)       |
| Limitação de tentativas            | `LoginRateLimitGuard` em login e recuperação; respostas 429 com `Retry-After`                                                                            | T (`app.e2e-spec.ts`)                  |

**Risco residual do logout:** a versão de sessão é **por usuário**, então sair em um aparelho encerra as sessões em todos os aparelhos. Foi aceito por ser simples, seguro e explicável (alternativa: tabela de sessões/identificador por token, descartada por complexidade).

## Autorização

Matriz completa de rotas × perfis em [API.md](API.md#endpoints-e-permissões). O teste `permissions.e2e-spec.ts` percorre **todos** os métodos HTTP dos controllers com anônimo, ADMIN, OPERATOR e CLIENT e falha se um método novo não estiver na matriz (T).

Pontos específicos:

- **Elevação de privilégio:** um usuário não pode desativar a si mesmo nem remover o próprio perfil de administrador (L, `users.service.ts`); `role` e `clientId` só mudam pelas rotas de ADMIN. Corpos são **estritos**: campos como `passwordHash`, `sessionVersion` ou `role` fora do fluxo autorizado geram 400 (T, `schemas-estritos.spec.ts`).
- **IDOR/BOLA e isolamento entre clientes:** testes com PostgreSQL real em `tenant-isolation.e2e-spec.ts` restringem listas, contagens, detalhes, alertas, equipamentos e série temporal de medições ao dono (T).
- **Relatórios e exportações (CSV e PDF), medições e agregações:** `relatorios-isolamento.e2e-spec.ts` (PostgreSQL real) mostra o dono baixando um CSV e um PDF válidos e **outro cliente**, mesmo com o id da usina e o id da fonte em mãos, recebendo **404** em todas as seis rotas; sem sessão, **401** (T).

## Validação e injeção

- **Mass assignment:** esquemas de corpo usam `strict`/`strictObject`; os serviços montam os dados campo a campo, sem repassar o corpo ao Prisma (T/L).
- **SQL Injection:** acesso via Prisma (parametrizado). As poucas consultas manuais usam _tagged templates_ do Prisma (`$queryRaw\`...\``), que parametrizam valores; nenhuma entrada externa é concatenada em SQL (L).
- **XSS:** o painel React escapa o que renderiza; não há `innerHTML` nem `dangerouslySetInnerHTML` (L). O popup do mapa é construído por componentes, não por HTML concatenado (L).
- **Exportações:** o CSV neutraliza células iniciadas por `=`, `+`, `@`, `-` (L, `report-renderer.ts`). O PDF é gerado pelo `pdfkit` apenas com **texto** (sem interpretar HTML, scripts ou links vindos dos dados), a partir de dados já filtrados por escopo, e avisa "CONTÉM DADOS SIMULADOS (DEMO)" quando for o caso; o nome do arquivo baixado vem de um valor fixo (`day`/`month`/`year`), nunca de entrada livre (L, e o formato `%PDF` é conferido em T).
- **Parâmetros de consulta:** as consultas de medições, relatórios e inversores são **estritas** (chave desconhecida → 400). As demais listagens (usinas, clientes, usuários, alarmes) **ignoram** chaves extras sem qualquer efeito; foi uma decisão consciente (tolerar parâmetros extras de navegador/proxy) e os valores conhecidos são validados (enums, uuid, paginação com teto de 100) (T).
- **Tamanho de entrada:** corpo JSON acima do limite recebe 413; campos têm comprimento máximo no Zod (T).

## CSRF, CORS e cabeçalhos

- **CSRF:** toda requisição que altera estado exige `X-CSRF-Protection: 1`, e `Origin` (quando presente) igual a `WEB_ORIGIN` (T).
- **CORS:** origem **exata** (`WEB_ORIGIN`), `credentials: true`, métodos e cabeçalhos explícitos. Nada de `*` (T/L).
- **Cabeçalhos da API:** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`; em produção, exige HTTPS (403 se não for) e envia HSTS (T).
- **CSP:** **ainda não aplicada**. Recomendação para o proxy de produção: `default-src 'self'; img-src 'self' data: https://tile.openstreetmap.org; font-src 'self' https://fonts.gstatic.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; connect-src 'self'; script-src 'self' 'sha256-<hash do script de tema do index.html>'; frame-ancestors 'none'`. O script de tema inline do `index.html` precisa do hash (ou ser movido a um arquivo) para não exigir `'unsafe-inline'`.

## Proteção de informações

- `.env` e `.env.*` estão no `.gitignore`; só `apps/api/.env.example` é versionado, com valores vazios ou fictícios (L).
- **Histórico do Git:** varredura por padrões de `JWT_SECRET`, `INTEGRATION_CREDENTIALS_KEY`, `SEED_ADMIN_PASSWORD`, `SMTP_URL`, `DATABASE_URL` com valor e por URLs `postgresql://usuário:senha@`, excluindo `.md` e `.env.example`: **nenhum achado**, e nenhum arquivo `.env` já foi versionado. Não é uma auditoria exaustiva de todos os tipos de segredo.
- **Credenciais de integrações:** criptografadas com **AES-256-GCM** (`INTEGRATION_CREDENTIALS_KEY`, 32 bytes) e uma restrição `CHECK` no banco impede gravar credencial em texto puro (T, `credential-migration-postgres.test.cjs`).
- **Erros e logs:** respostas de erro interno não trazem pilha nem detalhes do banco, só `requestId` (T/L). As credenciais não são registradas em log.
- **Dados de demonstração:** somente fictícios; o seed demonstrativo é bloqueado em produção e exige confirmação explícita ([INSTALACAO.md](INSTALACAO.md#ambiente-demonstrativo)).

## Auditoria

Gatilhos no PostgreSQL registram em `security_audit_events` as mudanças em `users`, `clients`, `integrations`, `inverters` e `alerts`, com o ator da operação (variável `solarsystem.actor_id` definida na transação). Usinas têm trilha própria (`plant_audit_events`), preservada mesmo após a exclusão da usina (T).

## Dependências

`npm audit --omit=dev`: **0 vulnerabilidades**. `npm audit`: 19 moderadas **somente em ferramentas de desenvolvimento** (Jest/Nest CLI → glob/minimatch). A correção sugerida (`npm audit fix --force`) exige atualização principal do Nest CLI; não foi aplicada por risco de regressão. Decisão: manter, e reavaliar quando houver versão compatível.

## Riscos residuais e recomendações para produção

1. Aplicar CSP e demais cabeçalhos no proxy reverso (item acima).
2. Servir painel e API na **mesma origem HTTPS**, com `TRUSTED_PROXY_IPS` correto para a limitação por IP.
3. Não há limitação geral de requisições fora das rotas de autenticação; em produção, adicionar no proxy.
4. Logout derruba todas as sessões do usuário (decisão acima).
5. Rotacionar `JWT_SECRET` e `INTEGRATION_CREDENTIALS_KEY` se houver qualquer suspeita de exposição (o script `db:encrypt-integration-credentials` converte credenciais em texto puro; **não** há rotina pronta de rotação da chave — trocá-la exigiria recriptografar manualmente).
6. Fazer backup do banco antes de qualquer migration ([BANCO_DE_DADOS.md](BANCO_DE_DADOS.md)).

# Testes e homologação

Registro **real** dos testes desta etapa. Nada aqui foi estimado: os números vêm das execuções de 30/11/2026. Quando algo não foi testado, está escrito.

## Estratégia

| Nível                       | Ferramenta                             | O que garante                                                                                                                                   |
| --------------------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Unidade                     | Jest                                   | Regras de negócio, validações (Zod), autenticação, cálculos, alarmes, criptografia, catálogo de inversores                                      |
| Integração HTTP (mock)      | Jest + Supertest                       | Guards, CSRF, CORS, cookies e a **matriz completa de permissões** (anônimo, ADMIN, OPERATOR, CLIENT)                                            |
| **E2E com PostgreSQL real** | Jest + Supertest + cluster descartável | Persistência, migrations, restrições, transações/rollback, isolamento entre clientes, exclusões, concorrência, recuperação de senha, seeds demo |
| Banco (SQL)                 | node:test + PGlite                     | Migrations do zero, constraints e triggers                                                                                                      |
| Interface                   | Playwright + axe-core                  | Fluxos no navegador, responsividade, acessibilidade, erros de JavaScript, perfis, tema claro/escuro                                             |

Testes com Prisma simulado **não substituem** os com PostgreSQL real; os dois são executados.

## Ambiente

Windows 11, Node 26.13.1, npm 11.20.0, Edge (`BROWSER_CHANNEL=msedge`). O PostgreSQL dos testes reais é **descartável**: `apps/api/test/run-plant-deletion-postgres.cjs` sobe um cluster temporário em porta local, aplica todas as migrations, roda as suítes e o descarta. O banco principal nunca é usado.

## Comandos e resultados (30/11/2026)

| Comando                                              | Resultado                                                               |
| ---------------------------------------------------- | ----------------------------------------------------------------------- |
| `npm run check` (Prettier + TypeScript + ESLint)     | Aprovado                                                                |
| `npm run test:api` (unitários da API)                | **370 aprovados**, 0 reprovados, 0 ignorados (35 suítes)                |
| `npm run test:e2e` (HTTP, Prisma simulado)           | **126 aprovados**, 0 reprovados, **110 ignorados**                      |
| `node apps/api/test/run-plant-deletion-postgres.cjs` | **110 aprovados**, 0 reprovados, 0 ignorados (11 suítes)                |
| `npm run test:sql`                                   | **11 aprovados**, 0 reprovados                                          |
| `npm run test:painel`                                | **85 aprovados**, 0 reprovados, 0 ignorados                             |
| `npm run build`                                      | API e painel compilam                                                   |
| `npm audit --omit=dev`                               | 0 vulnerabilidades                                                      |
| `npm audit`                                          | 19 **moderadas**, só em ferramentas de desenvolvimento (não corrigidas) |

**Por que 110 ignorados no `test:e2e`:** são as suítes que exigem PostgreSQL real e a variável do banco descartável. Sem ela são ignoradas de propósito (para não tocar em banco nenhum). Elas **rodam e passam** no comando do script descartável (linha acima): o total é complementar, não uma falha.

## Instalação limpa (validação parcial)

Para o `npm ci` pedido na missão sem destruir o `node_modules` de trabalho, copiei a árvore do projeto (arquivos versionados + novos, sem `node_modules`) para uma **pasta temporária** e executei lá:

| Comando             | Resultado                                                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm ci`            | Aprovado: 905 pacotes em 33 s; o Prisma Client foi gerado (postinstall da API); 19 vulnerabilidades moderadas de desenvolvimento (já conhecidas) |
| `npm run typecheck` | Aprovado (API e painel)                                                                                                                          |
| `npm run build`     | Aprovado (API e painel)                                                                                                                          |

Aviso do npm 11.20: "5 packages have install scripts not yet covered by allowScripts" (Prisma, esbuild, @parcel/watcher). É informativo; a instalação e o build funcionaram. **Limite:** foi a mesma máquina (Windows 11), com o mesmo Node; **não** foi uma instalação em outro computador nem no Windows 10, e não incluiu criar o banco/usuário do zero (isso foi coberto pelo cluster descartável dos testes). Falta confirmar em outra máquina seguindo [INSTALACAO.md](INSTALACAO.md).

## Homologação funcional por módulo (seção 8 da missão)

Cada funcionalidade essencial e as suítes que a exercitam. "Real" = PostgreSQL descartável.

| Módulo / funcionalidade                                                 | Evidência automatizada                                                                                                                                        |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Autenticação: login, credenciais inválidas, inativo                     | `app.e2e-spec.ts`, `auth.service.spec.ts`, `auth.test.cjs` (painel)                                                                                           |
| Logout com revogação, sessão expirada, proteção de rotas                | `plants-cadastro.e2e-spec.ts` (real), `permissions.e2e-spec.ts`, `auth.test.cjs` (reautentica na rota anterior)                                               |
| Alteração e recuperação de senha                                        | `password-postgres.test.cjs` (real: token de uso único, expiração, invalida sessões), `app.e2e-spec.ts`                                                       |
| Usuários: cadastro, edição, ativar/desativar, exclusão, perfis          | `users.service.spec.ts`, `users.schemas.spec.ts`, `schemas-estritos.spec.ts`, `tenant-isolation.e2e-spec.ts` (real, exclusão), `permissions.e2e-spec.ts`      |
| Clientes: cadastro com conta, duplicidade, edição, exclusão             | `clients.service.spec.ts`, `tenant-isolation.e2e-spec.ts` (real: duplicidade concorrente, rollback, exclusão em cascata)                                      |
| Usinas: cadastro validado, CEP, edição, exclusão, busca/filtros, mapa   | `plants-cadastro.e2e-spec.ts`, `plants-map.e2e-spec.ts`, `plant-deletion` (real), `plants-validacao.spec.ts`, `cadastro-usina.test.cjs`, `interface.test.cjs` |
| Inversores: catálogo, edição, arquivamento, cadastro na usina           | `inverters.spec.ts`, `tenant-isolation` (real), `validacao-inversor.test.cjs`, `cadastro-usina.test.cjs`, `paginas.test.cjs`                                  |
| Integrações: criar, sincronizar, pausar, arquivar, excluir, descobertas | `integrations.service.spec.ts`, `sync.scheduler.spec.ts`, `integration-deletion.e2e-spec.ts` (real), `catalogo.test.cjs`                                      |
| DEMO: ativar, histórico simulado, idempotência                          | `demo-plants.e2e-spec.ts`, `demo-coordinates.e2e-spec.ts`, `seed-demo-dados.e2e-spec.ts` (real), `demo.adapter.spec.ts`                                       |
| Alarmes: regras, ciclo de vida, reconhecimento, resolução, histórico    | `alert-rules.spec.ts`, `alert-lifecycle.spec.ts`, `alerts.service.spec.ts`, `alerts-reports.test.cjs` (triggers), `seed-demo-dados` (regra real abre alarme)  |
| Notificações por e-mail                                                 | `alert-notifications.spec.ts`, `alert-configuration.spec.ts` (envio depende de SMTP; DEMO não envia)                                                          |
| Relatórios: períodos, indicadores, CSV, PDF, isolamento                 | `reports.spec.ts`, `measurements.spec.ts`, `relatorios-isolamento.e2e-spec.ts` (real: CSV/PDF válidos para o dono e 404 para outro cliente)                   |
| Visão geral: indicadores, ausência ≠ zero, mapa                         | `mapa.test.cjs`, `interface.test.cjs`, `paginas.test.cjs`                                                                                                     |
| Perfis ADMIN / OPERATOR / CLIENT                                        | `permissions.e2e-spec.ts` (61 casos), `tenant-isolation.e2e-spec.ts`, `paginas.test.cjs` (perfis no painel), `interface.test.cjs` (CLIENT)                    |

**Estados da interface (seção 11):** carregamento e operação em andamento com bloqueio de envio duplicado (`carregamento.test.cjs`); sucesso e erro de API por campo (`cadastro-usina.test.cjs`); lista vazia (`interface.test.cjs`, `carregamento.test.cjs`); **falha de conexão** e **registro inexistente (404)** (`interface.test.cjs` e `carregamento.test.cjs`); sessão expirada (`auth.test.cjs`, 401 → login → volta à rota); acesso negado (`paginas.test.cjs`, "Acesso restrito"); validação inválida (`cadastro-usina.test.cjs`); conflito 409 (`carregamento.test.cjs`).

## Cenários obrigatórios — cobertura

| Cenário                      | Cobertura automatizada                                                                                                                                                                                                               | Observação                                                                                                                                                       |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Fluxo principal           | Em partes: login, cliente, usina, inversor, consulta, edição, persistência (`persistencia`, `plants-cadastro`, painel); DEMO, medições, alarme e relatório (`seed-demo-dados`, `relatorios-isolamento`); exclusão (`plant-deletion`) | Não há **um único** teste de ponta a ponta no navegador contra API e banco reais; o painel é testado com API simulada e a API com PostgreSQL real, separadamente |
| 2. Validação                 | Front-end, API (400 com campo exato) e banco (CHECK; nada gravado quando recusado)                                                                                                                                                   | Atendido                                                                                                                                                         |
| 3. Segurança                 | Matriz de permissões, isolamento entre clientes, logout com revogação, rotas protegidas após sair, CSV/PDF isolados                                                                                                                  | Atendido                                                                                                                                                         |
| 4. Integridade               | Duplicidade (e-mail, CPF/CNPJ, série), relacionamento inválido, exclusão com dependências preservando terceiros, rollback                                                                                                            | Atendido                                                                                                                                                         |
| 5. Responsividade            | `interface.test.cjs` percorre **1920, 1366, 1024, 768, 390 e 360 px** nas telas principais (sem rolagem horizontal) e roda axe na lista de usinas em cada largura; `paginas.test.cjs` cobre 1366, 683, 390 e 320 px                  | Sobreposição/corte visual **não** são detectados automaticamente (só rolagem horizontal e axe)                                                                   |
| 6. Comunicação entre camadas | Os testes do painel verificam método, rota e corpo das requisições e a atualização da tela; a API grava no banco (`persistencia`)                                                                                                    | A demonstração com o DevTools é manual (roteiro de apresentação)                                                                                                 |

## Persistência (requisito 13)

`persistencia.e2e-spec.ts`: cadastro via API → consulta via API → consulta direta no banco → **encerramento da aplicação e criação de outra sobre o mesmo banco** → o mesmo cookie continua válido → nova autenticação → nova consulta. Passa. **Não** testa o "atualizar a página" do navegador (isso é cliente; o painel relê do servidor em cada tela).

## Problemas encontrados e corrigidos nesta missão

| Problema                                                                                  | Como foi identificado                         | Correção e teste                                                                                               |
| ----------------------------------------------------------------------------------------- | --------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Logout não revogava o token                                                               | Leitura do controller de autenticação         | Revogação por `sessionVersion`; testes unitários, E2E e **PostgreSQL real**                                    |
| Corpos de requisição aceitavam campos desconhecidos em silêncio (inclui criar integração) | Auditoria dos esquemas Zod                    | `strict`/`strictObject` + `schemas-estritos.spec.ts`                                                           |
| Inversores livres (modelo em texto) e como módulo à parte                                 | Decisão da equipe (PDF) + leitura do código   | Catálogo no servidor; gestão na usina (detalhes **e cadastro**); validação no front **e** no back              |
| `plants_postal_code_check` rejeitou o seed com CEP formatado                              | O teste do seed no PostgreSQL real falhou     | Seed usa CEP só com dígitos; o CHECK do banco **provou** sua utilidade                                         |
| Rota nova (`/inverter-catalog`) fora da matriz de permissões                              | Revisão ao incluir o controller               | Adicionada à matriz                                                                                            |
| **Rolagem horizontal da lista de usinas em 1024 e 768 px**                                | O novo teste de larguras falhou (achado real) | Itens da grade do catálogo passam a poder encolher (`min-width: 0`); a tabela rola dentro do cartão            |
| Isolamento de CSV/PDF sem teste                                                           | Revisão de segurança                          | `relatorios-isolamento.e2e-spec.ts` (PostgreSQL real)                                                          |
| Dúvida sobre o custo de `listarTudo()`                                                    | Item 18 da missão                             | Medição com 500 usinas: ~150 ms; nenhuma otimização necessária neste porte (`desempenho-listagem.e2e-spec.ts`) |
| CSS morto (`.estado-carregando`)                                                          | Varredura de classes CSS sem uso              | Removido                                                                                                       |

Varredura de código morto: `tsc --noUnusedLocals --noUnusedParameters` na API e no painel **sem achados**; a única classe CSS sem uso era a removida (`mapa-grupo-m/g` são montadas dinamicamente).

## Limitações da homologação

- Instalação limpa só na mesma máquina (ver acima); não houve Windows 10 nem segundo computador.
- Desempenho: houve **uma medição** (500 usinas: `listarTudo()` ~150 ms e mapa ~25 ms no servidor, ver [ARQUITETURA.md](ARQUITETURA.md#decisões-e-limites)), mas **não** um teste de carga, nem com medições/alarmes, nem no navegador. A coleta sequencial de integrações não foi medida.
- Acessibilidade: verificação **automatizada** (axe-core) em telas principais, nos dois temas e em seis larguras na lista de usinas; **não** houve auditoria manual com leitor de tela, então não se declara conformidade WCAG.
- Sobreposição e corte de conteúdo em larguras pequenas não têm verificação automática (só rolagem horizontal).
- A restauração de backup não foi exercitada.
- A coleção Postman e os exemplos do `API.md` não foram executados contra um servidor ao vivo; o comando `db:seed:demo:dados` foi testado como função contra uma API real em teste, mas **não** como comando de terminal com a API de desenvolvimento ligada.
- Revisão de segurança de SQL e XSS foi por leitura de código, sem varredura dinâmica.

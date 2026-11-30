# SolarSystem

Plataforma web centralizada para **gerenciar e monitorar usinas fotovoltaicas**: clientes, usinas, equipamentos (inversores), medições, alarmes e relatórios em um único ambiente.

Projeto acadêmico de Análise e Desenvolvimento de Sistemas (4º período), desenvolvido por **Atos** e **Bryan**. Repositório: <https://github.com/MatheusBryan31/SolarSystem>.

> **Telemetria simulada.** O único provedor de dados implementado é o **DEMO**, que _gera medições simuladas_. Elas passam pelo back-end, são gravadas no PostgreSQL e alimentam alarmes e relatórios reais, mas **não vêm de fabricantes reais**. A interface identifica essas usinas como "DEMO". Integrações com fabricantes (Sungrow, Growatt, Huawei etc.) são evolução futura.

## Problema e objetivo

Equipes que cuidam de usinas solares costumam espalhar clientes, equipamentos, leituras e alarmes entre planilhas e portais de fabricantes. O SolarSystem reúne tudo isso, com controle de acesso por perfil e isolamento entre clientes, para consultar o estado das usinas, tratar alarmes e emitir relatórios.

**Público-alvo:** equipes técnicas e administrativas de empresas de energia solar (perfis `ADMIN` e `OPERATOR`) e os clientes donos das usinas (perfil `CLIENT`, que enxerga só o que é seu).

## Funcionalidades

- **Autenticação:** login por e-mail e senha, sessão em cookie `HttpOnly`, logout com revogação imediata do token, troca e recuperação de senha, limite de tentativas.
- **Perfis:** `ADMIN`, `OPERATOR` e `CLIENT`, com regras aplicadas no servidor.
- **Clientes e usuários:** cadastro, edição, ativação, exclusão segura e vínculo entre conta de acesso e cliente.
- **Usinas:** cadastro com validação rigorosa (CEP verificado, coordenadas, tipo de instalação Telhado/Solo), busca, filtros por status e cliente, detalhes, edição com controle de concorrência e exclusão definitiva com confirmação.
- **Inversores:** equipamentos da usina, gerenciados nos detalhes dela, com **catálogo de três modelos** validado no servidor (modelos definitivos ainda pendentes, ver [Limitações](#limitações-do-mvp)).
- **Integrações:** cadastro, sincronização, pausa, arquivamento e exclusão; provedor DEMO.
- **Alarmes:** regras avaliadas no servidor, reconhecimento, resolução e histórico.
- **Relatórios:** por período e usina, gráficos, exportação CSV e PDF, a partir de medições armazenadas.
- **Visão geral:** indicadores, ranking de geração, mapa de usinas, status e alertas.
- **Interface:** tema claro/escuro, menu lateral recolhível, responsiva, com verificações de acessibilidade automatizadas.

## Stack

TypeScript, Node.js 26, NestJS 11 + Express, React 19 + Vite, PostgreSQL + Prisma ORM, Zod, JWT, bcrypt, npm Workspaces, Jest, Supertest, Playwright, axe-core, ESLint e Prettier.

## Arquitetura resumida

```text
Navegador → apps/painel (React) ──/api──▶ apps/api (NestJS) → Prisma → PostgreSQL
                                                          → adaptador DEMO (telemetria simulada)
                                                          → sincronização e regras de alarmes
```

A API segue módulos NestJS (controllers, services, guards, pipes Zod, adaptadores de provedores). O painel consome a API por cookie de sessão e cabeçalho anti-CSRF. Detalhes em [docs/NUCLEO_API.md](docs/NUCLEO_API.md) e nos [ADRs](docs/adr).

```text
apps/
  api/      API NestJS, schema Prisma, migrations SQL e testes
  painel/   Painel React (interface oficial) e testes de navegador
docs/       documentação técnica e registros históricos (ADRs)
```

> O antigo protótipo HTML (`apps/web`) foi **descontinuado** e removido da árvore de trabalho: todos os seus fluxos existem no painel React, agora com API e banco reais. O histórico dele permanece no Git.

## Pré-requisitos

Node.js **26.13.1** (veja `.nvmrc`), npm 11, PostgreSQL local e Edge ou Chromium para os testes de navegador. Passo a passo completo, inclusive criação do banco e do usuário, em [docs/INSTALACAO.md](docs/INSTALACAO.md).

## Instalação e execução resumidas

```powershell
npm ci
Copy-Item apps/api/.env.example apps/api/.env   # preencha DATABASE_URL, JWT_SECRET e INTEGRATION_CREDENTIALS_KEY
npm run db:deploy -w apps/api                   # aplica as migrations
npm run db:seed -w apps/api                     # cria o primeiro administrador (SEED_ADMIN_*)
# Demonstração (opcional, dados fictícios; veja docs/INSTALACAO.md#ambiente-demonstrativo):
#   db:seed:demo -w apps/api  e, com a API ligada, db:seed:demo:dados -w apps/api -- --alarme
npm run dev                                     # API em :3333 e painel em :5173
```

Acesse <http://localhost:5173>. O `.env` real nunca deve ser versionado.

## Testes e verificações

| Comando                                              | O que faz                                                                    |
| ---------------------------------------------------- | ---------------------------------------------------------------------------- |
| `npm run check`                                      | Prettier, TypeScript e ESLint                                                |
| `npm run test:api`                                   | Testes unitários da API                                                      |
| `npm run test:e2e`                                   | E2E HTTP com Prisma simulado (suítes com PostgreSQL ficam ignoradas sem DB)  |
| `node apps/api/test/run-plant-deletion-postgres.cjs` | Sobe um PostgreSQL **descartável**, aplica as migrations e roda os E2E reais |
| `npm run test:sql`                                   | Testes de migrations/constraints em PGlite                                   |
| `npm run test:painel`                                | Testes de navegador (Playwright + axe); use `BROWSER_CHANNEL=msedge`         |
| `npm run build`                                      | Compila API e painel                                                         |

Nenhum teste usa o banco principal. Resultados reais e limitações da homologação estão em [docs/AUDITORIA_FINAL.md](docs/AUDITORIA_FINAL.md).

## Documentação

[Instalação](docs/INSTALACAO.md) · [Documentação do sistema](docs/DOCUMENTACAO_SISTEMA.md) · [Arquitetura](docs/ARQUITETURA.md) · [API](docs/API.md) e [coleção Postman](docs/postman) · [Banco de dados](docs/BANCO_DE_DADOS.md) · [Segurança](docs/SEGURANCA.md) · [Testes e homologação](docs/TESTES_HOMOLOGACAO.md) · [Manual do usuário](docs/MANUAL_USUARIO.md) · [Matriz de critérios do professor](docs/MATRIZ_CRITERIOS_PROFESSOR.md) · [Auditoria final](docs/AUDITORIA_FINAL.md) · [Roteiro de apresentação](docs/APRESENTACAO.md) · [Material de estudo](docs/estudo/README.md) · [ADRs](docs/adr). Os demais arquivos de `docs/` (modelagem, alarmes, painel operacional etc.) são registros históricos de etapas anteriores e podem citar o protótipo HTML já removido.

## Limitações do MVP

- Telemetria **simulada** (provedor DEMO); sem integração com fabricantes reais.
- O catálogo de inversores tem três modelos **demonstrativos**: os modelos definitivos dependem de definição da equipe (`apps/api/src/inverters/inverter-catalog.ts`).
- O logout revoga todas as sessões do usuário (versão de sessão por usuário), não só a do aparelho atual.
- E-mails de recuperação de senha e de alarmes exigem SMTP configurado; sem ele ficam desabilitados.
- O mapa usa tiles do OpenStreetMap e depende de internet; sem ela, o restante do painel continua funcionando.
- `npm audit` aponta 19 vulnerabilidades _moderadas_ apenas na cadeia de **desenvolvimento** (Jest/Nest CLI, glob/minimatch); `npm audit --omit=dev` retorna zero. A correção automática exige atualização principal do Nest CLI e está pendente de avaliação.

## Autoria

Desenvolvido por Atos e Bryan — Análise e Desenvolvimento de Sistemas, 4º período.

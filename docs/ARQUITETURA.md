# Arquitetura

## Tecnologias e por quê

| Escolha                          | Justificativa                                                                                                                          |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript (ponta a ponta)       | Erros pegos na compilação e uma só linguagem para a dupla.                                                                             |
| NestJS + Express                 | Estrutura em módulos, injeção de dependência e _guards/pipes_ prontos: impõe organização e facilita testar cada camada isolada.        |
| React + Vite                     | Painel interativo por componentes; o Vite dá _build_ e servidor de desenvolvimento rápidos, com proxy para a API.                      |
| PostgreSQL + Prisma              | Integridade relacional forte (CHECK, triggers, transações) + tipos gerados e consultas parametrizadas.                                 |
| Zod                              | Um esquema valida a entrada **e** gera o tipo TypeScript; o formulário de usinas do painel espelha as regras para dar feedback rápido. |
| JWT em cookie `HttpOnly`         | O JavaScript da página nunca lê o token (reduz o impacto de XSS); o servidor ainda confere a versão da sessão no banco.                |
| Jest/Supertest, Playwright + axe | Testes de unidade/HTTP na API; navegador real e acessibilidade automatizada no painel.                                                 |

## Monorepo (npm workspaces)

`apps/api` e `apps/painel` num único repositório: um `npm ci`, scripts na raiz (`npm run dev`, `check`, `build`) e uma só história de versões. Motivos: dois integrantes, mudança de contrato da API e da tela no mesmo commit, e configuração compartilhada (Prettier, `.nvmrc`). Detalhe em [ADR 0001](adr/0001-monorepo-com-npm-workspaces.md). API e painel são **aplicações independentes** (cada uma com `package.json` e `tsconfig` próprios); só se falam por HTTP.

```text
apps/
  api/
    prisma/            schema, migrations SQL, seeds
    src/
      auth/            login, sessão, guards, recuperação de senha
      users/ clients/  contas e clientes
      plants/          usinas (cadastro, vínculos, mapa, exclusão)
      inverters/       equipamentos + catálogo de modelos
      integrations/    contas em provedores, sincronização, DEMO
      providers/       porta (contrato) e adaptadores
      measurements/    gravação e agregação de medições
      alerts/          regras, ciclo de vida, notificações
      reports/         CSV e PDF
      common/ config/  filtro de erros, pipes, env, HTTP
    test/              E2E (HTTP e PostgreSQL real)
  painel/
    src/paginas/       telas;  src/componentes/ peças reutilizáveis
    src/api.ts auth.tsx tema.tsx   cliente HTTP, sessão, tema
    tests/             Playwright + axe
```

## Camadas da API

```mermaid
flowchart LR
  R[Requisição HTTP] --> M[Middlewares: CORS, CSRF, cabeçalhos, correlação]
  M --> G1[AuthGuard: sessão]
  G1 --> G2[RolesGuard: perfil]
  G2 --> P[ZodValidationPipe]
  P --> C[Controller]
  C --> S[Service: regras de negócio]
  S --> DB[(PostgreSQL via Prisma)]
  S --> A[Adaptador de provedor]
  C --> F[ApiExceptionFilter: resposta de erro padronizada]
```

- **Controller:** só roteia, aplica `@Roles`, valida entrada (pipe) e delega. Sem regra de negócio.
- **Service:** regras (escopo por cliente, limites, concorrência, transações). É quem fala com o Prisma.
- **Guards:** `AuthGuard` (cookie → JWT → usuário ativo e versão de sessão no banco) e `RolesGuard` (`@Roles`), registrados como globais: **negar por padrão**.
- **Pipes/Schemas:** esquemas Zod por módulo (`*.schemas.ts`); respostas 400 com `erros: [{ campo, mensagem }]`.
- **Filtro de exceções:** uniformiza as respostas; erro inesperado vira "Não foi possível concluir a requisição" + `requestId`, sem detalhes internos.

## Fluxo de uma requisição (exemplo: cadastrar usina)

1. O formulário do painel valida (espelho das regras) e chama `POST /api/plants` com cookie e `X-CSRF-Protection`.
2. Middlewares conferem origem/CSRF e anexam um identificador de correlação.
3. `AuthGuard` valida o cookie e consulta o usuário; `RolesGuard` exige ADMIN/OPERATOR.
4. `ZodValidationPipe` valida o corpo (campos obrigatórios, tipo de instalação, coordenadas, CEP).
5. `PlantsService` confere o CEP no serviço externo, abre **uma transação**, cria a usina e a auditoria; o banco ainda aplica seus `CHECK`.
6. A resposta 201 volta ao painel, que abre os detalhes e relê do servidor (a tela mostra o que o banco gravou).

## Comunicação painel ↔ API

O painel chama `/api` (proxy do Vite em desenvolvimento; mesma origem em produção). `src/api.ts` centraliza o `fetch`: envia cookies, inclui o cabeçalho CSRF nas escritas, converte erros em `ErroDaApi` (com os erros por campo) e trata 401 limpando a sessão. A sessão é consultada em `/auth/me` ao abrir o painel.

## Autenticação, autorização, validação e persistência

Detalhados em [SEGURANCA.md](SEGURANCA.md), [API.md](API.md) e [BANCO_DE_DADOS.md](BANCO_DE_DADOS.md).

## Adaptadores de provedores e sincronização

`providers/provider.types.ts` define a **porta** (contrato que todo provedor cumpre: credenciais, listar usinas, ler telemetria). `ProviderRegistry` escolhe o adaptador pelo tipo. Hoje existe **um** adaptador, `DEMO`, que **simula** telemetria (curva solar, por data e localização) e marca as medições como simuladas. Para integrar um fabricante real, basta um novo adaptador que cumpra a porta; banco, alarmes, relatórios e interface não mudam.

A **sincronização** (`sync.scheduler.ts`, a cada `SYNC_INTERVAL_MIN` minutos; 0 desliga) pede leituras ao adaptador, grava em `measurements` (`measurement-writer.ts`, evitando duplicidade) e aciona a avaliação de alarmes. Falhas de um provedor são registradas e não derrubam os demais. Limite conhecido: a coleta percorre as integrações **em sequência** (simples e previsível; suficiente para o porte do MVP).

## Alarmes

`alert-rules.ts` avalia regras sobre as medições; `alerts.service.ts` controla o ciclo (aberto → reconhecido → resolvido), protegido por _trigger_ no banco; `alert-notifications.ts` envia e-mail só se SMTP e o _worker_ estiverem habilitados (o DEMO nunca envia notificações reais).

## Padrões de projeto efetivamente usados

| Padrão                                       | Onde está                                                                                  |
| -------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Injeção de dependência                       | Todos os módulos Nest (`constructor(private readonly ...)`).                               |
| Ports & Adapters (Adapter)                   | `providers/provider.types.ts` (porta) e `providers/demo/demo.adapter.ts` (adaptador).      |
| Registry                                     | `providers/provider-registry.ts` escolhe o adaptador por tipo.                             |
| Chain of Responsibility (middlewares/guards) | CORS → CSRF → `AuthGuard` → `RolesGuard` → pipe: cada elo pode barrar a requisição.        |
| Transaction Script / Unit of Work            | `catalogTransaction` e `transacaoComAuditoria`: a operação de negócio roda numa transação. |
| Optimistic Locking                           | Coluna `revision` em usinas, inversores e integrações.                                     |
| Catálogo central (tabela de consulta)        | `inverters/inverter-catalog.ts`, consultado pelo servidor e exposto ao painel.             |

Não usamos (e não alegamos) _Repository_ formal, CQRS ou eventos: o serviço fala direto com o Prisma, que já faz o papel de camada de persistência.

## Decisões e limites

Veja os [ADRs](adr) (monorepo, arquitetura do back-end) e as limitações no [README](../README.md#limitações-do-mvp). Limites conhecidos de desempenho: `listarTudo()` do painel percorre **todas** as páginas (100 por requisição) e a Visão Geral o usa para usinas e alarmes, recalculando os indicadores no navegador a cada minuto, então o custo cresce com o número de usinas (**Medido** em 30/11/2026 (`desempenho-listagem.e2e-spec.ts`, PostgreSQL local descartável, 500 usinas, sem medições): percorrer todas as páginas de `/plants` (o que o `listarTudo()` faz, 5 requisições de 100) levou **~150 ms** no servidor e o `/plants/map` **~25 ms**. Limite da medição: é tempo de API na mesma máquina, **sem** rede, **sem** medições/alarmes associados e **sem** o custo de renderizar no navegador; por isso não se justifica nenhuma otimização (cache, paginação no servidor dos indicadores) neste porte.); a coleta de integrações é sequencial; para o volume do MVP é adequado, e cache/filas **não** foram adicionados por falta de evidência de necessidade.

# Material de estudo para Atos e Bryan

Material didático **baseado no código real** do SolarSystem. Cada tema responde: o que é, por que existe, por que foi usado, onde está, como funciona, como se relaciona, exemplo do código, possíveis perguntas do professor e respostas. Quando algo é simplificação, está marcado como **(simplificado)**.

## Situação (honesta)

| #     | Tema                                                  | Arquivo                                                                                                  | Estado                               |
| ----- | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| 1     | Visão geral do sistema                                | [01-visao-geral.md](01-visao-geral.md)                                                                   | Escrito                              |
| 6     | PostgreSQL                                            | [04-banco-prisma-transacoes.md](04-banco-prisma-transacoes.md)                                           | Escrito                              |
| 7     | Prisma                                                | idem                                                                                                     | Escrito                              |
| 8     | Zod                                                   | [05-validacao-zod-http.md](05-validacao-zod-http.md)                                                     | Escrito                              |
| 9–10  | APIs REST, métodos e códigos HTTP                     | idem                                                                                                     | Escrito                              |
| 11    | Autenticação e JWT                                    | [02-autenticacao-jwt-cookies.md](02-autenticacao-jwt-cookies.md)                                         | Escrito                              |
| 12    | Cookies e sessões                                     | idem                                                                                                     | Escrito                              |
| 13    | Autorização e RBAC                                    | [03-autorizacao-rbac.md](03-autorizacao-rbac.md)                                                         | Escrito                              |
| 14    | Criptografia e hash                                   | 02 (bcrypt) e [SEGURANCA.md](../SEGURANCA.md) (AES-256-GCM)                                              | Parcial                              |
| 15–17 | Migrations, relacionamentos, transações               | 04                                                                                                       | Escrito                              |
| 21    | Testes automatizados                                  | [06-testes.md](06-testes.md)                                                                             | Escrito                              |
| 2–5   | TypeScript, Node.js, NestJS, React                    | —                                                                                                        | **Pendente**                         |
| 18    | Padrões de projeto                                    | [ARQUITETURA.md](../ARQUITETURA.md#padrões-de-projeto-efetivamente-usados)                               | Parcial (tabela, sem aprofundar)     |
| 19    | Monorepo                                              | [ARQUITETURA.md](../ARQUITETURA.md#monorepo-npm-workspaces)                                              | Parcial                              |
| 20    | Comunicação front-end ↔ back-end                      | [ARQUITETURA.md](../ARQUITETURA.md#comunicação-painel--api)                                              | Parcial                              |
| 22–25 | Regras de negócio, sincronização, alarmes, relatórios | [DOCUMENTACAO_SISTEMA.md](../DOCUMENTACAO_SISTEMA.md), [ALARMES_RELATORIOS.md](../ALARMES_RELATORIOS.md) | Parcial (sem guia de estudo próprio) |

**Pendente = ainda não há texto didático.** Não os trate como estudados. Sugestão de ordem: 1 → 11/12 → 13 → 8/9/10 → 6/7 → 21 → o resto.

## Como estudar

1. Leia o tema, depois **abra o arquivo citado** e acompanhe o código com o texto.
2. Rode o teste mencionado e quebre algo de propósito (ex.: remova um `@Roles`) para ver o teste falhar.
3. Responda as perguntas em voz alta, sem olhar as respostas.

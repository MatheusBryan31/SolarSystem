# Auditoria e homologação final — registro de andamento

Registro, **sem inventar resultados**, da auditoria, finalização e homologação do SolarSystem. Onde algo foi só lido no código e não testado, está dito. Resultados detalhados em [TESTES_HOMOLOGACAO.md](TESTES_HOMOLOGACAO.md); critérios do professor em [MATRIZ_CRITERIOS_PROFESSOR.md](MATRIZ_CRITERIOS_PROFESSOR.md).

## Parecer atual: **APROVADO COM RESSALVAS**

Os fluxos essenciais estão implementados e testados (370 unitários, 126 E2E HTTP, 110 E2E com PostgreSQL real descartável, 11 SQL e 85 de navegador, todos aprovados), os builds e o `npm run check` passam, `npm ci` funcionou em uma cópia limpa e `npm audit --omit=dev` não aponta vulnerabilidades. **Não** é "aprovado para entrega" porque:

1. **Bloqueio de decisão:** os 3 modelos definitivos de inversor não existem em nenhum arquivo do projeto; o catálogo usa 3 modelos **demonstrativos**, marcados como provisórios.
2. **Suposição não confirmada:** a integração com fabricantes reais foi registrada como evolução futura, mas nada no projeto prova que isso foi combinado com o professor. Se for obrigatória, o projeto **não está concluído**.
3. Dos 50 critérios do professor, **38% estão verificados**, 30% implementados sem verificação (julgamento humano), 30% parcialmente atendidos e 2% pendentes (domínio e autoria, que só os integrantes comprovam).
4. Não houve instalação em **outro computador**, teste de carga, ensaio completo da apresentação nem auditoria manual de acessibilidade.

## Ambiente

Windows 11, Node 26.13.1, npm 11.20.0, PostgreSQL **descartável** iniciado por `apps/api/test/run-plant-deletion-postgres.cjs`, Edge nos testes de navegador. O banco principal **não** foi usado nem alterado; nenhuma migration foi aplicada a banco com dados; nenhum `.env` foi tocado; nada foi commitado.

## Estado inicial (antes das correções)

| Verificação                | Resultado                                                                                        |
| -------------------------- | ------------------------------------------------------------------------------------------------ |
| `npm run check`            | **Falhou** na formatação de `apps/painel/index.html` (TS e ESLint ok)                            |
| Unitários da API           | 357 aprovados                                                                                    |
| E2E PostgreSQL real        | 102 aprovados                                                                                    |
| E2E HTTP (Prisma simulado) | 125 aprovados; 102 ignorados (exigem PostgreSQL)                                                 |
| Testes SQL                 | 11 aprovados                                                                                     |
| Painel (Playwright + axe)  | 73 aprovados                                                                                     |
| Protótipo HTML             | 6 aprovados com Edge (reprovam sem `BROWSER_CHANNEL`)                                            |
| `npm audit`                | 19 moderadas, só em ferramentas de desenvolvimento (Jest/Nest CLI → glob/minimatch); produção: 0 |

## Resultado final (30/11/2026)

| Verificação                | Resultado                                                              |
| -------------------------- | ---------------------------------------------------------------------- |
| `npm run check`            | Aprovado                                                               |
| Unitários da API           | **370** aprovados (35 suítes)                                          |
| E2E HTTP (Prisma simulado) | **126** aprovados; 110 ignorados (as suítes de PostgreSQL, ver abaixo) |
| E2E PostgreSQL real        | **110** aprovados (11 suítes, 0 ignoradas)                             |
| Testes SQL                 | **11** aprovados                                                       |
| Painel (Playwright + axe)  | **85** aprovados                                                       |
| `npm run build`            | API e painel compilam                                                  |
| `npm ci` em cópia limpa    | Aprovado (905 pacotes, 33 s) + typecheck e build na cópia              |
| `npm audit --omit=dev`     | 0 vulnerabilidades                                                     |
| `npm audit`                | 19 moderadas só em desenvolvimento — **não corrigidas** (ver decisão)  |

Os 110 "ignorados" do `test:e2e` são as suítes que exigem o PostgreSQL descartável; elas rodam e passam no script dele (linha "E2E PostgreSQL real").

## Matriz de rastreabilidade da auditoria

Prioridade: P0 crítico · P1 importante · P2 qualidade · P3 evolução futura.

| Critério de avaliação     | Requisito (PDF)              | Estado inicial                          | Problema identificado                           | Correção                                                                                               | Arquivos principais                                                                           | Teste de verificação                                                                         | Resultado final                      |
| ------------------------- | ---------------------------- | --------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------ |
| Segurança: autenticação   | §16 logout/revogação (P1)    | Logout só apagava o cookie              | Token copiado valia até expirar                 | `sessionVersion` incrementada no logout                                                                | `auth.service.ts`, `auth.controller.ts`                                                       | Unitário; E2E mock; `plants-cadastro.e2e-spec` (real)                                        | Corrigido e verificado               |
| Segurança: prevenção      | §14/§16 mass assignment (P1) | Vários corpos ignoravam campos extras   | Campo indevido não era recusado                 | `strict`/`strictObject` em login, senhas, usuários, vínculo e criação de integração                    | `login.schema`, `password.schema`, `users.schemas`, `plants.schemas`, `integrations.schemas`  | `schemas-estritos.spec.ts`                                                                   | Corrigido e verificado               |
| Segurança: autorização    | §16 isolamento (P1)          | Isolamento de CSV/PDF sem teste         | Exportações sem prova de isolamento             | Teste novo com PostgreSQL real                                                                         | `relatorios-isolamento.e2e-spec.ts`                                                           | Dono baixa CSV/PDF; outro cliente 404; anônimo 401                                           | Verificado                           |
| Segurança: autorização    | §16 matriz (P2)              | Rota nova fora da matriz                | `/inverter-catalog` não coberta                 | Incluída na matriz                                                                                     | `permissions.e2e-spec.ts`                                                                     | 61 casos                                                                                     | Corrigido                            |
| Funcionamento             | §9 inversores (P1)           | Módulo à parte, modelo livre            | Fora da decisão da equipe                       | Catálogo de 3 modelos no servidor; gestão na usina (detalhes e cadastro); validação no front e no back | `inverter-catalog.ts`, `InversoresDaUsina.tsx`, `InversoresNovos.tsx`, `validacaoInversor.ts` | `inverters.spec`, `tenant-isolation` (real), painel (`cadastro-usina`, `validacao-inversor`) | Implementado e verificado            |
| Funcionamento             | §9 catálogo definitivo (P1)  | Modelos não definidos em nenhum arquivo | Pendência de decisão                            | Catálogo provisório e marcado                                                                          | `inverter-catalog.ts`, README, interface                                                      | —                                                                                            | **Bloqueio: decisão da equipe**      |
| Front-end: consistência   | §10 HTML legado (P1)         | Protótipo HTML como 2ª aplicação        | Auth simulada/localStorage confundíveis         | Removido da árvore (histórico no Git); referências retiradas; docs antigas com aviso                   | `apps/web` (removido), `package.json`, `README`, docs                                         | Suítes continuam passando                                                                    | Concluído                            |
| Front-end: responsividade | §11 larguras (P1)            | Só 4 larguras testadas; achado novo     | Rolagem horizontal da lista em 1024 e 768 px    | `min-width: 0` nos itens da grade                                                                      | `estilos.css`                                                                                 | `interface.test.cjs` (1920–360 px)                                                           | Corrigido e verificado               |
| Banco: persistência       | §13 persistência (P1)        | Sem teste com reinício                  | Requisito de prova                              | Teste encerra e recria a aplicação sobre o mesmo banco                                                 | `persistencia.e2e-spec.ts`                                                                    | PostgreSQL real                                                                              | Verificado                           |
| Demonstração              | §23 ambiente demo (P1)       | Sem seed demonstrativo                  | Faltavam contas, usinas, DEMO, medições, alarme | Seed em 2 etapas, protegido e repetível                                                                | `seed-demo.ts`, `seed-demo-dados.ts`                                                          | `seed-demo`, `seed-demo-dados` (real)                                                        | Verificado (como função)             |
| APIs: contrato            | §15 documentação (P1)        | Sem API.md por endpoint                 | Contrato não documentado                        | `API.md` com 59 endpoints (gerado e conferido) + Postman                                               | `docs/API.md`, `docs/postman`                                                                 | Matriz de permissões; gerador falha se faltar rota                                           | Documentado; exemplos não executados |
| Desempenho                | §18 `listarTudo()` (P2)      | Sem medição                             | Dúvida sobre o custo da Visão Geral             | Medição com 500 usinas (~150 ms); nenhuma otimização justificada                                       | `desempenho-listagem.e2e-spec.ts`                                                             | Mede e falha só se absurdamente lento                                                        | Medido; sem mudança necessária       |
| Qualidade de código       | §19 código morto (P2)        | Não revisado                            | CSS morto                                       | Removido `.estado-carregando`                                                                          | `estilos.css`                                                                                 | `tsc --noUnused*` sem achados; varredura de classes CSS                                      | Concluído                            |
| Documentação              | §24 (P2)                     | README/INSTALACAO desatualizados        | Contradições e funcionalidades removidas        | README reescrito; documentos finais criados; antigos com aviso histórico                               | `README.md`, `docs/*`                                                                         | Revisão manual                                                                               | Atendido, ver pendências             |
| Dependências              | §21 (P2)                     | 19 moderadas de desenvolvimento         | Cadeia Jest/Nest CLI → glob/minimatch           | **Não corrigidas**: exigiriam `npm audit fix --force` (salto de versão do Nest CLI). Produção: 0       | `package-lock.json` (inalterado)                                                              | `npm audit`, `npm audit --omit=dev`                                                          | Decisão documentada                  |
| Build/formatação          | §21 (P2)                     | `format:check` falhava                  | `index.html` fora do padrão                     | Formatado                                                                                              | `apps/painel/index.html`                                                                      | `npm run check`                                                                              | Corrigido                            |

## Auditado só por leitura de código (não há teste dedicado)

SQL manual parametrizado (`$queryRaw` com _tagged template_); ausência de `innerHTML`/`dangerouslySetInnerHTML` no painel e popup do mapa montado com `textContent`; neutralização de fórmulas no CSV; PDF gerado só com texto pelo `pdfkit`; HSTS/HTTPS em produção; histórico do Git sem segredos nos padrões varridos (varredura não exaustiva). Detalhes em [SEGURANCA.md](SEGURANCA.md).

## Decisões registradas

- **Logout global:** a revogação é por usuário (sair em um aparelho encerra todos). Simples e explicável.
- **Catálogo de inversores provisório:** não inventei decisão aprovada; valores demonstrativos identificados.
- **Vulnerabilidades de desenvolvimento mantidas:** a correção exige salto de versão principal.
- **Sem OpenAPI:** duplicaria os contratos Zod.
- **Sem cache, filas ou novos serviços:** não há evidência de necessidade; `listarTudo()` foi **medido** com 500 usinas (~150 ms no servidor; ver [ARQUITETURA.md](ARQUITETURA.md#decisões-e-limites)) e nada foi alterado por não haver evidência de necessidade; a coleta sequencial não foi medida (limites em [ARQUITETURA.md](ARQUITETURA.md#decisões-e-limites)).
- **Consultas tolerantes:** listagens (usinas, clientes, usuários, alarmes) ignoram chaves extras; medições, relatórios e inversores são estritas.
- **Fabricantes reais = evolução futura:** suposição **não confirmada** (ver parecer).
- **Retenção/exclusão de dados:** nenhuma política foi alterada.

## O que ainda precisa ser feito (por vocês)

1. **Definir os 3 modelos de inversor** (`apps/api/src/inverters/inverter-catalog.ts` e `CATALOGO_DEFINITIVO = true`).
2. **Confirmar com o professor** se integração com fabricantes reais é obrigatória.
3. Validar a instalação do zero em **outro computador** (de preferência Windows 10) seguindo `docs/INSTALACAO.md`.
4. Ensaiar a apresentação com `docs/APRESENTACAO.md` e o seed demo nas duas etapas, na rede do local (mapa/CEP dependem de internet); rodar `db:seed:demo:dados` como comando com a API ligada (só foi testado como função).
5. Executar a coleção Postman contra a API local e exercitar um backup/restauração.
6. Estudar `docs/estudo/` e **escrever os temas pendentes** (TypeScript, Node, NestJS, React, sincronização, alarmes, relatórios): hoje só 14 dos 25 temas têm texto.
7. Conferir visualmente sobreposições/cortes em telas pequenas e, se possível, usar um leitor de tela.
8. Se o volume real for muito maior que 500 usinas, ou envolver muitas medições, repetir a medição de `listarTudo()` no navegador.
9. Decidir sobre CSP e limitação geral de requisições (se houver implantação além do uso local).
10. **Revisar o diff e fazer o commit/push vocês mesmos**; nada foi commitado.

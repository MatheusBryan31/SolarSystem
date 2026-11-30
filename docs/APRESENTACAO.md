# Roteiro de apresentação

Prioridade: **o sistema funcionando**, não slides. Tempo sugerido total: 15–20 min + perguntas. Antes de começar, rode o [ambiente demonstrativo](INSTALACAO.md#ambiente-demonstrativo) **nas duas etapas** (`db:seed:demo` e, com a API ligada, `db:seed:demo:dados -- --alarme`) e faça o backup do banco.

## Roteiro

| #   | Passo                         | O que mostrar                                                                                                                       | Tempo |
| --- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ----- |
| 1   | Contextualizar o problema     | Equipes de usinas solares com dados espalhados (planilhas, portais, e-mails).                                                       | 1 min |
| 2   | Público-alvo                  | Equipe técnica (ADMIN/OPERATOR) e cliente dono da usina (CLIENT).                                                                   | 30 s  |
| 3   | A solução                     | Plataforma única; telemetria **simulada (DEMO)** deixada explícita desde já.                                                        | 1 min |
| 4   | Login                         | Entrar como `demo.admin`; mostrar erro de senha incorreta.                                                                          | 1 min |
| 5   | Fluxo principal               | Cadastrar cliente → cadastrar usina (CEP preenche endereço) → adicionar inversor do catálogo → consultar → editar → relatório.      | 4 min |
| 6   | Persistência                  | Atualizar a página (F5) e mostrar que está lá; opcional: consultar a linha no banco (pgAdmin/psql).                                 | 1 min |
| 7   | Integração entre camadas      | DevTools → aba Rede: método, endpoint, código HTTP e resposta de uma operação (ex.: `POST /api/plants` → 201).                      | 1 min |
| 8   | Validação inválida            | Formulário com erros (mensagem por campo); depois, no Postman, a mesma requisição inválida direto na API → 400; banco sem registro. | 2 min |
| 9   | Acesso não autorizado         | Sem login → 401; entrar como CLIENT → vê só as próprias usinas; abrir usina de outro cliente → 404; tentar rota de ADMIN → 403.     | 2 min |
| 10  | Responsividade                | Reduzir a janela: menu vira gaveta, lista vira cartões.                                                                             | 1 min |
| 11  | Alarmes e relatórios          | Como ADMIN: "Gerar dados de demonstração"; ver alarmes (reconhecer/resolver) e relatório (gráfico, CSV/PDF).                        | 2 min |
| 12  | Arquitetura                   | Diagrama de camadas ([ARQUITETURA.md](ARQUITETURA.md)); porta/adaptador do provedor DEMO.                                           | 1 min |
| 13  | Banco                         | ER ([BANCO_DE_DADOS.md](BANCO_DE_DADOS.md)); mostrar um CHECK/trigger que protege dados.                                            | 1 min |
| 14  | Um problema técnico resolvido | Ver "Diagnóstico e correção" abaixo.                                                                                                | 1 min |
| 15  | Evidências de testes          | `npm run test:api`, script PostgreSQL descartável e `test:painel` ([TESTES_HOMOLOGACAO.md](TESTES_HOMOLOGACAO.md)).                 | 1 min |
| 16  | Limitações do MVP             | Telemetria simulada, catálogo de inversores provisório, SMTP opcional, internet para mapa/CEP, logout derruba todas as sessões.     | 1 min |
| 17  | Conclusão                     | O que foi entregue e a evolução futura (adaptadores de fabricantes).                                                                | 30 s  |

**Plano B:** se não houver internet, o mapa fica sem fundo e o CEP não valida (novo cadastro de usina fica bloqueado): use usinas já cadastradas pelo seed e mostre o restante. Se algo quebrar, siga a recuperação em [INSTALACAO.md](INSTALACAO.md#ambiente-demonstrativo).

## Divisão sugerida entre os dois integrantes

A divisão abaixo é por **tema de fala**, para equilibrar o tempo; **não afirma quem escreveu cada parte do código** (cada um deve falar apenas do que realmente fez e consegue explicar; o histórico do Git ajuda a lembrar, mas não comprova autoria sozinho).

- **Integrante 1:** contexto, público, solução, login, fluxo principal, persistência, responsividade, alarmes e relatórios.
- **Integrante 2:** integração entre camadas (DevTools/API), validação inválida, acesso não autorizado, arquitetura, banco, segurança, problema técnico, testes.
- **Ambos:** limitações e conclusão; os dois devem saber responder sobre funcionamento geral, tecnologias, arquitetura, banco, segurança, regras de negócio e a própria contribuição.

## Diagnóstico e correção (exemplos reais, com evidências)

**A) Logout que não revogava a sessão.** _Problema:_ ao sair, só o cookie era apagado; um token copiado seguia válido até expirar. _Como foi achado:_ auditoria de segurança lendo `auth.controller.ts`. _Causa:_ não havia estado do lado do servidor para invalidar tokens sem estado (JWT). _Solução:_ no logout, incrementar `sessionVersion` do usuário; o `AuthGuard` já recusava versões antigas. _Arquivos:_ `auth.service.ts`, `auth.controller.ts`. _Teste:_ `plants-cadastro.e2e-spec.ts` ("token copiado antes do logout deixa de valer", PostgreSQL real) e `auth.service.spec.ts`. _Regressões:_ matriz de permissões (61), e2e HTTP e demais suítes passando. _Risco residual:_ sair em um aparelho encerra todos.

**B) Exclusão de usinas com dependentes** (documentado em [EXCLUSAO_CONTAS_CLIENTES.md](EXCLUSAO_CONTAS_CLIENTES.md) e [BANCO_DE_DADOS.md](BANCO_DE_DADOS.md)): a exclusão precisava ser atômica, não afetar outros clientes e impedir a usina de reaparecer na sincronização. Testes em `plant-deletion.e2e-spec.ts` e `tenant-isolation.e2e-spec.ts` (PostgreSQL real, com rollback e concorrência). _Use este exemplo somente se vocês participaram e conseguem explicá-lo._

## Banco de perguntas

### Básico

1. **O que o sistema faz?** Centraliza clientes, usinas, inversores, medições, alarmes e relatórios, com perfis e isolamento por cliente.
2. **Quais tecnologias?** TypeScript, NestJS, React/Vite, PostgreSQL/Prisma, Zod, JWT/bcrypt; testes com Jest, Supertest, Playwright e axe.
3. **Qual a diferença entre API e painel?** A API (NestJS) tem as regras e fala com o banco; o painel (React) é a interface e só chama a API por HTTP.
4. **O que significa DEMO?** Provedor que **simula** telemetria; os dados são processados e gravados de verdade, mas não vêm de fabricantes.
5. **Quais são os perfis?** ADMIN (tudo), OPERATOR (operação, sem usuários e sem criar integrações) e CLIENT (só o que é seu).
6. **Onde ficam os dados?** No PostgreSQL; o painel não guarda dados de negócio no navegador (só preferências visuais, como o tema).

### Intermediário

7. **Como a autenticação funciona?** Login valida e-mail/senha (bcrypt); a API devolve um JWT em cookie `HttpOnly`; a cada requisição o `AuthGuard` valida o token e consulta o usuário e a versão da sessão no banco.
8. **Por que cookie e não `localStorage`?** O JavaScript da página não lê cookie `HttpOnly`, o que reduz o estrago de um XSS. Em troca, precisamos de proteção CSRF (cabeçalho + conferência de origem + `SameSite=Strict`).
9. **Como um CLIENT é impedido de ver outro cliente?** O serviço filtra por `clientId` do usuário em toda consulta e responde 404 para o que não é dele; testes com PostgreSQL real exercitam isso.
10. **Por que validar no front e no servidor?** O front dá feedback rápido; o servidor é quem garante a segurança e a integridade, pois a requisição pode ser feita sem o front.
11. **O que é concorrência otimista (`revision`)?** Cada edição leva a revisão lida; se alguém alterou antes, a revisão não bate e a API responde 409 em vez de sobrescrever.
12. **Por que o inversor só aceita três modelos?** Decisão da equipe para simplificar; a regra está no servidor (`inverter-catalog.ts`) e o painel só lista o catálogo. _Os modelos definitivos ainda são provisórios (demonstrativos)._
13. **Como funcionam as migrations?** Arquivos SQL versionados; `db:deploy` aplica os pendentes. Nunca se edita migration já aplicada nem se usa reset em banco com dados.

### Avançado

14. **Um JWT é sem estado: como revogar no logout?** Guardamos `sessionVersion` no usuário e o colocamos no token; o logout incrementa a versão e o guard recusa tokens com versão antiga. Custo: uma consulta ao banco por requisição e logout global do usuário.
15. **Como o banco protege se a aplicação falhar?** UNIQUE (e-mail, CPF/CNPJ, série de inversor), FKs, CHECKs (CEP, coordenadas, potências ≥ 0, credenciais criptografadas) e triggers (medições e histórico de alarmes imutáveis, transições de alarme). O seed demo já foi barrado pelo CHECK do CEP.
16. **Como a exclusão de uma usina evita deixar lixo ou afetar outros?** Transação única com travas; apaga dependentes da usina, preserva a auditoria e reserva a identidade externa; falha provoca rollback total (testado).
17. **Quais riscos de segurança restam?** Sem CSP (recomendação no doc), sem limitação geral de requisições fora do login, logout global, 19 vulnerabilidades moderadas só em ferramentas de desenvolvimento ([SEGURANCA.md](SEGURANCA.md)).
18. **Como evitam injeção de fórmulas em CSV?** Células iniciadas por `=`, `+`, `@`, `-` são prefixadas com apóstrofo no gerador.
19. **O que é o padrão porta/adaptador aqui?** `provider.types.ts` é o contrato; `demo.adapter.ts` é a implementação. Trocar por um fabricante real é criar outro adaptador sem mexer no banco, nos alarmes ou na interface.
20. **Qual o gargalo de desempenho conhecido?** `listarTudo()` percorre todas as páginas na Visão Geral e a coleta de integrações é sequencial; não foi medido, e nenhuma cache/fila foi adicionada por falta de evidência.
21. **Por que testes com PostgreSQL real, e não só com Prisma simulado?** O simulado não exercita constraints, triggers, locks nem rollback; os bugs mais caros estão aí.
22. **A acessibilidade está conforme a WCAG?** Não declaramos: há verificação automatizada (axe) e boas práticas, mas não houve auditoria manual completa.

# 21. Testes automatizados

## O que é

Código que verifica o código. Aqui há quatro níveis: **unidade**, **integração HTTP**, **E2E com PostgreSQL real** e **navegador** (Playwright) com acessibilidade (axe-core).

## Por que existe / por que foi usado

Para provar que as regras funcionam e para não quebrar o que já funciona. Testes com **PostgreSQL real** pegam o que o Prisma simulado não pega: constraints, triggers, locks e rollback.

## Onde está

`apps/api/src/**/*.spec.ts` (unidade), `apps/api/test/*.e2e-spec.ts` (HTTP e PostgreSQL), `apps/api/test/*.test.cjs` (SQL), `apps/painel/tests/*.test.cjs` (navegador). Resultados reais: [TESTES_HOMOLOGACAO.md](../TESTES_HOMOLOGACAO.md).

## Como funciona

- **Unidade:** um serviço com o Prisma _mockado_; verifica a regra isoladamente (ex.: `inverters.spec.ts`).
- **Matriz de permissões:** `permissions.e2e-spec.ts` testa cada rota com anônimo e com cada perfil.
- **PostgreSQL real:** `node apps/api/test/run-plant-deletion-postgres.cjs` sobe um cluster **descartável**, aplica as migrations e roda as suítes; ao final descarta. Nunca usa o banco principal.
- **Painel:** o Playwright abre o navegador, simula a API (`page.route`) e verifica telas, foco, erros de JavaScript e acessibilidade (axe), nos dois temas.

## Como se relaciona com outras partes

Cada tema anterior tem testes: login/logout (02), matriz (03), constraints e rollback (04), validação 400 (05).

## Exemplo do código real

```ts
// apps/api/test/plants-cadastro.e2e-spec.ts (PostgreSQL real)
await request(app.getHttpServer()).post('/api/auth/logout').set('Cookie', copiado).set(csrf).expect(204);
await request(app.getHttpServer()).get('/api/auth/me').set('Cookie', copiado).expect(401); // token copiado já não vale
```

## Possíveis perguntas e respostas

- **Por que dois tipos de E2E (mock e PostgreSQL real)?** O mock é rápido e cobre guards/rotas; o real cobre integridade. O mock não substitui o real.
- **Há testes ignorados?** Sim: as suítes de PostgreSQL ficam ignoradas quando a variável do banco descartável não existe (para não tocar em banco nenhum). Elas rodam no script descartável.
- **O que os testes não cobrem?** Carga/desempenho, instalação limpa em outra máquina, auditoria manual de acessibilidade e a coleção Postman ao vivo (veja as limitações).
- **Como provam a persistência?** `persistencia.e2e-spec.ts`: grava pela API, confere no banco, encerra a aplicação, sobe outra e consulta de novo (inclusive com novo login).

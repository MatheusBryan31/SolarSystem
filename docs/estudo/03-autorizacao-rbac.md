# 13. Autorização e RBAC

## O que é

**Autorização** decide o que um usuário já autenticado pode fazer. **RBAC** (controle de acesso por papéis) liga permissões a **perfis**: `ADMIN`, `OPERATOR`, `CLIENT`.

## Por que existe / por que foi usado

Para que a equipe gerencie e o cliente só consulte o que é dele. A regra fica **no servidor**: esconder um botão no painel não protege nada, pois qualquer um pode chamar a API direto.

## Onde está

`apps/api/src/auth/roles.decorator.ts` (`@Roles`), `roles.guard.ts`, `auth.guard.ts` e `public.decorator.ts`; o escopo por cliente está nos serviços (`plants.service.ts`, `inverters.service.ts`, `alerts.service.ts`, `measurements.service.ts`). Matriz completa: [API.md](../API.md#endpoints-e-permissões).

## Como funciona (três camadas)

1. **Autenticado?** `AuthGuard` global: sem sessão válida → 401 (exceto `@Public()`).
2. **Perfil permitido?** `RolesGuard` global lê `@Roles(...)` do método ou da classe; perfil fora da lista → 403. Rota sem `@Roles` aceita qualquer autenticado.
3. **É dono do recurso?** O serviço filtra pelo `clientId` do usuário; o que é de outro cliente responde **404** (não revela que existe). Esta é a defesa contra **IDOR/BOLA** (acessar o id de outro).

Regras anti-elevação: ninguém desativa a si mesmo nem rebaixa o próprio perfil; `role`/`clientId` só mudam por rotas de ADMIN; corpos são estritos (campo extra → 400).

## Como se relaciona com outras partes

Depende do tema 02 (quem é o usuário). O banco reforça com FKs e triggers; os testes verificam tudo (tema 06).

## Exemplo do código real

```ts
// apps/api/src/auth/roles.guard.ts
const exigidos = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
  ctx.getHandler(),
  ctx.getClass(),
]);
if (!exigidos || exigidos.length === 0) return true; // sem @Roles: qualquer autenticado
if (!user || !exigidos.includes(user.role))
  throw new ForbiddenException('Você não tem permissão para esta ação.');
```

```ts
// apps/api/src/plants/plants.service.ts (ideia)
const where = cliente ? { clientId: usuario.clientId } : {}; // CLIENT só enxerga as próprias usinas
```

## Possíveis perguntas e respostas

- **Qual a diferença entre 401 e 403?** 401: não autenticado/sessão inválida. 403: autenticado, mas sem permissão para a ação.
- **Por que 404 e não 403 para a usina de outro cliente?** Para não confirmar que o recurso existe.
- **Como garantem que nenhuma rota ficou desprotegida?** Guards globais negam por padrão e o teste `permissions.e2e-spec.ts` percorre todos os métodos HTTP dos controllers e falha se um for esquecido na matriz.
- **O front-end esconder botões é segurança?** Não, é conveniência. A API revalida tudo.
- **Um OPERATOR pode excluir um ADMIN?** Não; há proteção explícita (teste "protege ADMIN").

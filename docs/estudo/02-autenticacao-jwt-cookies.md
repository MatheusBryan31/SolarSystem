# 11, 12 e 14. Autenticação, JWT, cookies, sessões e hash de senha

## O que é

**Autenticação** é provar quem você é (e-mail + senha). **JWT** é um token assinado que carrega o id e o perfil do usuário. **Cookie `HttpOnly`** é onde o navegador guarda esse token sem deixar o JavaScript da página lê-lo. **bcrypt** é o algoritmo que guarda a senha como _hash_ lento e irreversível.

## Por que existe / por que foi usado

- Hash: se o banco vazar, as senhas não aparecem. bcrypt é lento de propósito, o que atrapalha ataques de força bruta. Custo **12**.
- JWT assinado: o servidor sabe que o token é dele sem guardar uma tabela de sessões.
- Cookie `HttpOnly`: um XSS não consegue roubar o token (o JavaScript não o vê).

## Onde está

`apps/api/src/auth/`: `auth.service.ts` (login e logout), `auth.guard.ts` (valida a cada requisição), `sessao-cookie.ts` (opções do cookie), `login-rate-limit.guard.ts`, `password.service.ts` (troca/recuperação). No painel: `apps/painel/src/auth.tsx`.

## Como funciona

1. **Login** (`AuthService.login`): busca o usuário por e-mail, compara a senha com `bcrypt.compare` (mesmo se o e-mail não existir, para o tempo de resposta não revelar isso) e assina o JWT `{ sub, role, sv }`, onde `sv` é a **versão da sessão**.
2. O controller coloca o token no cookie `solarsystem_sessao` (`httpOnly`, `sameSite: 'strict'`, `secure` em produção, `path: '/api'`). O corpo da resposta traz só o usuário.
3. **Cada requisição** (`AuthGuard`): lê o cookie, verifica assinatura e validade, **consulta o usuário no banco** e confere `ativo` e `sessionVersion === sv`. Se algo falhar: 401.
4. **Logout** (`encerrarSessao`): incrementa `sessionVersion` do usuário e apaga o cookie. Qualquer token antigo passa a falhar no passo 3 (**revogação imediata**).
5. Troca e redefinição de senha também incrementam `sessionVersion`.

## Como se relaciona com outras partes

`AuthGuard` coloca `req.user` (id, perfil, cliente) → `RolesGuard` usa o perfil (tema 03) → serviços usam `clientId` para isolar dados. O painel chama `/auth/me` ao abrir para saber se há sessão.

## Exemplo do código real

```ts
// apps/api/src/auth/auth.guard.ts (trecho)
const usuario = await this.prisma.user.findUnique({
  where: { id: payload.sub },
  select: { /* ... */ sessionVersion: true },
});
if (!usuario || !usuario.active || usuario.sessionVersion !== (payload.sv ?? 0)) {
  throw new UnauthorizedException('Sessão inválida ou expirada');
}
```

```ts
// apps/api/src/auth/auth.service.ts (logout com revogação)
await this.prisma.user.updateMany({
  where: { id: payload.sub, sessionVersion: payload.sv ?? 0 },
  data: { sessionVersion: { increment: 1 } },
});
```

## Possíveis perguntas e respostas

- **O que tem dentro do JWT?** `sub` (id), `role`, `sv`, e datas de emissão/expiração. Está **assinado**, não criptografado: não coloque segredo nele.
- **Por que consultar o banco se o JWT já é válido?** Para respeitar usuário desativado e a revogação (`sessionVersion`). Custo: uma consulta por requisição, aceitável no MVP.
- **Como o logout invalida um token já copiado?** Incrementando `sessionVersion`; o token tem a versão antiga e o guard o recusa. Limite: encerra as sessões do usuário em todos os aparelhos.
- **Por que `SameSite=Strict` e cabeçalho `X-CSRF-Protection`?** Para impedir que outro site faça o navegador enviar requisições com o seu cookie (CSRF).
- **Por que o bcrypt tem limite de 72 bytes?** Ele só usa os primeiros 72 bytes; por isso a política recusa senhas maiores, em vez de truncar em silêncio.
- **Como evitam enumerar usuários?** Mesma mensagem para e-mail inexistente e senha errada; recuperação responde igual para e-mail existente, inativo e desconhecido (teste no `app.e2e-spec.ts`).
- **E o hash vs criptografia?** Hash é de **mão única** (senhas); criptografia é reversível com chave (credenciais de integração usam **AES-256-GCM**, porque o sistema precisa devolver a credencial original ao provedor).

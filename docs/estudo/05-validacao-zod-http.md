# 8, 9 e 10. Zod, APIs REST e métodos/códigos HTTP

## O que é

**Zod** descreve o formato de um dado e o valida (e gera o tipo TypeScript). **API REST** expõe recursos por URLs e métodos HTTP. Os **códigos HTTP** dizem o resultado.

## Por que existe / por que foi usado

Entrada externa não é confiável: o servidor valida **tudo**, independentemente do formulário. Zod junta validação e tipo em um lugar. REST dá um contrato simples e previsível.

## Onde está

`apps/api/src/**/*.schemas.ts` (Zod por módulo), `apps/api/src/common/zod-validation.pipe.ts` (pipe), `apps/api/src/common/api-exception.filter.ts` (formato dos erros). No painel, `apps/painel/src/validacaoUsina.ts` espelha as regras para dar feedback imediato.

## Como funciona

- O controller declara `@Body(new ZodValidationPipe(schema))`; se inválido, responde **400** `{ message: 'Dados inválidos', erros: [{ campo, mensagem }] }`.
- Esquemas de corpo são **estritos**: campo desconhecido é recusado, o que impede _mass assignment_.
- **Métodos:** `GET` consulta, `POST` cria (201), `PATCH` altera parcialmente, `DELETE` remove. **Códigos:** 200 OK, 201 criado, 204 sem conteúdo, 400 validação, 401 sem sessão, 403 sem permissão, 404 não existe/não é seu, 409 conflito, 413 corpo grande, 429 muitas tentativas.
- Nunca se devolve sucesso para operação que falhou, nem pilha de erro: erro interno vira mensagem genérica com `requestId`.

## Como se relaciona com outras partes

Roda **depois** dos guards (temas 02 e 03) e **antes** do serviço (tema 04). O painel exibe `erros[].campo` junto do campo.

## Exemplo do código real

```ts
// apps/api/src/common/zod-validation.pipe.ts
const resultado = this.schema.safeParse(value);
if (!resultado.success) {
  throw new BadRequestException({
    message: 'Dados inválidos',
    erros: resultado.error.issues.map((i) => ({ campo: i.path.join('.'), mensagem: i.message })),
  });
}
```

```ts
// apps/api/src/inverters/inverters.schemas.ts — o par fabricante/modelo precisa estar no catálogo
.superRefine((input, ctx) => {
  if (!modeloDoCatalogo(input.manufacturer, input.model))
    ctx.addIssue({ code: 'custom', path: ['model'], message: MENSAGEM_FORA_DO_CATALOGO });
})
```

## Possíveis perguntas e respostas

- **Por que validar no servidor se o front já valida?** O front pode ser contornado (Postman, curl). Só o servidor protege a integridade.
- **PUT ou PATCH?** Usamos PATCH: altera só os campos enviados (e exige `revision`).
- **Quando 400 e quando 409?** 400: dado inválido. 409: dado válido, mas conflita com o estado (duplicidade, revisão desatualizada).
- **O que é mass assignment e como evitam?** O cliente enviar campos que não deveria controlar (`role`, `sessionVersion`). Esquemas estritos rejeitam, e os serviços copiam campo a campo.
- **Por que não OpenAPI?** Nossos contratos são Zod; gerar OpenAPI exigiria duplicar cada definição. A documentação é [API.md](../API.md) + Postman.

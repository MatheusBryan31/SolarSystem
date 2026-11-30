# 6, 7, 15, 16 e 17. PostgreSQL, Prisma, migrations, relacionamentos e transações

## O que é

**PostgreSQL** é o banco relacional. **Prisma** é o ORM: descreve as tabelas em `schema.prisma`, gera tipos TypeScript e executa consultas parametrizadas. **Migration** é um arquivo SQL versionado que muda o banco. **Transação** agrupa operações que valem **todas ou nenhuma**.

## Por que existe / por que foi usado

Os dados têm relações fortes (cliente → usina → inversor → medição) e regras de integridade. O PostgreSQL garante isso mesmo se a aplicação errar (CHECK, UNIQUE, FK, triggers). O Prisma evita SQL concatenado (injeção) e dá tipos.

## Onde está

`apps/api/prisma/schema.prisma`, `apps/api/prisma/migrations/*/migration.sql` (15), `apps/api/src/prisma/`, transações em `apps/api/src/plants/catalog-transaction.ts` e `apps/api/src/common/audit-transaction.ts`. Resumo: [BANCO_DE_DADOS.md](../BANCO_DE_DADOS.md).

## Como funciona

- **Schema → migration:** o schema descreve o modelo; o que o Prisma não expressa (CHECK, triggers) foi escrito à mão nas migrations. `npm run db:deploy` aplica as pendentes; nunca se edita migration já aplicada nem se faz reset em banco com dados.
- **Relacionamentos:** 1→N (cliente→usinas, usina→inversores/medições/alarmes), 1→1 opcional (usina→política de alertas). `onDelete: Restrict` protege histórico; `SetNull` onde a ausência é aceitável.
- **Transações:** `catalogTransaction` abre uma transação, registra o **ator** para a auditoria (`set_config`) e pega um _advisory lock_ para serializar escritas de catálogo; se qualquer passo falhar, tudo volta (inclusive a auditoria).
- **Concorrência otimista:** `revision` — edição com revisão velha → 409.

## Como se relaciona com outras partes

Os serviços (tema 03) chamam o Prisma; as regras de escopo vêm do usuário (tema 02); os testes com PostgreSQL real (tema 06) validam constraints e rollback.

## Exemplo do código real

```ts
// apps/api/src/plants/catalog-transaction.ts (trecho)
return await prisma.$transaction(
  async (tx) => {
    await definirContextoDeAuditoria(tx); // quem está agindo
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(7419260301::bigint)::text`; // serializa escritores
    return work(tx); // a operação de negócio
  },
  { maxWait: 10000, timeout: 15000 },
);
```

```sql
-- migration (exemplo): o banco recusa CEP fora do padrão mesmo que a aplicação erre
ADD CONSTRAINT "plants_postal_code_check" CHECK ("postal_code" ~ '^[0-9]{8}$')
```

Na prática: nosso seed demonstrativo tentou gravar `39900-000` e o banco recusou, mostrando a proteção.

## Possíveis perguntas e respostas

- **Por que um CHECK no banco se o Zod já valida?** Defesa em profundidade: outro caminho de escrita (script, seed, bug) também é barrado.
- **O que é uma transação e por que usar na exclusão de usina?** Várias tabelas são apagadas; se a última falhar, nada pode ficar pela metade. A transação faz _rollback_ de tudo (testado).
- **O que é `revision`?** Controle de concorrência otimista: evita que duas pessoas sobrescrevam uma à outra sem perceber.
- **Por que `Restrict` em inversor→usina?** O inversor tem histórico (medições); a exclusão da usina é uma operação própria e atômica, não um efeito colateral.
- **Como o Prisma evita SQL injection?** Parametriza os valores; as poucas consultas manuais usam `$queryRaw` com _tagged template_, que também parametriza.
- **Migrations: por que não resetar?** Reset apaga dados. Em banco com dados usa-se `db:deploy` (só aplica as novas).

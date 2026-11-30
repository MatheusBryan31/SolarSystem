# Banco de dados

## SGBD e ferramentas

- **PostgreSQL 17** (local). Escolhido por transações ACID, integridade referencial, restrições `CHECK`, _triggers_ e travas (`FOR UPDATE`, _advisory locks_), tudo usado no projeto para impedir inconsistências mesmo se a aplicação falhar.
- **Prisma 6** como ORM: tipos TypeScript gerados a partir do schema, consultas parametrizadas e migrations versionadas. Regras que o Prisma não expressa (CHECK, triggers) ficam **em migrations SQL** escritas à mão, na mesma pasta `apps/api/prisma/migrations`.
- Fonte da verdade: `apps/api/prisma/schema.prisma` + as 15 migrations. Este documento resume; em divergência, vale o schema.

## Diagrama entidade-relacionamento (simplificado)

```mermaid
erDiagram
    CLIENT ||--o{ USER : "contas CLIENT"
    CLIENT ||--o{ PLANT : possui
    INTEGRATION ||--o{ PLANT : "origem remota"
    PLANT ||--o{ INVERTER : "equipamentos"
    PLANT ||--o{ MEASUREMENT : "medições"
    INVERTER |o--o{ MEASUREMENT : "opcional"
    PLANT ||--o{ ALERT : alarmes
    PLANT ||--o| ALERT_POLICY : "regras"
    ALERT ||--o{ ALERT_EVENT : "histórico imutável"
    ALERT ||--o{ ALERT_EMAIL : notificações
    PLANT ||--o{ PLANT_EXTERNAL_LINK : "vínculos externos"
    INTEGRATION ||--o{ PLANT_DISCOVERY : descobertas
    PLANT ||--o{ PLANT_AUDIT_EVENT : "auditoria"
    USER }o--o{ SECURITY_AUDIT_EVENT : "ator"
```

## Entidades principais

| Tabela (modelo)                                                      | Papel                                                                                                                                                                              |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `clients` (Client)                                                   | Cliente dono de usinas. `document` (CPF/CNPJ) é **único**.                                                                                                                         |
| `users` (User)                                                       | Contas de acesso. `email` **único**, `role` (ADMIN/OPERATOR/CLIENT), `active`, `session_version` (revogação), campos de recuperação de senha. Conta CLIENT aponta para um cliente. |
| `integrations` (Integration)                                         | Conta em um provedor (hoje só DEMO). Credenciais **criptografadas** (CHECK impede texto puro).                                                                                     |
| `plants` (Plant)                                                     | Usina: dados cadastrais e técnicos, coordenadas, status, última leitura. `origin` MANUAL/IMPORTED, `revision` (concorrência otimista).                                             |
| `inverters` (Inverter)                                               | Equipamento da usina. Identidade global `(manufacturer_key, serial_key)` **única**, mesmo arquivado; arquivamento em vez de exclusão.                                              |
| `measurements` (Measurement)                                         | Medições (potência, energia). **Imutáveis** (trigger). Marcam `is_simulated` quando vêm do DEMO.                                                                                   |
| `alerts`, `alert_events`                                             | Alarmes e seu histórico de transições (imutável). Máquina de estados protegida por trigger.                                                                                        |
| `alert_policies`, `alert_notification_settings`, `alert_emails`      | Regras por usina, configuração de e-mail e fila/entrega de notificações.                                                                                                           |
| `plant_external_links`, `plant_discoveries`, `plant_sync_exclusions` | Vínculo com a plataforma remota, descobertas pendentes e usinas excluídas que não podem reaparecer na sincronização.                                                               |
| `plant_audit_events`, `security_audit_events`                        | Auditoria de usinas (sobrevive à exclusão da usina) e de segurança (usuários, clientes, integrações, inversores, alarmes).                                                         |

## Chaves, índices e restrições relevantes

- **Chaves primárias:** UUID em todas as tabelas. **Estrangeiras** explícitas; `onDelete` é `Restrict` quando a relação protege histórico (ex.: usina→integração, inversor→usina) e `SetNull` quando a ausência é aceitável (ex.: usina sem cliente após remoção do cliente).
- **UNIQUE:** e-mail de usuário; CPF/CNPJ de cliente; `(integration_id, external_id)` de usinas e inversores; `(manufacturer_key, serial_key)` de inversores; id+usina em inversores (impede medição apontar para inversor de outra usina).
- **CHECK (exemplos reais das migrations):** `plants_postal_code_check` (8 dígitos), `plants_coordinates_check` (latitude/longitude válidas e em par), `plants_nominal_power_check`, `plants_module_tilt_check` (0–90), `plants_external_pair_check`; `inverters_identity_keys_check`, `inverters_origin_identity_check`, `inverters_archive_check`, `inverters_revision_check`; `measurements_power_check`, `measurements_total_check` (não negativos e finitos), `measurements_period_check`, `measurements_quality_check`, `measurements_simulation_check` (`is_simulated` coerente com o provedor); `integrations_credentials_encrypted_check`; `users_password_reset_pair_check`.
- **Triggers:** imutabilidade de medições e de eventos de alarme, guarda de transição de alarme, guardas de identidade e de projeção de vínculo da usina, auditoria de segurança (`*_security_audit`) e identidade preservada na auditoria de usinas.
- **Índices:** nas colunas de consulta frequente (cliente da usina, usina+arquivamento, medições por usina e período, alarmes por estado).

## Transações, concorrência e auditoria

- Operações compostas rodam em **uma transação** (cadastro de cliente + conta de acesso; exclusão de usina com dependentes; importação de descoberta). Falha provoca _rollback_ de tudo, inclusive da auditoria (testado em PostgreSQL real).
- **Concorrência otimista:** `revision` em usinas, inversores e integrações; edição com revisão antiga gera 409. **Travas** (`FOR UPDATE`, `pg_advisory_xact_lock`) serializam exclusões de cliente/usina contra criação concorrente de dependentes (testado).
- O ator de cada operação é gravado pelos _triggers_ de auditoria via `set_config('solarsystem.actor_id', ...)` dentro da transação.

## Regras de exclusão

Documentadas em detalhe em [EXCLUSAO_CONTAS_CLIENTES.md](EXCLUSAO_CONTAS_CLIENTES.md) e [UNIFICACAO_USINAS.md](UNIFICACAO_USINAS.md). Em resumo:

- **Usina:** exclusão definitiva e atômica da usina e dos dados dependentes (inversores, medições, alarmes, política, vínculos), **preservando** a auditoria e reservando a identidade externa para a usina não reaparecer na sincronização. Outras usinas e outros clientes não são afetados; integrações compartilhadas não são removidas. O painel avisa que é irreversível.
- **Cliente:** só com a exclusão completa de suas usinas e da conta CLIENT, na mesma transação; falha em qualquer etapa desfaz tudo.
- **Usuário:** ADMIN exclui OPERATOR/CLIENT; não se exclui o próprio perfil nem outro ADMIN indevidamente.
- **Integração:** exclusão em cascata das usinas dela (decisão do projeto, com confirmação) ou arquivamento; usinas manuais não são tocadas.
- **Inversor:** **arquivamento** (não há exclusão física); a identidade permanece reservada.

Nenhuma política de retenção foi alterada nesta etapa.

## Migrations, seeds e persistência

- `npm run db:deploy -w apps/api` aplica migrations existentes (instalação e produção). **Nunca** use `migrate reset` em banco com dados. Migrations já aplicadas não são editadas.
- `db:seed` cria só o primeiro administrador. `db:seed:demo` cria dados **fictícios** para apresentação (protegido; veja [INSTALACAO.md](INSTALACAO.md#ambiente-demonstrativo)).
- Os testes `test:sql` (PGlite) e a suíte com PostgreSQL descartável aplicam **todas** as migrations do zero e validam restrições e triggers.

## Backup e recuperação

Não há rotina automática (fora do escopo do MVP acadêmico). Procedimento recomendado antes de migration ou da apresentação:

```powershell
pg_dump -U solarsystem_app -h localhost -F c -f solarsystem-backup.dump solarsystem
# restaurar em um banco VAZIO e separado para validar:
pg_restore -U postgres -h localhost -d solarsystem_restauracao solarsystem-backup.dump
```

Guarde o arquivo com acesso restrito (ele contém dados de usuários). Esta restauração **não foi executada** nesta etapa de homologação.

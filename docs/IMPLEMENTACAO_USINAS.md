# Implementação do cadastro único de usinas

> **Registro histórico (etapa anterior).** Este documento foi escrito numa etapa anterior; o conteúdo técnico pode continuar valendo como referência detalhada, mas, em caso de divergência, prevalece a documentação vigente. O protótipo HTML (`apps/web`), os comandos `test:web` e a página independente de Inversores citados aqui foram **descontinuados e removidos** (o histórico permanece no Git). A documentação vigente está no [README](../README.md): INSTALACAO, ARQUITETURA, API, BANCO_DE_DADOS, SEGURANCA e TESTES_HOMOLOGACAO.

Implementação da [modelagem aprovada](MODELAGEM_USINAS.md). A migration de exclusão foi **aplicada ao banco principal em 29/11/2026, após autorização explícita e backup com restauração verificada**. Novas alterações de banco continuam dependendo de backup, conferência e autorização próprios.

## O que foi implementado

- Plant única com UUID preservado, origem MANUAL/IMPORTED imutável e metadados com overrides por campo.
- PlantExternalLink com identidade única por integração/externalId, reserva DETACHED e índice parcial para somente um ACTIVE por Plant.
- Descobertas pendentes: novas identidades remotas não entram silenciosamente como usinas. ADMIN confirma importação ou vínculo; conflitos com identidade pertencente a outra Plant retornam 409, sem fusão/exclusão.
- Edição manual protegida por `revision`; exclusão explícita do override via `useRemote`. Omissão preserva valores; null é limpeza explícita quando o campo aceita null.
- Vínculo/desvínculo/reconexão administrativa, auditoria, pausa e arquivamento de integração. Não existe endpoint de edição de credenciais/conta; a nova configuração só aceita estado e revisão.
- Sync com allowlist, validação de lote/timestamp, snapshot remoto e amostra histórica. Não reativa DETACHED, não altera cliente/origem/overrides, não soma novamente energia de amostras repetidas e rejeita leitura anterior ou conflitante no mesmo timestamp.
- Coletores obsoletos são descartados pela revisão da integração. Sync, vínculo/desvínculo e avaliação de alertas compartilham transação e lock de catálogo no PostgreSQL. A versão inicial serializa as gravações do catálogo; chamadas externas ocorrem fora do lock. Isso prioriza integridade sobre paralelismo e pode exigir locks mais granulares se o volume crescer.
- FKs de integração/usina/alertas/vínculos passam a restringir exclusão; desvinculação não apaga histórico nem marca alertas como recuperação.
- React: rota `/usinas`, cadastro/edição, origem de campos, revisão de descobertas e associação explícita, pausa/reativação, desvinculação e reconexão pelo histórico. CLIENT tem somente leitura; backend mantém guards como autoridade.
- Visão geral percorre páginas e diferencia ausência de leitura de zero. Telemetria com mais de 60 minutos é apresentada como antiga, com métricas correntes nulas; a amostra permanece armazenada. A janela inicial alinha-se à regra atual de comunicação e está centralizada em `TELEMETRY_MAX_AGE_MS`.

## Contratos

O cadastro de novas usinas, inclusive por importação, exige cliente responsável. Consulte o [cadastro unificado de clientes e contas](CADASTRO_UNIFICADO.md) para primeiro acesso, seleção do titular e contratos atuais.

O envelope de listagem e os campos efetivos existentes foram mantidos. `integrationId`, `externalId` e `integration` agora podem ser nulos nas manuais/desvinculadas; continuam como projeção de compatibilidade do vínculo ativo. O vínculo é a autoridade de identidade remota; não há dual-write com o binário antigo. Novos campos de leitura: `origin`, `revision`, `monitoring`, `metadataSources` e `activeLink`.

Estados de monitoramento: UNLINKED, PAUSED, WAITING, STALE, ACTIVE. Não são novos valores do enum de saúde; `status` mantém o contrato existente e assume UNKNOWN quando não existe leitura corrente utilizável.

| Método/rota sob `/api`                                   | Perfil         | Corpo/uso                                                                                    |
| -------------------------------------------------------- | -------------- | -------------------------------------------------------------------------------------------- |
| POST `/plants`                                           | ADMIN/OPERATOR | `name` e `clientId` obrigatórios; demais campos opcionais                                    |
| PATCH `/plants/:id`                                      | ADMIN/OPERATOR | `revision`, campos editados e/ou `useRemote` com chaves de metadados                         |
| DELETE `/plants/:id`                                     | ADMIN/OPERATOR | Sem corpo. Exclusão completa e auditada; 204 após commit.                                    |
| POST `/plants/:id/external-link`                         | ADMIN          | `integrationId`, `externalId`, `revision` da Plant; `discoveryRevision` para descoberta nova |
| POST `/plants/:id/external-link/detach`                  | ADMIN          | `revision`, `reason` (3 a 500 caracteres)                                                    |
| GET `/plants/:id/external-links`                         | ADMIN          | Histórico de identidades e estado da integração, sem credenciais                             |
| GET `/integrations/:id/discoveries`                      | ADMIN/OPERATOR | Paginação existente; somente descobertas pendentes                                           |
| POST `/integrations/:id/discoveries/:discoveryId/import` | ADMIN          | `revision` da descoberta; confirmação de novo cadastro                                       |
| PATCH `/integrations/:id`                                | ADMIN          | `revision` e `enabled`, ou `archive: true` para arquivo definitivo                           |
| DELETE `/integrations/:id`                               | ADMIN          | Sem corpo. Exclusão completa e auditada da integração; 204 após commit.                      |
| POST `/plants/:id/demo`                                  | ADMIN          | `revision` da Plant. Gera dados simulados (30 dias + leituras atuais) para usina sem fonte.  |

Consultas de usinas, vínculo de cliente, auth e ações existentes permanecem. A resposta de sync mantém `usinasSincronizadas`/`alertas` e acrescenta `descobertasPendentes`/`identidadesReservadas`: descobertas não contam como usinas. Não há autoimportação habilitada por padrão. Importações confirmadas são idempotentes pela identidade; não existe fusão automática de duplicatas já materializadas.

Exemplo de edição:

```json
{ "revision": 3, "name": "Nome cadastrado", "city": null, "useRemote": ["capacityKwp"] }
```

Não enviar o mesmo campo simultaneamente como valor manual e em `useRemote`. Para reconectar uma identidade DETACHED da mesma Plant, enviar seus IDs e a revisão atual da Plant; não é exigida nova descoberta. A tela pode consultar esses IDs em Ver vínculos.

### Exclusão definitiva e auditoria

A rotina transacional de remoção da usina é compartilhada com a [exclusão integral de clientes e contas CLIENT](EXCLUSAO_CONTAS_CLIENTES.md), sem transações separadas por usina.

ADMIN e OPERATOR excluem diretamente em **Usinas → Detalhes**, após confirmação no modal. CLIENT não vê o botão e recebe 403 pelo backend. Não há solicitações, aprovações, senha adicional ou arquivamento. O modal informa o nome salvo, a remoção permanente dos dependentes e eventuais alterações não salvas. Durante a requisição, confirmação, cancelamento e edição ficam bloqueados. Sucesso redireciona para `/usinas` e refaz a listagem; erros mantêm o modal aberto para nova tentativa.

O endpoint `DELETE /api/plants/:id` valida UUID, autenticação e papel. Respostas: 204 no sucesso; 400 para UUID inválido; 401 sem sessão; 403 para CLIENT; 404 para inexistente; 409 para conflitos de concorrência ou dependências inesperadas. Detalhes do PostgreSQL não saem nas respostas.

A transação Prisma usa o lock compartilhado do catálogo e `FOR UPDATE` na usina. Registra o evento independente `PLANT_DELETED`, reserva as identidades externas e remove explicitamente: AlertEmail → AlertEvent → Alert → Measurement → Inverter → AlertPolicy → PlantDiscovery → PlantAuditEvent → PlantExternalLink → Plant. Qualquer falha reverte também auditoria, reservas e revisões. Clientes, usuários, integrações, configurações globais e dados das outras usinas são preservados. FKs não foram convertidas indiscriminadamente para Cascade.

`SecurityAuditEvent` mantém UUID, nome salvo, ID e papel do responsável, horário UTC do banco e requestId, sem FK para a usina. Eventos operacionais `PlantAuditEvent` são apagados junto com ela. Auditorias de segurança anteriores continuam independentes.

O trigger de AlertEvent continua impedindo UPDATE e DELETE comuns. A nova migration permite DELETE somente para a usina indicada em configuração local da transação, com `PLANT_DELETED` gravado pela própria transação e papel ADMIN/OPERATOR. Não desabilita triggers globalmente. E-mails em estado SENDING causam 409 até terminar o envio; os demais são bloqueados por linha para coordenar com o worker SKIP LOCKED. Nenhum e-mail é enviado pelos testes.

### Histórico de migrations limpo

Em 29/11/2026 foram removidas as três pastas vazias (`20261129010000_plant_deletion_audit`, `20261129020000_plant_deletion_approvals` e `20261129030000_plant_equipment_simplification`), que nunca tiveram `migration.sql`, nunca foram aplicadas e não eram rastreadas pelo git. Com isso, `npm run db:deploy -w apps/api` volta a funcionar sem a cópia temporária do histórico citada acima: o comando aplicou as 15 migrations do zero num PostgreSQL temporário, e `prisma migrate status` no banco principal informou "Database schema is up to date!". Os avisos anteriores sobre esses diretórios vazios valem só como registro histórico. Continue conferindo destino e backup antes de aplicar migrations em banco com dados.

### Dados de demonstração para usinas manuais

Toda leitura precisa de uma fonte (um vínculo com uma integração). `POST /api/plants/:id/demo` (somente ADMIN, corpo `{ "revision": n }`) liga uma usina sem fonte ativa a uma integração DEMO interna, chamada **Demonstração (usinas manuais)**, criada na primeira ativação e reaproveitada nas seguintes. Em **Usinas → Detalhes**, o botão "Gerar dados de demonstração" abre um modal de confirmação.

- **Requisitos:** usina sem vínculo ativo, com potência instalada (kWp) maior que zero e `revision` atual. Integração de demonstração pausada retorna 409: reative-a em Configurações.
- **O que é gerado:** 30 dias de histórico e a leitura atual, tudo numa transação. O histórico são intervalos de 15 minutos com sol, com `periodStartAt`/`periodEnergyKwh` sem sobreposição, que é o formato que os relatórios de energia somam. A soma dos intervalos de um dia é a energia do dia.
- **Curva:** `demo-solar.ts` é determinístico: potência = 80% da capacidade × fator do dia (0,55 a 1,00, simula dias nublados) × seno entre 6h e 18h (America/Sao_Paulo). O acumulado total usa fórmula fechada, então histórico e leituras ao vivo se encaixam sem guardar estado.
- **Ao vivo:** a integração é sincronizada pelo agendador ou pelo botão Sincronizar. No modo `usinas-manuais` (marcado nas credenciais cifradas) o sync lê as usinas vinculadas, com a capacidade delas, e completa os intervalos que faltam desde a última coleta, no máximo 30 dias.
- **Simulado:** todas as medições têm `isSimulated = true`, como em qualquer integração DEMO (relatórios e alertas as tratam como simuladas).
- **Desligar:** use Desvincular na lista de usinas. O histórico fica no vínculo desvinculado, e ativar de novo reativa o mesmo vínculo sem duplicar leituras. Para excluir a integração de demonstração é preciso desvincular antes as usinas manuais (regra da exclusão de integração).
- **Auditoria:** evento `DEMO_ENABLE` na auditoria operacional da usina.

Não há migration: usa apenas tabelas e colunas existentes. Cobertura: `apps/api/src/providers/demo/demo-solar.spec.ts`, `apps/api/test/demo-plants.e2e-spec.ts` (PostgreSQL isolado) e o teste de interface em `apps/painel/tests/catalogo.test.cjs`.

### Exclusão definitiva de integração

`DELETE /api/integrations/:id` (somente ADMIN) remove a integração numa única transação, com o lock do catálogo e `FOR UPDATE` na integração. Qualquer falha reverte tudo.

- Usinas **IMPORTED** com vínculo ativo na integração são excluídas por inteiro, pela mesma rotina da exclusão de usina (medições, inversores, alertas, política, descobertas e auditoria operacional).
- Usina de cadastro **MANUAL** ainda vinculada bloqueia a operação com 409 e lista os nomes: desvincule-a antes.
- Usinas que só têm vínculo **DESVINCULADO** são mantidas; perdem apenas esse vínculo e as medições vindas da integração, e recebem o evento `INTEGRATION_DELETED` na auditoria operacional.
- Inversores importados desta integração em usinas mantidas, ou e-mails de alerta em estado SENDING, também retornam 409.
- Alertas da integração (por exemplo, falha de sincronização), descobertas e reservas de sincronização são removidos. O evento `INTEGRATION_DELETED` fica em `security_audit_events` com ID e papel do administrador.

A migration `20261129060000_delete_integration` só substitui a função `alert_event_immutable()`: acrescenta uma segunda exceção, limitada à integração indicada em `solarsystem.deleting_integration_id`, com auditoria `INTEGRATION_DELETED` do ADMIN gravada na mesma transação. Fora disso o histórico de alertas continua imutável. Nenhuma tabela, coluna ou dado foi alterado. Foi aplicada ao banco principal em 29/11/2026, após backup (`%LOCALAPPDATA%/SolarSystem/backups/integration-deletion-2026-11-29T19-04-45/`). Cobertura: `apps/api/test/integration-deletion.e2e-spec.ts`, executado por `node apps/api/test/run-plant-deletion-postgres.cjs`.

No painel, **Configurações → Integrações** mostra "Excluir integração" (ADMIN), inclusive para integrações arquivadas, com modal de confirmação.

**Prevenção de recriação:** `plant_sync_exclusions` contém somente a chave composta integrationId/externalId, sem cadastro, snapshot, telemetria, nome, credencial ou FK para a usina. Identidades de vínculos ACTIVE/DETACHED e descobertas exclusivas são reservadas permanentemente. Sync ignora essas identidades, sem recriar descobertas; importação e vinculação também respeitam a reserva. A revisão da integração aumenta para invalidar coletas já em voo, mantendo as demais usinas e a conta habilitadas. O projeto oferece somente o adaptador DEMO; nada depende de comportamento presumido de fornecedores externos. Uma nova identidade remota será tratada como nova: o sistema não consegue inferir que o fornecedor trocou o identificador da mesma instalação.

**Estado inicial verificado em 29/11/2026:** branch `feat/modelo-inversor-usina`, HEAD `ff95d38`, com alterações locais anteriores. O banco já registrava como aplicadas as migrations até `20261125010000_alerts_reporting` e também `20261129040000_preserve_plant_audit_identity`. A 040000 já estava aplicada antes desta tarefa; seu arquivo local não versionado foi preservado. Os diretórios 010000/020000/030000 citados pelo solicitante estão vazios, sem migration.sql, e não aparecem como aplicados. Não foram reutilizados nem executados.

**Nova migration:** `20261129050000_complete_plant_deletion`, validada em PostgreSQL isolado e posteriormente aplicada ao banco principal após autorização explícita. Acrescenta duas colunas opcionais em security_audit_events (eventos antigos permanecem intactos), cria a reserva técnica vazia e restringe a exceção do trigger ao contexto auditado. Não remove tabelas, dados ou constraints existentes. Nenhuma migration antiga foi editada. Não executar migrate deploy indiscriminadamente sobre diretórios locais antigos. A nova versão depende desta migration e de API, painel e Prisma Client compatíveis.

**Validação PostgreSQL real reproduzível:**

```powershell
node apps/api/test/run-plant-deletion-postgres.cjs
```

O executor cria um cluster PostgreSQL 17 em diretório temporário e porta livre, limitado a 127.0.0.1, sem ler .env ou usar o banco principal; aplica somente arquivos SQL existentes e executa os E2E de isolamento/exclusão via Prisma e HTTP. Encerra o cluster no finally e conserva os arquivos/logs temporários como evidência. Requer os binários em C:/Program Files/PostgreSQL/17/bin ou POSTGRES_BIN. A autenticação trust vale somente para esse cluster descartável local; não usá-lo como serviço persistente.

Os casos abrangem ADMIN/OPERATOR com histórico completo, CLIENT/401/UUID/404, remoção de inversores/medições/eventos/e-mails/políticas/descobertas/auditoria operacional, preservação de outra usina e conta, auditoria independente, rollback, exclusões simultâneas, sync em voo, supressão e bloqueio de revinculação, imutabilidade fora da exclusão e notificação em envio. Testes Playwright de confirmação/cancelamento, foco, alterações pendentes, envio único, erros, carregamento, perfis e listagem usam API interceptada e navegação isolada.

**Resultados executados em 29/11/2026:**

| Verificação                          | Resultado                                                                            |
| ------------------------------------ | ------------------------------------------------------------------------------------ |
| API unitária                         | 193 aprovados                                                                        |
| E2E geral                            | 119 aprovados; os 13 dependentes de PostgreSQL foram executados separadamente abaixo |
| PostgreSQL 17 isolado, Prisma e HTTP | 13 aprovados; migration também preservou fixtures anteriores à sua aplicação         |
| SQL PostgreSQL WASM                  | 11 aprovados                                                                         |
| Painel no Microsoft Edge isolado     | 14 aprovados, incluindo modal mobile e axe                                           |
| `npm run check`                      | Formatação, typecheck de API/painel e lint aprovados                                 |
| `npm run build`                      | API e painel aprovados                                                               |

O Chromium padrão não estava instalado; a suíte de interface passou com BROWSER_CHANNEL=msedge. Dois leitores de migrations dos testes SQL foram ajustados para ignorar diretórios sem migration.sql, sem editar migrations antigas. O executor PostgreSQL temporário aplica SQL diretamente apenas no cluster que ele mesmo criou; não altera o estado de migrations de instâncias existentes.

**Arquivos envolvidos na entrega:**

- Banco: `apps/api/prisma/schema.prisma` e a nova `apps/api/prisma/migrations/20261129050000_complete_plant_deletion/migration.sql`. O arquivo 040000 anterior permanece intacto, já aplicado e ainda não versionado no estado recebido.
- API: `apps/api/src/plants/plants.controller.ts`, `plants.service.ts`, `catalog-transaction.ts` e `plant-catalog.service.ts`.
- Painel: `apps/painel/src/paginas/UsinaDetalhes.tsx`; preservados os ajustes locais relacionados em `Usinas.tsx` e `apps/painel/src/estilos.css`.
- Testes: `apps/api/src/plants/plant-catalog.service.spec.ts`; `apps/api/test/permissions.e2e-spec.ts`, `tenant-isolation.e2e-spec.ts`, `run-plant-deletion-postgres.cjs`, `core-integrity.test.cjs`, `alerts-reports.test.cjs`; `apps/painel/tests/carregamento.test.cjs`.
- Documentação: este arquivo.

**Aplicação autorizada no banco principal em 29/11/2026:**

1. Conferidos destino `localhost:5432/solarsystem`, schema public, estado das migrations e seus checksums.
2. Gerado backup consistente com pg_dump em formato custom, SHA-256 e listagem do arquivo. O backup foi restaurado sem erros em um cluster PostgreSQL 17 separado, limitado a 127.0.0.1 e encerrado após a verificação.
3. A migration foi ensaiada na cópia restaurada. Contagens e hashes do conteúdo das tabelas anteriores permaneceram iguais, desconsiderando somente as duas novas colunas opcionais da auditoria.
4. Aplicada somente `20261129050000_complete_plant_deletion` via Prisma migrate deploy, usando cópia temporária do schema e do histórico com arquivos SQL existentes. Os diretórios vazios 010000/020000/030000 não foram executados. O lock do catálogo coordenou a aplicação com os escritores da aplicação.
5. Confirmados registro de aplicação e checksum, duas colunas de auditoria, nova tabela vazia e função transacional de proteção de AlertEvent. Contagens e hashes dos dados existentes permaneceram iguais; a única mudança esperada nos registros anteriores foi a entrada no controle de migrations.
6. Verificações HTTP: API `/api/health` retornou 200, `/api/plants` sem autenticação retornou 401 e o painel `/usinas` retornou 200. O painel servido contém a confirmação e a permissão de OPERATOR. Não foi excluída nenhuma usina real para demonstração.

Backup e evidências locais: `%LOCALAPPDATA%/SolarSystem/backups/plant-deletion-2026-11-29T14-16-51-065Z/`. Arquivos: `solarsystem-before-complete-plant-deletion.dump`, `.dump.sha256`, `archive-list.txt`, `verification.json`, `migration-deploy.log` e `application-result.json`. A cópia restaurada está encerrada. O backup contém dados do sistema e deve ser mantido em armazenamento privado.

Não houve reset, db push, sobrescrita de .env, alteração de migrations antigas, commit, push, merge ou alteração na main. A autorização posterior permitiu a migration no banco principal; a implementação e os testes anteriores foram realizados sem alterá-lo.

## Cadastro obrigatório, CEP verificado e coordenadas simuladas

Sem migration: usa as colunas e restrições existentes (`plants_postal_code_check`, `plants_coordinates_check`).

### Campos obrigatórios do cadastro (criação)

Todos são validados no painel **e** na API (`criarUsinaSchema`), com a mensagem de cada campo em `erros: [{ campo, mensagem }]`.

| Campo                    | Regra                                                                      |
| ------------------------ | -------------------------------------------------------------------------- |
| Nome da usina            | Texto, mínimo de 2 caracteres, sem só espaços                              |
| Potência instalada (kWp) | Número finito, maior que zero                                              |
| Tipo de instalação       | Um valor do sistema (GROUND, ROOFTOP, HYBRID, CARPORT, FLOATING, OTHER)    |
| CEP                      | 8 dígitos, existente, nunca sequência artificial (00000-000, 11111-111...) |
| Logradouro               | Texto, sem só espaços                                                      |
| Cidade e UF              | Obrigatórias, UF brasileira, e coerentes com o CEP                         |
| Latitude e longitude     | Números finitos, -90 a 90 e -180 a 180, nunca `0, 0`                       |
| Cliente                  | Obrigatório e existente (regra anterior, mantida)                          |

Opcionais, como antes: potência nominal, inclinação, início da operação, número, complemento e observações.

### CEP: serviço, máscara e consistência

- **Serviço:** ViaCEP (`https://viacep.com.br/ws/{cep}/json/`). Escolhido por distinguir com clareza "CEP não existe" (HTTP 200 com `erro`) de falha do serviço (rede, tempo limite, 4xx/5xx, resposta fora do formato). Quem consulta é a **API**, nunca o navegador.
- **Rota:** `GET /api/cep/:cep` (ADMIN e OPERATOR, no máximo 30 consultas por minuto por usuário): 200 com `{ cep, logradouro, bairro, cidade, uf }`, 400 formato inválido, 404 inexistente, 503 não foi possível verificar.
- **Consistência:** o serviço guarda resultados em memória (24 h para encontrados, 10 min para inexistentes, falhas nunca), compartilha consultas simultâneas do mesmo CEP, usa tempo limite de 3,5 s e confere que o CEP devolvido é o consultado. **Não verificado nunca vira "válido"**: com o serviço fora do ar a criação retorna 503 com a mensagem "Não foi possível verificar o CEP agora" (exceção `ServicoExternoIndisponivelException`, única cuja mensagem o filtro global de erros deixa passar).
- **Na criação e na edição**, a API consulta o CEP **fora da transação do catálogo**, recusa cidade ou UF que contradigam o CEP (sem acento nem caixa), grava o CEP em 8 dígitos e a cidade com o nome oficial do serviço.
- **Formulário:** máscara `00000-000` (só dígitos, hífen automático, limite de 8, apagar normalmente); consulta com os 8 dígitos; cancela a consulta anterior se o CEP muda; preenche cidade e UF (travadas, "Definida pelo CEP") e sugere o logradouro quando o serviço o informa, sem sobrescrever o que a pessoa digitou; mostra "Consultando CEP...", "CEP encontrado", "CEP não encontrado" ou "Tentar novamente"; foca o primeiro campo com erro; erros ficam junto de cada campo.

### Edição e cadastros antigos incompletos

`PATCH /plants/:id` aplica as mesmas regras **apenas aos campos enviados** e nunca aceita esvaziar um campo obrigatório. O CEP só é consultado se CEP, cidade ou UF mudam. Um CEP antigo, não alterado e que o serviço não reconhece não bloqueia a edição de outros dados.

Estratégia de regularização, sem apagar nem inventar informação: a página da usina mostra "Cadastro incompleto: faltam ..." e a equipe preenche quando puder. Relatório somente leitura dos registros a regularizar:

```sql
SELECT id, name, concat_ws(', ',
  CASE WHEN capacity_kwp IS NULL THEN 'potência' END, CASE WHEN installation_type IS NULL THEN 'tipo' END,
  CASE WHEN postal_code IS NULL THEN 'CEP' END, CASE WHEN street IS NULL THEN 'logradouro' END,
  CASE WHEN city IS NULL THEN 'cidade' END, CASE WHEN state IS NULL THEN 'UF' END,
  CASE WHEN latitude IS NULL THEN 'coordenadas' END) AS falta
FROM plants
WHERE capacity_kwp IS NULL OR installation_type IS NULL OR postal_code IS NULL OR street IS NULL
   OR city IS NULL OR state IS NULL OR latitude IS NULL
ORDER BY name;
```

### Coordenadas simuladas das usinas DEMO (Vale do Jequitinhonha)

- **Municípios** (todos da mesorregião "Jequitinhonha" do IBGE): Araçuaí (3103405), Almenara (3101706), Jequitinhonha (3135803), Itaobim (3133303), Medina (3141405), Capelinha (3112307), Minas Novas (3141801), Turmalina (3169703), Pedra Azul (3148707), Rubim (3156601) e Jacinto (3134707). O adaptador DEMO passa a gerar usinas só nessas cidades (antes havia uma cidade que não é município).
- **Verificação geográfica:** cada ponto é sorteado **dentro do contorno oficial** do município (malhas do IBGE, em `demo-geo-dados.ts`, com fonte e data), com folga mínima de 1,5 km da divisa. Não há caixa retangular. Os testes confirmam que o centro conhecido de cada cidade cai dentro do respectivo contorno e que cidades vizinhas ao Vale (como Teófilo Otoni) ficam de fora.
- **Estabilidade:** o sorteio é determinístico (a mesma semente e a mesma usina geram sempre o mesmo ponto) e a posição é gravada em `plants.latitude/longitude` na importação. Sincronizações e reinícios não a alteram. Dois pontos nunca coincidem.
- **Quando se aplica:** só na **importação** de uma descoberta DEMO (`PlantCatalogService.apply`, usina nova). A localização viaja no snapshot (`latitude`/`longitude` opcionais). Vincular uma usina existente a uma descoberta **não** altera suas coordenadas, e a coleta nunca as sobrescreve. Usinas de cadastro manual, mesmo as que recebem leituras simuladas, nunca recebem coordenadas fictícias.
- **Usinas DEMO já existentes sem coordenadas:** `npm run db:backfill-demo-coordinates -w apps/api` (ensaio por padrão; `-- --apply` grava). Elegíveis: origem IMPORTED, vínculo com integração DEMO e identidade `DEMO2-NNN`, sem latitude nem longitude, com cidade entre os municípios acima. O resto é listado como "ignorada". Grava com o lock do catálogo, sobe a `revision` e registra `DEMO_COORDINATES` na auditoria. **Faça backup antes de gravar num banco com dados.**

Cobertura: `demo-geo.spec.ts`, `demo-localizacao.spec.ts`, `cep.service.spec.ts`, `plants-validacao.spec.ts`, `demo-coordinates.e2e-spec.ts` e `plants-cadastro.e2e-spec.ts` (PostgreSQL isolado, com o CEP simulado), `validacao-usina.test.cjs` e `cadastro-usina.test.cjs` (painel). A matriz de autorização (`permissions.e2e-spec.ts`) inclui `/cep/:cep`.

## Migration e implantação

Arquivo: `apps/api/prisma/migrations/20261124010000_plant_catalog/migration.sql`.

É uma expansão transacional: novas estruturas/índices, IDs de compatibilidade opcionais e substituição das cascatas por restrições. O backfill cria um vínculo para cada Plant atual, sem mudar UUID, cliente, datas, métricas ou Alert. Snapshot remoto não inclui credenciais. Os valores existentes são conservadoramente preservados em overrides; seguir novamente a plataforma exige remover o override explicitamente. Cada cadastro recebe evento de auditoria da linha de base.

Antes de aplicar, o responsável deve:

1. Conferir destino e backup restaurável, registros inseridos fora do fluxo normal e validade dos metadados (nome, UF, capacidades e IDs externos). Não remover dados para fazer validação passar.
2. Ensaio em cópia/ambiente isolado e conferência das contagens, vínculos e histórico. O teste embarcado descrito abaixo não conhece os registros reais.
3. Planejar janela sem os escritores antigos/sync. Não manter binário antigo gravando no novo catálogo.
4. Aplicar somente após autorização específica ao banco escolhido, gerar o Prisma Client e publicar backend/painel compatíveis juntos. Não há comando automático de migration no `dev`.
5. Após manuais criadas, rollback não pode ser apenas voltar o binário antigo, que exige integração para toda Plant. Preservar novos dados e preferir correção para frente/versão compatível.

Nenhum dado de `apps/web`/localStorage foi importado. Conciliação de duplicatas materializadas e migração do legado continuam trabalhos separados, com preservação e aprovação próprias. A integração continua suportando somente DEMO.

## Validação reproduzível sem banco real

Com dependências instaladas e Prisma Client gerado:

```powershell
npm run typecheck
npm run lint:check
npm run test:api
npm run test:e2e
npm run build
```

Testes de domínio cobrem overrides/nulos, timestamp, identidade, atualização sem alterar cliente/origem, vínculo/reconexão, reserva DETACHED, revisões e descarte de coleta obsoleta. Os E2E usam Prisma controlado; não iniciam AppModule/scheduler nem leem `.env`.

Teste de interface com API interceptada e navegador isolado (precisa das dependências de `apps/web/tests`):

```powershell
$env:BROWSER_CHANNEL = 'msedge'
node --test apps/painel/tests/catalogo.test.cjs
Remove-Item Env:BROWSER_CHANNEL
```

Esse teste cria cadastro, revisa descoberta e vincula sem duplicar, verificando reflow em 1366, 683, 390 e 320 px. Não é um teste completo de integração com banco nem autenticação real no navegador.

Teste opcional de DDL/backfill com PostgreSQL WASM em memória, sem servidor, URL de banco ou credenciais. A ferramenta fica fora do monorepo e não é dependência de produção:

```powershell
# Exemplo: pasta temporária escolhida fora do repositório
npm install --prefix C:/temp/solarsystem-sql-check --ignore-scripts --no-audit --no-fund @electric-sql/pglite
$env:PGLITE_MODULE_PATH = 'C:/temp/solarsystem-sql-check/node_modules/@electric-sql/pglite'
node --test apps/api/test/plant-migration.test.cjs
Remove-Item Env:PGLITE_MODULE_PATH
```

O teste aplica o histórico de DDL numa instância descartável em memória, insere fixtures e aplica a nova migration somente nela. Confere preservação de campos/alertas, unicidade de identidade inclusive DETACHED, vários históricos com somente um ACTIVE e restrições contra exclusão em cascata. Não comprova carga/concorrência multiprocessos num servidor PostgreSQL real.

Resultado desta implementação: 57 testes unitários e 41 E2E HTTP aprovados, além do teste de DDL/backfill em memória e do fluxo React no Edge. TypeScript, ESLint sem correção, builds da API/painel e formatação dos arquivos alterados também passaram. A migration SQL é aplicada uma vez pelo histórico do Prisma; não executar o arquivo manualmente repetidas vezes. O índice parcial e os CHECKs customizados precisam ser preservados em migrations futuras.

A validação do código foi feita com Node 24.22.3; `.nvmrc` continua apontando Node 26. Banco do usuário, configuração HTTPS de produção e migração dos cadastros reais não foram exercitados. O aviso experimental de VM Modules no Jest permanece esperado.

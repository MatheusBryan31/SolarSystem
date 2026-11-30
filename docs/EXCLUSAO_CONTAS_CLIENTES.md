# Exclusão definitiva de usuários e clientes

> **Registro histórico (etapa anterior).** Este documento foi escrito numa etapa anterior; o conteúdo técnico pode continuar valendo como referência detalhada, mas, em caso de divergência, prevalece a documentação vigente. O protótipo HTML (`apps/web`), os comandos `test:web` e a página independente de Inversores citados aqui foram **descontinuados e removidos** (o histórico permanece no Git). A documentação vigente está no [README](../README.md): INSTALACAO, ARQUITETURA, API, BANCO_DE_DADOS, SEGURANCA e TESTES_HOMOLOGACAO.

## Escopo e estado inicial

Em 29/11/2026, a branch inspecionada era `feat/modelo-inversor-usina`, HEAD `ff95d38`, com alterações locais anteriores de exclusão de usinas e cadastro unificado. Essas alterações foram preservadas. O PostgreSQL principal foi consultado somente para leitura: as 14 migrations concluídas, até `20261129050000_complete_plant_deletion`, apresentavam checksums iguais aos arquivos locais. As FKs reais confirmaram Restrict nos dependentes das usinas e SetNull no reconhecimento de alertas por usuário.

Anteriormente, DELETE de cliente bloqueava registros com usuários ou usinas e somente ADMIN podia chamá-lo. Não havia DELETE de usuário. A implementação atual substitui esse bloqueio por uma operação explícita de negócio compartilhada: remover uma conta CLIENT equivale a remover o cliente correspondente e todas as suas usinas. Desativação continua disponível para administração de acesso, mas não substitui a exclusão definitiva.

## Permissões e endpoints

| Operação                               | ADMIN                                | OPERATOR                             | CLIENT |
| -------------------------------------- | ------------------------------------ | ------------------------------------ | ------ |
| DELETE `/api/users/:id`, alvo OPERATOR | Permitido                            | 403                                  | 403    |
| DELETE `/api/users/:id`, alvo CLIENT   | Permitido; exclui o cliente completo | Permitido; exclui o cliente completo | 403    |
| DELETE `/api/users/:id`, alvo ADMIN    | 403                                  | 403                                  | 403    |
| DELETE `/api/clients/:id`              | Permitido; exclui o cliente completo | Permitido; exclui o cliente completo | 403    |

O servidor obtém o responsável pela sessão, valida UUID e revalida o perfil/estado da conta dentro da transação após adquirir os locks. Corpo da requisição não determina perfil ou propriedade. Os decorators de DELETE `/users/:id` permitem a entrada de ADMIN/OPERATOR, e o serviço restringe novamente pelo perfil real do alvo. Os outros métodos de Usuários continuam exclusivos de ADMIN.

Respostas: 204 sem corpo no sucesso; 400 para identificador inválido; 401 sem sessão válida; 403 para operação proibida; 404 para alvo inexistente; 409 para vínculos ambíguos, dependências inesperadas, notificação em envio ou conflitos de concorrência. Detalhes internos do PostgreSQL não são expostos.

## Uma operação para cliente e conta CLIENT

`AccountDeletionService` é usado pelos dois controllers. `removerUsuario` identifica o perfil do alvo dentro da transação; quando for CLIENT, chama a mesma rotina interna utilizada por `removerCliente`. Não há chamada HTTP interna nem transações independentes por usina.

A transação única adquire os advisory locks na ordem catálogo → contas e bloqueia as linhas de cliente, contas associadas e usinas com FOR UPDATE. Essa ordem coordena os escritores existentes de cadastro, mudança de perfil, vínculo comercial, importação e sincronização. O bloqueio do cliente também impede novos dependentes por FK; os bloqueios das contas e usinas impedem transferência de vínculos durante a remoção. A rotina de usina ainda confere o titular esperado antes de remover seus dados.

É exigida associação inequívoca com uma conta CLIENT. Cliente sem conta, com múltiplas contas ou com uma conta ADMIN/OPERATOR vinculada indevidamente retorna 409 sem exclusões. Conta CLIENT sem cliente válido também não é removida por suposição. Esses casos legados devem ser revisados explicitamente; a operação não escolhe automaticamente qual conta apagar e não remove contas da equipe por consequência.

Para cada usina exclusivamente pertencente ao cliente, `deletePlant` executa a rotina já existente de exclusão integral: reserva suas identidades remotas, invalida coletas antigas pela revisão da integração, grava PLANT_DELETED no mecanismo de segurança existente e remove AlertEmail → AlertEvent → Alert → Measurement → Inverter → AlertPolicy → PlantDiscovery → PlantAuditEvent → PlantExternalLink → Plant. Depois de remover todas as usinas, a transação remove a conta CLIENT e o cadastro Client.

Qualquer falha, inclusive na última exclusão de Client ou em uma notificação em envio na última usina, reverte usinas, conta, cliente, reservas técnicas, revisões e auditoria. A operação de cliente tem limite transacional de 60 segundos; o limite da exclusão individual de usina permanece em 15 segundos. Volumes que excedam o limite exigem avaliação operacional; não há limpeza parcial como fallback.

## Exclusão de OPERATOR e históricos

Somente ADMIN remove uma conta OPERATOR. A operação apaga a linha User, incluindo hash de senha, digest de recuperação e validade do token. Não percorre recursos por autoria e não remove clientes, plantas, inversores ou integrações que o técnico cadastrou ou administrava.

A FK existente de `Alert.acknowledgedById` torna nula apenas a referência à conta removida. O alerta, seu estado e seu histórico permanecem. Identificadores históricos independentes, como `AlertEvent.actorId`, `PlantAuditEvent.actorId`, `Inverter.archivedById` e registros de segurança, permanecem como atribuição histórica, sem FK obrigatória para User. Não foi criado módulo de auditoria nem tela nova; os triggers técnicos existentes continuam registrando exclusões de User e Client na mesma transação.

O AuthGuard consulta o banco em toda requisição protegida. Após o commit, a conta não existe, e cookies/JWTs emitidos anteriormente recebem 401. Login passa a recusar a conta, e tokens de recuperação não encontram um usuário elegível. Não existe cadastro separado de refresh tokens ou sessões que precise ser removido.

## Integrações e recursos compartilhados

O cliente pode possuir várias usinas na mesma conta de integração. A conta de integração, credenciais, habilitação, configurações globais de notificações e dados dos demais clientes são preservados. Exclusões não são filtradas por nome, e-mail do destinatário ou autoria do técnico.

O mecanismo existente `plant_sync_exclusions` mantém somente integrationId/externalId, sem cadastro ou histórico operacional do cliente. Todas as identidades ativas ou reservadas das usinas removidas permanecem suprimidas. Uma coleta em voo é invalidada; nas seguintes, essas identidades não recriam usinas nem descobertas. Outras usinas da integração continuam sincronizando. Não foi necessário acrescentar mecanismo ou estrutura de banco.

## Interface

As abas atuais foram mantidas. ADMIN vê Excluir somente em usuários OPERATOR/CLIENT; contas ADMIN não recebem a ação. ADMIN e OPERATOR veem Excluir cliente na aba Clientes. CLIENT não recebe ações de exclusão.

Um modal nativo informa o nome do alvo, a abrangência da remoção, a irreversibilidade e a recomendação de backup. Excluir CLIENT, por qualquer aba, informa a remoção de todas as usinas e históricos. Excluir OPERATOR informa que clientes, usinas e históricos serão preservados. Há Cancelar e Excluir definitivamente, foco inicial no cancelamento, indicador de carregamento e erro com possibilidade de tentar novamente. Durante a requisição, os botões e o fechamento por Escape ficam bloqueados, e o controle de operação impede duplicidade. Sucesso fecha o modal/editor e recarrega a listagem, voltando à primeira página.

## Backup antes de uma exclusão real

Antes de excluir dados importantes, gere um backup consistente do PostgreSQL e valide sua restauração. O modal recomenda essa preparação, mas a aplicação não consegue comprovar a existência do arquivo: não há aprovação de terceiros, senha adicional ou arquivamento substituindo a exclusão.

1. Confirme a instância e o banco corretos e use armazenamento privado, fora do repositório. Não exponha a URL com senha em comandos, logs ou documentação.
2. Use pg_dump em formato custom (`-Fc`) para obter um snapshot consistente. Confira término sem erros, tamanho, hash SHA-256 e a listagem com pg_restore `--list`.
3. Restaure em uma instância isolada, com pg_restore `--exit-on-error`, e confira os dados, relacionamentos e condições de recuperação. A listagem do arquivo, sozinha, não comprova restauração.
4. Guarde o arquivo, hash e evidência de restauração de acordo com a política de retenção. Somente então confirme a remoção do alvo escolhido.
5. Se precisar recuperar dados após uma exclusão confirmada, planeje a restauração preservando escritas posteriores ao backup. Não restaure indiscriminadamente sobre o banco principal em uso.

## Arquivos envolvidos e validação

- Novos: `apps/api/src/accounts/account-deletion.service.ts`, `account-deletion.module.ts` e `apps/api/src/plants/delete-plant.ts`.
- API: `apps/api/src/clients/clients.controller.ts`, `clients.module.ts` e `clients.service.ts`; `apps/api/src/users/users.controller.ts` e `users.module.ts`; `apps/api/src/plants/plants.service.ts` e `catalog-transaction.ts`.
- Interface: `apps/painel/src/paginas/Cadastros.tsx`, usando os estilos existentes de ação destrutiva e diálogo.
- Testes: `apps/api/src/clients/clients.service.spec.ts`, `apps/api/test/permissions.e2e-spec.ts`, `tenant-isolation.e2e-spec.ts`, `core-integrity.test.cjs` e `apps/painel/tests/carregamento.test.cjs`.
- Documentação: este arquivo, `README.md` e links nos documentos relacionados.

Os testes de integridade usam PostgreSQL 17 em uma instância temporária, porta livre e fixtures descartáveis, sem ler .env ou conectar ao banco principal. O executor existente é `node apps/api/test/run-plant-deletion-postgres.cjs`. O navegador usa API interceptada; os testes de autenticação e integridade usam Prisma e HTTP reais na instância isolada. Não foram realizadas exclusões reais, envios reais de e-mail, migrations no banco principal, mudanças de schema/.env, commits, push, merge ou troca de branch nesta etapa.

Resultados efetivamente executados em 29/11/2026:

| Verificação                                | Resultado                                                                                                                           |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| Unitários da API                           | 188 aprovados; os testes da política antiga de bloqueio de cliente foram substituídos por casos da nova operação no PostgreSQL real |
| Matriz e E2E gerais da API                 | 121 aprovados; casos PostgreSQL executados separadamente                                                                            |
| PostgreSQL 17 isolado, Prisma e HTTP       | 33 aprovados                                                                                                                        |
| Testes SQL PostgreSQL WASM                 | 11 aprovados                                                                                                                        |
| Interface no Edge                          | 20 aprovados; as quatro confirmações novas foram verificadas novamente após incluir a recomendação de backup                        |
| Formatação, typecheck da API/painel e lint | Aprovados por `npm run check`                                                                                                       |
| Builds de API e painel                     | Aprovados                                                                                                                           |
| API e painel locais, somente GET           | `/api/health`, `/clientes` e `/usuarios`: HTTP 200                                                                                  |
| Migrations no banco principal              | 14 concluídas, checksums preservados, sem nova aplicação                                                                            |

Os casos novos cobrem ADMIN excluindo OPERATOR sem remover recursos; ADMIN/OPERATOR excluindo CLIENT pelas duas rotas; cliente com zero, uma e várias usinas; todos os dependentes; preservação de terceiros e configurações globais; proteção de ADMIN; tentativas por CLIENT, OPERATOR e anônimos; IDs inválidos/inexistentes; cookies, login e recuperação após exclusão; associações legadas ambíguas; rollback na última remoção e com notificação em envio; exclusões simultâneas; cadastro durante exclusão; coleta em voo e prevenção de recriação, mantendo outra usina sincronizando. As regressões do cadastro unificado e da exclusão individual de usinas continuam aprovadas.

O schema e as migrations existentes já atendem à operação; nenhuma migration adicional é necessária. Os principais limites operacionais são os vínculos legados ambíguos, os envios de notificação em andamento e o tempo máximo da transação, sempre com erro e rollback integral. A próxima exclusão real deve ser precedida do backup recomendado acima; nenhum cliente, técnico ou usina real foi usado como teste.

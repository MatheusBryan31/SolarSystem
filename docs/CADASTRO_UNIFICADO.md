# Cadastro unificado de clientes e contas de acesso

> **Registro histórico (etapa anterior).** Este documento foi escrito numa etapa anterior; o conteúdo técnico pode continuar valendo como referência detalhada, mas, em caso de divergência, prevalece a documentação vigente. O protótipo HTML (`apps/web`), os comandos `test:web` e a página independente de Inversores citados aqui foram **descontinuados e removidos** (o histórico permanece no Git). A documentação vigente está no [README](../README.md): INSTALACAO, ARQUITETURA, API, BANCO_DE_DADOS, SEGURANCA e TESTES_HOMOLOGACAO.

## Responsabilidades e relacionamentos

`Client` representa os dados cadastrais do titular e seu relacionamento comercial com as usinas. `User` representa autenticação, perfil e estado de acesso. `Plant` representa a instalação monitorada. As entidades permanecem separadas porque desativar uma conta não deve remover o cadastro comercial, a usina ou seu histórico.

O novo fluxo cria um cliente e uma conta `CLIENT` associada em uma única operação. Um cliente pode ser responsável por várias usinas; cada nova usina precisa de exatamente um cliente existente. As contas `ADMIN` e `OPERATOR` continuam sendo administradas em Usuários e não recebem vínculo comercial.

Não foi necessária nova migration: foram reutilizados `User.clientId`, `Plant.clientId`, a unicidade de `User.email` e as chaves estrangeiras existentes. O relacionamento físico permite dados legados e contas da equipe sem cliente. A cardinalidade de uma conta CLIENT por cliente e a obrigatoriedade de responsável em novas usinas são regras dos serviços da aplicação. Escritas diretas por SQL, seeds ou sistemas externos precisam respeitar essas regras; não foram adicionados triggers ou constraints que invalidem silenciosamente registros legados.

## Cadastro e primeiro acesso

ADMIN e OPERATOR usam **Clientes → Novo cliente**. Nome e e-mail são obrigatórios; documento e telefone continuam opcionais. O e-mail é normalizado, e sua existência é verificada em usuários e clientes, sem diferenciar maiúsculas/minúsculas. Um conflito retorna 409; coincidência de e-mail nunca associa automaticamente duas entidades.

A transação Prisma cria Client e User, com perfil fixo CLIENT e vínculo explícito. O mesmo advisory lock usado nos escritores de contas serializa operações concorrentes, incluindo novos e-mails. Uma falha reverte também a auditoria transacional. A resposta não contém hash de senha, token ou credenciais.

O hash inicial é calculado a partir de um segredo criptográfico aleatório, desconhecido pelo operador e pelo cliente. Nenhuma senha temporária conhecida é gravada, exibida ou enviada. Após o commit, a aplicação solicita as instruções pelo mecanismo de recuperação de senha existente, que usa token aleatório de 32 bytes, digest SHA-256 persistido, validade de 15 minutos e consumo atômico em uso único. O token fica no fragmento do link, é removido da barra de endereço pela página e não é registrado em logs.

O usuário define sua senha em `/redefinir-senha` e entra pelo login existente. Esse processo não modifica automaticamente credenciais de contas antigas. O envio ocorre fora da transação de cadastro: falha de SMTP não desfaz o cliente nem cria outra conta. O cadastro informa que as instruções foram solicitadas, sem afirmar entrega ao destinatário.

Se o e-mail não chegar, a equipe pode usar **Enviar instruções de acesso**, ou o cliente pode usar **Recuperar senha**. Um link vigente não é substituído repetidamente; após expiração pode ser emitido outro. Falha de envio limpa o digest correspondente e permite nova solicitação. A emissão assíncrona pode ser interrompida se o processo encerrar após o commit; recuperação e reenvio são os caminhos de retomada. SMTP_URL, PASSWORD_RESET_FROM e WEB_ORIGIN precisam estar corretamente configurados. Os testes usam mailer controlado e não enviam e-mails reais.

Em Usuários não existe mais outra opção de criação de CLIENT. O backend também rejeita esse perfil no POST `/users` e impede converter uma conta da equipe em CLIENT por PATCH. A conta CLIENT vinculada não pode ser transferida, desvinculada ou elevada a outro perfil por esse fluxo, preservando o cadastro correspondente. ADMIN mantém a administração de ativação e senha. Alterações explícitas de nome/e-mail são sincronizadas entre as duas entidades na mesma transação; mudança de e-mail revoga sessões e links anteriores.

## Cadastro de usinas

Em **Usinas → Cadastrar usina**, o responsável é obrigatório. A seleção permite pesquisar nome, e-mail ou documento e percorre todas as páginas da lista de clientes. A opção **Cadastrar novo cliente** abre o mesmo formulário unificado em um modal, mantém o rascunho da usina e seleciona automaticamente o cliente recém-criado. Cancelar fecha o modal sem alterar o rascunho.

O frontend e o backend rejeitam cliente ausente, nulo, inválido ou inexistente. A alteração do vínculo comercial também não permite remover o responsável. Não são criados clientes fictícios. Conforme a decisão explícita do solicitante, a importação de uma descoberta como nova usina também exige selecionar um cliente: somente o contrato de cadastro foi ajustado, preservando coleta, adaptador e atualização das usinas já vinculadas. Repetir uma importação concluída preserva o vínculo existente.

## Contratos e segurança

A exclusão de contas CLIENT e de seus cadastros utiliza agora a mesma operação integral, incluindo todas as usinas e dependências. Consulte [exclusão de contas e clientes](EXCLUSAO_CONTAS_CLIENTES.md) para as permissões, o tratamento de históricos e a preparação de backup.

Todas as rotas abaixo ficam sob `/api` e mantêm autenticação por cookie e proteção CSRF nas escritas.

| Rota                                                     | Permissão e comportamento                                                                                              |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| POST `/clients`                                          | ADMIN/OPERATOR; nome e e-mail obrigatórios; cria cliente e conta; 201 no sucesso, 409 em duplicidade                   |
| PATCH `/clients/:id`                                     | ADMIN/OPERATOR; atualiza cadastro e identidade da conta vinculada atomicamente; não aceita perfil ou senha             |
| POST `/clients/:id/first-access`                         | ADMIN/OPERATOR; 202 ao solicitar instruções para a única conta CLIENT ativa; não cria outra conta                      |
| GET `/clients` e `/clients/:id`                          | CLIENT limitado ao próprio cadastro; a listagem CLIENT permanece mínima; metadados da conta ficam disponíveis à equipe |
| POST `/users`                                            | ADMIN; mantém criação de ADMIN/OPERATOR; CLIENT deve usar POST `/clients`                                              |
| PATCH `/users/:id`                                       | ADMIN; mantém administração das contas e as proteções do último administrador; não cria CLIENT por conversão de perfil |
| POST `/plants`                                           | ADMIN/OPERATOR; exige clientId UUID de cliente existente                                                               |
| PATCH `/plants/:id/client`                               | ADMIN/OPERATOR; exige novo responsável válido; não aceita null                                                         |
| POST `/integrations/:id/discoveries/:discoveryId/import` | ADMIN; corpo `{ revision, clientId }`; valida cliente antes de criar a usina                                           |
| POST `/auth/password/forgot`, `/reset` e `/login`        | Contratos existentes preservados, com limitação de tentativas e respostas sanitizadas                                  |

As consultas de usinas, medições, inversores, alarmes e relatórios continuam aplicando o clientId obtido da sessão, sem confiar em identificadores enviados pelo navegador. CLIENT não administra clientes, convites ou usuários de terceiros. OPERATOR não ganha acesso à administração de usuários ou meios de elevar privilégios pelo cadastro de cliente. FKs impedem referências a clientes inexistentes; conflitos concorrentes revertem a transação.

## Dados existentes e diagnóstico

Em 29/11/2026 foram inspecionados branch `feat/modelo-inversor-usina`, HEAD `ff95d38` e as alterações locais anteriores, preservadas. A consulta somente de leitura ao PostgreSQL principal encontrou zero casos nas categorias: clientes sem conta CLIENT, clientes com múltiplas contas CLIENT, contas CLIENT sem cliente válido, contas da equipe vinculadas a cliente, usinas sem cliente válido, e-mails repetidos entre usuários, e-mails repetidos entre clientes e correspondências de e-mail com vínculos ambíguos. Os checksums das 14 migrations aplicadas coincidiram com os arquivos locais.

Nenhuma conta, usina, credencial ou vínculo real foi reparado ou alterado automaticamente. Se forem encontrados casos legados em outro ambiente, devem ser revisados individualmente: não criar conta por coincidência de e-mail, não escolher um titular arbitrário e não redefinir senhas existentes. Múltiplas contas de um mesmo cliente bloqueiam alterações ambíguas. O estado de acesso aparece na listagem; casos sem associação única são indicados como necessidade de revisão.

Nenhuma migration foi criada ou aplicada nesta tarefa. As migrations 040000 e 050000 de exclusão de usinas pertencem ao trabalho anterior e já estavam aplicadas quando esta tarefa começou. Seus arquivos, o schema existente, as configurações .env e a funcionalidade de exclusão foram preservados. Nenhum dado real foi excluído e nenhum e-mail real foi enviado durante os testes.

## Verificação e manutenção

Os testes PostgreSQL usam uma instância temporária em porta livre, sem .env ou conexão com o banco principal. O executor existente foi reutilizado e a suíte ampliada para validar cadastro unificado, primeiro acesso, falha de e-mail, concorrência, rollback e os contratos de importação. Também executa as regressões anteriores de exclusão e isolamento.

```powershell
npm run test:api
npm run test:e2e
node apps/api/test/run-plant-deletion-postgres.cjs
npm run test:sql
$env:BROWSER_CHANNEL = 'msedge'
npm run test:painel
Remove-Item Env:BROWSER_CHANNEL
npm run check
npm run build
```

As verificações de interface usam API interceptada; as verificações de integridade e autenticação executam Prisma, NestJS e PostgreSQL reais isolados. O envio real ao provedor SMTP não faz parte da validação automatizada. As rotas públicas de recuperação continuam com resposta genérica para evitar enumeração de contas.

Resultados efetivamente executados em 29/11/2026:

| Verificação                          | Resultado                                                                                          |
| ------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Unitários da API                     | 193 aprovados                                                                                      |
| E2E gerais                           | 120 aprovados; os casos PostgreSQL são executados separadamente                                    |
| PostgreSQL 17 isolado, Prisma e HTTP | 21 aprovados, incluindo regressões de exclusão e isolamento                                        |
| SQL PostgreSQL WASM                  | 11 aprovados                                                                                       |
| Interface no Microsoft Edge          | 15 aprovados, incluindo modal mobile, axe, cancelamento, duplicidade e preservação de rascunho     |
| `npm run check`                      | Formatação, typecheck de API/painel e lint aprovados                                               |
| Build de API e painel                | Aprovados                                                                                          |
| Verificação local sem escrita        | API `/api/health` e painel `/usinas`: HTTP 200; histórico de 14 migrations e checksums preservados |

Arquivos alterados nesta etapa:

- API de clientes: `apps/api/src/clients/clients.schemas.ts`, `clients.service.ts`, `clients.controller.ts`, `clients.module.ts`; exportação de PasswordService em `apps/api/src/auth/auth.module.ts`.
- Contas e usinas: `apps/api/src/users/users.service.ts`; `apps/api/src/plants/plants.schemas.ts`, `plants.service.ts` e `plant-catalog.service.ts`. Na importação, somente os contratos de cadastro em `apps/api/src/integrations/integrations.schemas.ts`, `integrations.controller.ts` e `integrations.service.ts`.
- Painel: novo `apps/painel/src/componentes/CadastroCliente.tsx`; `apps/painel/src/paginas/Cadastros.tsx`, `UsinaDetalhes.tsx` e `Usinas.tsx`.
- Testes: `clients.service.spec.ts`, `users.service.spec.ts`, `plants.service.spec.ts`, `plant-details.spec.ts`, `plant-catalog.service.spec.ts` e `integrations.service.spec.ts` nos respectivos módulos; `apps/api/test/app.e2e-spec.ts`, `permissions.e2e-spec.ts` e `tenant-isolation.e2e-spec.ts`; `apps/painel/tests/carregamento.test.cjs`, `catalogo.test.cjs` e `paginas.test.cjs`.
- Documentação: `README.md`, `docs/IMPLEMENTACAO_USINAS.md` e este documento.

O schema, as migrations e os ajustes de exclusão de usinas já presentes no início permaneceram preservados. Não houve commit, push, merge ou troca de branch.

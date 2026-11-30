# Documentação do sistema

## Contextualização e problema

Empresas e equipes que administram usinas fotovoltaicas para vários clientes costumam espalhar as informações: clientes em planilhas, equipamentos em cadastros soltos, leituras em portais de cada fabricante e alarmes em e-mails. Isso dificulta saber, em um só lugar, **quais usinas estão gerando, quais têm problema e para quem reportar**. O cliente final, por sua vez, só quer ver as próprias usinas.

## Objetivos

1. Centralizar clientes, usinas, equipamentos, medições, alarmes e relatórios.
2. Dar a cada perfil só o que lhe cabe (equipe técnica gerencia; cliente consulta o que é seu).
3. Detectar e tratar problemas (alarmes) a partir das medições armazenadas.
4. Emitir relatórios confiáveis (gráficos, CSV, PDF) a partir de dados persistidos.
5. Manter integridade e segurança dos dados, com uma arquitetura que permita integrar fabricantes reais no futuro.

## Público-alvo e perfis

| Perfil     | Quem é                            | Pode                                                                                                                                                                            |
| ---------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ADMIN`    | Administrador da empresa          | Tudo: usuários, integrações, vínculos externos, exclusões, arquivar inversores, gerar dados DEMO, configurar alertas e notificações.                                            |
| `OPERATOR` | Técnico/operador                  | Clientes, usinas e inversores (cadastrar/editar/excluir usina), reconhecer e resolver alarmes, consultar tudo. Sem gestão de usuários; em integrações só consulta e sincroniza. |
| `CLIENT`   | Dono das usinas (conta de acesso) | Somente consulta de **suas** usinas, inversores, medições, alarmes e relatórios.                                                                                                |

A matriz técnica completa está em [API.md](API.md#endpoints-e-permissões).

## Escopo do MVP

**Dentro:** autenticação e perfis; clientes e usuários; usinas (cadastro validado, mapa, edição, exclusão segura); inversores como equipamento da usina; integrações com o provedor **DEMO** (telemetria simulada); medições persistidas; alarmes com ciclo de vida; relatórios por período (gráficos, CSV, PDF); painel React responsivo, com tema claro/escuro.

**Fora (evolução futura):** integração com fabricantes reais (Sungrow, Growatt, Huawei, Deye/Solarman, GoodWe...), cadastro público de contas, aplicativo móvel nativo, notificações push, cache/filas e escalabilidade horizontal.

## Requisitos funcionais

| Id   | Requisito                                                                                                       |
| ---- | --------------------------------------------------------------------------------------------------------------- |
| RF01 | Entrar com e-mail e senha, sair (revogando a sessão) e trocar/recuperar a senha.                                |
| RF02 | Gerenciar usuários (ADMIN): cadastrar, editar, ativar/desativar, excluir, definir perfil.                       |
| RF03 | Gerenciar clientes: cadastrar (com conta de acesso CLIENT), editar, excluir com seus dados.                     |
| RF04 | Cadastrar usina com dados técnicos, endereço (CEP verificado) e coordenadas; editar; excluir; buscar e filtrar. |
| RF05 | Vincular a usina a um cliente responsável (obrigatório).                                                        |
| RF06 | Gerenciar inversores da usina a partir de um catálogo de modelos; arquivar.                                     |
| RF07 | Cadastrar integrações, sincronizar, pausar/arquivar/excluir; importar usinas descobertas.                       |
| RF08 | Receber e armazenar medições; indicar origem simulada (DEMO).                                                   |
| RF09 | Avaliar regras e abrir alarmes; reconhecer, resolver e consultar histórico.                                     |
| RF10 | Gerar relatórios por período e usina; exportar CSV e PDF.                                                       |
| RF11 | Visão geral: indicadores, ranking de geração, status, mapa e alertas.                                           |
| RF12 | Configurar políticas de alerta e notificações por e-mail (ADMIN).                                               |

## Requisitos não funcionais

- **Segurança:** autenticação por cookie `HttpOnly`, autorização no servidor, isolamento entre clientes, validação rigorosa, criptografia das credenciais ([SEGURANCA.md](SEGURANCA.md)).
- **Integridade:** restrições, triggers e transações no PostgreSQL ([BANCO_DE_DADOS.md](BANCO_DE_DADOS.md)).
- **Usabilidade e acessibilidade:** confirmação em operações destrutivas, mensagens por campo, foco visível e navegação por teclado, contraste verificado por axe-core nos dois temas (WCAG 2.2 AA como referência prática, **sem alegar conformidade integral**).
- **Responsividade:** utilizável em desktop, tablet e celular (menu em gaveta e tabelas em cartões no celular).
- **Manutenibilidade:** módulos, tipagem estrita, testes automatizados, Prettier/ESLint.
- **Portabilidade:** instalação local em Windows 10/11, sem Docker obrigatório ([INSTALACAO.md](INSTALACAO.md)).
- **Desempenho:** proporcional ao MVP (paginação, índices); limites conhecidos em [ARQUITETURA.md](ARQUITETURA.md#decisões-e-limites).

## Regras de negócio principais

- Toda usina tem **cliente responsável**; campos obrigatórios: nome, potência instalada (> 0), tipo de instalação (**Telhado** ou **Solo**), CEP, logradouro, cidade, UF e coordenadas. O CEP é **verificado** em serviço externo; CEPs artificiais são recusados.
- Cliente novo cria **uma única** conta `CLIENT`; e-mail e CPF/CNPJ não se repetem.
- Inversor só aceita **modelos do catálogo** (três; **definitivos pendentes**, hoje demonstrativos) e identidade única `(fabricante, série)` mesmo após arquivar.
- **Excluir uma usina** remove seus dados dependentes de forma atômica, preserva a auditoria e impede que a usina reapareça na sincronização; o usuário é avisado de que é irreversível.
- **Ausência de leitura não é zero:** sem medição atual, a interface mostra "—"/"Sem dados", não 0 kW.
- Dados do provedor DEMO são **simulados**, sempre identificados, e nunca disparam notificações reais.
- Edições usam controle de concorrência (`revision`): quem edita com dados desatualizados recebe conflito (409).
- Alarmes seguem um ciclo controlado (aberto → reconhecido → resolvido) e o histórico é imutável.
- `CLIENT` nunca vê dados de outro cliente.

## O que é real e o que é simulado

O provedor **DEMO** simula **somente a origem** da telemetria. Todo o resto é real:

| Aspecto                               | É real? | Como se comprova                                                                                                                                                                                               |
| ------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Integração entre front-end e back-end | **Sim** | O painel chama a API por HTTP com cookie e CSRF; testes de navegador verificam as requisições e a API é testada com HTTP real (supertest).                                                                     |
| Persistência no banco de dados        | **Sim** | Tudo é gravado no PostgreSQL; `persistencia.e2e-spec.ts` consulta a API e o banco, reinicia a aplicação e consulta de novo.                                                                                    |
| Processamento das regras de negócio   | **Sim** | Validações, escopo por cliente, regras de alarme (`alert-rules.ts`), agregações e relatórios rodam no servidor; `seed-demo-dados.e2e-spec.ts` mostra a regra real abrindo um alarme a partir de dados do DEMO. |
| **Origem da telemetria**              | **Não** | O adaptador `providers/demo/demo.adapter.ts` **gera** leituras (curva solar por data e localização). Não vêm de inversores nem de fabricantes.                                                                 |

Consequências implementadas: as medições do DEMO são gravadas como simuladas (`is_simulated`, garantido por CHECK no banco); a interface mostra "Leituras simuladas · DEMO" e os relatórios/PDF avisam "CONTÉM DADOS SIMULADOS (DEMO)"; o DEMO **nunca** dispara notificações reais; e a **ausência de leitura** aparece como "—"/"Sem dados", nunca como geração zero.

**Fabricantes reais:** nenhum arquivo ou documento do projeto afirma que a integração com fabricantes reais faça parte do MVP combinado, então ela foi registrada como **evolução futura**. Isso é uma **suposição não confirmada**: se for requisito obrigatório do professor, o projeto **não pode ser declarado concluído** sem um adaptador real (a arquitetura de adaptadores já está pronta para isso).

## Fluxos principais

1. **Operação:** operador entra → cadastra cliente → cadastra usina (com inversores) → consulta a usina → acompanha medições e alarmes → gera relatório.
2. **Cliente:** entra → vê suas usinas no mapa e na lista → consulta geração, alarmes e relatórios das suas usinas.
3. **Administração:** ADMIN cria integração DEMO → gera dados → acompanha sincronização → configura alertas/e-mails.

Passo a passo para o usuário em [MANUAL_USUARIO.md](MANUAL_USUARIO.md).

## Limitações

Telemetria simulada; catálogo de inversores provisório; e-mails dependem de SMTP; mapa e CEP dependem de internet; logout encerra todas as sessões do usuário; vulnerabilidades moderadas apenas em ferramentas de desenvolvimento. Lista completa no [README](../README.md#limitações-do-mvp) e em [AUDITORIA_FINAL.md](AUDITORIA_FINAL.md).

## Evoluções futuras

Adaptadores de fabricantes reais; coleta paralela e filas; cache dos indicadores da Visão Geral; sessões por aparelho; CSP e limitação geral de requisições no proxy; rotina de backup automatizada; OpenAPI caso o projeto passe a gerar contratos a partir de um único esquema.

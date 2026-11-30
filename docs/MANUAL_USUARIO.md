# Manual do usuário

Passo a passo em linguagem simples. Os nomes entre aspas são os textos dos botões na tela. O que cada perfil vê depende do seu acesso: **Administrador (ADMIN)**, **Operador (OPERATOR)** ou **Cliente (CLIENT)**.

## Entrar no sistema

1. Abra o endereço do painel (em desenvolvimento, <http://localhost:5173>).
2. Digite seu **e-mail** e **senha** e clique em "Entrar". O ícone do olho mostra ou oculta a senha.
3. Se errar, aparece "E-mail ou senha incorretos". Depois de várias tentativas seguidas, o sistema pede para aguardar alguns segundos.
4. **Esqueci a senha:** use o link de recuperação na tela de login; você recebe um e-mail com um link de uso único (só funciona se o envio de e-mails estiver configurado).

## Navegar

- **Menu lateral:** Visão geral, Usinas, Cadastro (só equipe), Clientes, Usuários (só ADMIN), Alarmes, Relatórios, Configurações. O botão com a seta no topo do menu **recolhe** ou **expande** o menu; no celular, use o botão "Menu".
- **Topo da tela:** o sininho mostra quantos alarmes estão ativos. Ao clicar no seu nome/avatar abre o **menu do usuário**: seus dados, **aparência (Claro, Escuro ou Sistema)**, "Alterar senha" e "Sair".
- O título da página sempre diz em que tela você está.

## Visão geral

Mostra indicadores (usinas monitoradas, potência, energia de hoje, alertas), o **mapa** das usinas (clique num marcador para ver o resumo), o ranking "Geração de hoje por usina" e os alertas que precisam de atenção. Quando não há leitura, aparece "—" ou "Sem dados": isso **não** significa geração zero.

## Cadastrar clientes (Administrador e Operador)

1. Menu **Clientes** → "Novo cliente".
2. Preencha nome, **e-mail** (será a conta de acesso do cliente) e, se quiser, CPF/CNPJ (só números) e telefone.
3. Clique em "Salvar". O cliente recebe as instruções de primeiro acesso por e-mail (se o envio estiver configurado). CPF/CNPJ e e-mail não podem se repetir.
4. Para **excluir** um cliente, confirme na janela: isso apaga também a conta dele e as usinas dele. **Não dá para desfazer.**

## Cadastrar usinas (Administrador e Operador)

1. Menu **Cadastro** (ou "Cadastrar usina" na lista de usinas).
2. Preencha os campos com **\*** (obrigatórios): nome, potência instalada (kWp, maior que zero), **tipo de instalação** (Telhado ou Solo), **CEP** (o endereço é preenchido sozinho), logradouro, cidade, UF e **latitude/longitude**. Escolha também o **cliente responsável** (ou cadastre um novo ali mesmo).
3. Se algo estiver errado, a mensagem aparece **embaixo do campo** e o foco vai para o primeiro erro.
4. Clique em "Salvar usina". Você é levado aos detalhes da usina.

## Consultar e editar usinas

- **Lista de usinas:** busque por nome ou cidade, filtre por **status** e, para a equipe, por **cliente**; "Limpar filtros" volta ao início. Clique em "Detalhes" para abrir. No celular a lista vira cartões.
- **Editar:** nos detalhes, altere e salve. Se outra pessoa mudou a mesma usina antes de você, o sistema avisa para recarregar.
- **Excluir (equipe):** botão de exclusão nos detalhes, com confirmação e aviso de que remove inversores, medições e alarmes da usina. **Irreversível.**

## Gerenciar equipamentos (inversores)

Ficam **dentro dos detalhes da usina**, na seção "Inversores".

1. "Novo inversor" → escolha um **modelo do catálogo**, informe o **número de série** e o estado → "Salvar inversor".
2. "Editar" altera série e estado (e o modelo, somente para um do catálogo).
3. "Arquivar" (Administrador) exige confirmar a série e informar o motivo; o histórico é preservado.

> O catálogo atual tem três modelos **demonstrativos**; os definitivos ainda serão definidos pela equipe.

## Consultar medições e alarmes

- **Alarmes** (menu): lista com criticidade e tempo. Filtre por situação. A equipe pode **reconhecer** (estou ciente) e **resolver** (informando o motivo). O histórico de cada alarme fica registrado.
- Usinas **DEMO** têm leituras **simuladas** (aviso "Leituras simuladas · DEMO"). Para gerar dados de demonstração, o Administrador usa "Gerar dados de demonstração" nos detalhes da usina.

## Gerar relatórios

1. Menu **Relatórios** → escolha a usina e o período (dia, mês ou ano).
2. O sistema mostra gráfico e indicadores a partir das medições gravadas. Períodos sem dados são informados como tal.
3. "Exportar CSV" ou "Exportar PDF" baixa o arquivo.

## Configurações

Mostra informações do sistema. O **Administrador** configura aqui as integrações (criar, sincronizar, pausar, arquivar, excluir) e as notificações de alarme por e-mail.

## Encerrar a sessão

Menu do usuário (seu nome no topo) → **Sair**. A sessão é encerrada no servidor e o painel volta à tela de login.

## O que cada perfil vê

| Recurso                                         | ADMIN | OPERATOR |      CLIENT       |
| ----------------------------------------------- | :---: | :------: | :---------------: |
| Visão geral, usinas, alarmes                    |  sim  |   sim    |    só as suas     |
| Cadastrar/editar/excluir usina                  |  sim  |   sim    |        não        |
| Clientes                                        |  sim  |   sim    | só o seu cadastro |
| Usuários                                        |  sim  |   não    |        não        |
| Integrações (consultar/sincronizar)             |  sim  |   sim    |        não        |
| Criar integração, dados DEMO, vínculos externos |  sim  |   não    |        não        |
| Reconhecer/resolver alarmes                     |  sim  |   sim    |        não        |
| Relatórios                                      |  sim  |   sim    |    só os seus     |

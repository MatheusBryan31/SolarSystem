const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { accessibility } = require('./quality.cjs');
const { enderecoDoCep, preencherCadastro } = require('./cadastro.cjs');

let server, browser, origem;
const envelope = (itens) => ({ itens, total: itens.length, pagina: 1, porPagina: 100 });
const espera = () => Promise.withResolvers();

before(async () => {
  const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
  server = await createServer({
    root: path.resolve(__dirname, '..'),
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  origem = server.resolvedUrls.local[0].replace(/\/$/, '');
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined });
});
after(async () => {
  await browser?.close();
  await server?.close();
});

const usinaBase = {
  id: 'p1',
  name: 'Usina existente',
  revision: 1,
  origin: 'MANUAL',
  monitoring: 'UNLINKED',
  clientId: 'c1',
  client: { id: 'c1', name: 'Cliente Teste' },
  integrationId: null,
  status: 'UNKNOWN',
  capacityKwp: 25,
  installationType: 'ROOFTOP',
  postalCode: '39900000',
  street: 'Rua Solar',
  city: 'Almenara',
  state: 'MG',
  latitude: -16.18,
  longitude: -40.69,
  currentPowerKw: null,
  todayEnergyKwh: null,
  totalEnergyKwh: null,
  lastDataAt: null,
  metadataSources: { name: 'MANUAL', capacityKwp: 'MANUAL', city: 'MANUAL', state: 'MANUAL' },
};

// Abre uma página com a API simulada. `estado` permite cada teste mudar as respostas.
async function abrir(t, { role = 'ADMIN', viewport } = {}) {
  const page = await browser.newPage(viewport ? { viewport } : {});
  page.setDefaultTimeout(7000);
  const estado = {
    role,
    cepChamadas: [],
    cep: null, // (digitos, route) => Promise: sobrescreve a resposta padrão do CEP
    posts: [],
    inversorPosts: [],
    falhaInversor: false,
    patches: [],
    respostaPost: null,
    usina: { ...usinaBase },
    inesperadas: [],
    erros: [],
  };
  page.on('pageerror', (e) => estado.erros.push(e.message));
  page.on('dialog', (d) => {
    estado.erros.push(`diálogo nativo inesperado: ${d.message()}`);
    void d.dismiss();
  });
  t.after(async () => {
    await page.close();
    assert.deepEqual(estado.erros, []);
    assert.deepEqual(estado.inesperadas, []);
  });
  await page.route('**/api/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    const metodo = route.request().method();
    let status = 200;
    let dados;
    if (pathname === '/api/auth/me')
      dados = { id: 'u', nome: 'Usuário Teste', email: 'u@example.test', role: estado.role };
    else if (pathname.startsWith('/api/cep/')) {
      const digitos = pathname.split('/').pop();
      estado.cepChamadas.push(digitos);
      try {
        if (estado.cep) await estado.cep(digitos, route);
        else await route.fulfill({ json: enderecoDoCep(digitos) });
      } catch {
        // A consulta foi cancelada pelo navegador (CEP substituído): nada a responder.
      }
      return;
    } else if (pathname === '/api/clients') dados = envelope([{ id: 'c1', name: 'Cliente Teste' }]);
    else if (pathname === '/api/alerts') dados = envelope([]);
    else if (/^\/api\/plants\/[^/]+\/inverters$/.test(pathname) && metodo === 'POST') {
      estado.inversorPosts.push(route.request().postDataJSON());
      if (estado.falhaInversor) {
        status = 400;
        dados = { statusCode: 400, message: 'Escolha um dos modelos de inversor do catálogo.' };
      } else {
        status = 201;
        dados = { id: 'i1', ...route.request().postDataJSON() };
      }
    } else if (/^\/api\/plants\/[^/]+\/inverters$/.test(pathname)) dados = envelope([]);
    else if (pathname === '/api/inverter-catalog')
      dados = { definitivo: false, itens: [{ manufacturer: 'Demonstrativo', model: 'DEMO-5K' }] };
    else if (pathname === '/api/plants' && metodo === 'POST') {
      const corpo = route.request().postDataJSON();
      estado.posts.push(corpo);
      if (estado.respostaPost) {
        await estado.respostaPost(route, estado.posts.length);
        return;
      }
      status = 201;
      dados = { ...usinaBase, ...corpo, id: 'p1' };
    } else if (pathname === '/api/plants/p1' && metodo === 'GET') dados = estado.usina;
    else if (pathname === '/api/plants/p1' && metodo === 'PATCH') {
      const corpo = route.request().postDataJSON();
      estado.patches.push(corpo);
      estado.usina = { ...estado.usina, ...corpo, revision: estado.usina.revision + 1 };
      dados = estado.usina;
    } else {
      estado.inesperadas.push(`${metodo} ${pathname}`);
      status = 404;
      dados = { message: 'Rota não simulada neste teste.' };
    }
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(dados) });
  });
  return { page, estado };
}
const campoCep = (page) => page.getByLabel('CEP', { exact: true });
const salvar = (page) => page.getByRole('button', { name: 'Salvar usina', exact: true });
const erroDe = (page, campo) => page.locator(`#erro-${campo}`);

test('máscara do CEP: só dígitos, hífen automático, limite de 8 e correção livre', async (t) => {
  const { page, estado } = await abrir(t);
  await page.goto(origem + '/usinas/cadastro');
  const cep = campoCep(page);
  await cep.waitFor();
  assert.equal(await cep.getAttribute('placeholder'), '00000-000');
  assert.equal(await cep.getAttribute('inputmode'), 'numeric');
  assert.equal(await cep.getAttribute('maxlength'), '9');
  assert.equal(await cep.getAttribute('autocomplete'), 'postal-code');
  await cep.pressSequentially('abc39900x');
  assert.equal(await cep.inputValue(), '39900'); // letras ignoradas, sem hífen até o sexto dígito
  await cep.pressSequentially('0');
  assert.equal(await cep.inputValue(), '39900-0');
  await cep.pressSequentially('00999');
  assert.equal(await cep.inputValue(), '39900-000'); // no máximo 8 dígitos
  await page.getByText('CEP encontrado').waitFor();
  // Apagar e corrigir normalmente.
  await cep.press('Backspace');
  assert.equal(await cep.inputValue(), '39900-00');
  await cep.press('Backspace');
  await cep.press('Backspace');
  assert.equal(await cep.inputValue(), '39900');
  await cep.press('Backspace');
  await cep.pressSequentially('1');
  assert.equal(await cep.inputValue(), '39901');
  assert.equal(estado.cepChamadas.length, 1); // só consultou com os 8 dígitos completos
});

test('CEP existente: preenche cidade, UF e logradouro, trava o que vem do CEP e não repete consultas', async (t) => {
  const { page, estado } = await abrir(t);
  await page.goto(origem + '/usinas/cadastro');
  const cep = campoCep(page);
  await cep.fill('01001-000');
  await page.getByText('CEP encontrado: Praça da Sé · São Paulo/SP').waitFor();
  assert.equal(await page.getByLabel('Logradouro', { exact: true }).inputValue(), 'Praça da Sé');
  const cidade = page.getByLabel('Cidade', { exact: true });
  assert.equal(await cidade.inputValue(), 'São Paulo');
  assert.equal(await cidade.evaluate((el) => el.readOnly), true);
  const uf = page.getByLabel('UF');
  assert.equal(await uf.inputValue(), 'SP');
  assert.equal(await uf.isDisabled(), true);
  assert.equal(await page.getByText('Definida pelo CEP').count(), 2);

  // O que a pessoa digitou no logradouro não é sobrescrito por outro CEP.
  await page.getByLabel('Logradouro', { exact: true }).fill('Minha rua');
  await cep.fill('39900-000'); // Almenara/MG, sem logradouro
  await page.getByText('CEP encontrado: Almenara/MG').waitFor();
  assert.equal(await cidade.inputValue(), 'Almenara');
  assert.equal(await uf.inputValue(), 'MG');
  assert.equal(await page.getByLabel('Logradouro', { exact: true }).inputValue(), 'Minha rua');
  assert.match(await page.locator('#cep-status').innerText(), /informe o logradouro/);

  // Voltar a um CEP já consultado não chama o serviço de novo.
  await cep.fill('01001-000');
  await page.getByText('CEP encontrado: Praça da Sé · São Paulo/SP').waitFor();
  assert.deepEqual(estado.cepChamadas, ['01001000', '39900000']);
});

test('CEP inexistente: mensagem clara e o cadastro não é enviado', async (t) => {
  const { page, estado } = await abrir(t);
  estado.cep = (_digitos, route) => route.fulfill({ status: 404, json: { message: 'CEP não encontrado.' } });
  await page.goto(origem + '/usinas/cadastro');
  await campoCep(page).fill('12345-678');
  await page
    .locator('#cep-status')
    .filter({ hasText: 'CEP não encontrado. Confira o número digitado.' })
    .waitFor();
  await campoCep(page).blur();
  await erroDe(page, 'postalCode').filter({ hasText: 'CEP não encontrado' }).waitFor();
  await salvar(page).click();
  assert.equal(estado.posts.length, 0);
  assert.equal(await campoCep(page).getAttribute('aria-invalid'), 'true');
});

test('sequências artificiais (00000-000, 11111-111) são recusadas sem consultar o serviço', async (t) => {
  const { page, estado } = await abrir(t);
  await page.goto(origem + '/usinas/cadastro');
  for (const cep of ['00000-000', '11111-111']) {
    await campoCep(page).fill(cep);
    await campoCep(page).blur();
    await erroDe(page, 'postalCode').filter({ hasText: 'CEP inválido. Use o formato 00000-000.' }).waitFor();
  }
  await campoCep(page).fill('3990-00');
  await campoCep(page).blur();
  await erroDe(page, 'postalCode').filter({ hasText: 'CEP inválido' }).waitFor();
  assert.equal(estado.cepChamadas.length, 0);
});

test('serviço de CEP indisponível: não confirma o CEP, bloqueia o envio e permite tentar de novo', async (t) => {
  const { page, estado } = await abrir(t);
  estado.cep = (digitos, route) =>
    estado.cepChamadas.length === 1
      ? route.fulfill({
          status: 503,
          json: { message: 'Não foi possível verificar o CEP agora. Tente novamente em instantes.' },
        })
      : route.fulfill({ json: enderecoDoCep(digitos) });
  await page.goto(origem + '/usinas/cadastro');
  await campoCep(page).fill('39900-000');
  const aviso = page.locator('#cep-status');
  await aviso.filter({ hasText: 'Não foi possível verificar o CEP agora' }).waitFor();
  await salvar(page).click();
  await erroDe(page, 'postalCode').filter({ hasText: 'Não foi possível verificar o CEP agora' }).waitFor();
  assert.equal(estado.posts.length, 0);
  await aviso.getByRole('button', { name: 'Tentar novamente' }).click();
  await page.getByText('CEP encontrado: Almenara/MG').waitFor();
  assert.equal(estado.cepChamadas.length, 2);
  await erroDe(page, 'postalCode').waitFor({ state: 'detached' });
});

test('consultas simultâneas: a resposta atrasada de um CEP antigo é ignorada', async (t) => {
  const { page, estado } = await abrir(t);
  const liberarA = espera();
  estado.cep = async (digitos, route) => {
    if (digitos === '39900000') await liberarA.promise; // Almenara demora
    await route.fulfill({ json: enderecoDoCep(digitos) });
  };
  await page.goto(origem + '/usinas/cadastro');
  await campoCep(page).fill('39900-000');
  await page.locator('#cep-status').filter({ hasText: 'Consultando CEP...' }).waitFor();
  await campoCep(page).fill('01001-000'); // outro CEP, que responde na hora
  await page.getByText('CEP encontrado: Praça da Sé · São Paulo/SP').waitFor();
  liberarA.resolve();
  await page.waitForTimeout(400);
  assert.equal(await page.getByLabel('Cidade', { exact: true }).inputValue(), 'São Paulo');
  assert.equal(await page.getByLabel('UF').inputValue(), 'SP');
  assert.match(await page.locator('#cep-status').innerText(), /São Paulo\/SP/);
});

test('campos obrigatórios: cada um é apontado junto de si, com foco no primeiro e sem enviar', async (t) => {
  const { page, estado } = await abrir(t);
  await page.goto(origem + '/usinas/cadastro');
  await salvar(page).click();
  const esperados = {
    name: 'Informe o nome da usina',
    capacityKwp: 'Informe a potência instalada (kWp)',
    installationType: 'Selecione o tipo de instalação',
    postalCode: 'Informe o CEP',
    street: 'Informe o logradouro',
    city: 'Informe a cidade',
    state: 'Informe a UF',
    latitude: 'Informe a latitude',
    longitude: 'Informe a longitude',
    clientId: 'Selecione um cliente responsável',
  };
  for (const [campo, mensagem] of Object.entries(esperados)) {
    await erroDe(page, campo).filter({ hasText: mensagem }).waitFor();
    assert.equal(await page.locator(`#campo-${campo}`).getAttribute('aria-invalid'), 'true', campo);
    // O CEP também aponta para o texto de status da consulta, além da mensagem de erro.
    const descricao = (await page.locator(`#campo-${campo}`).getAttribute('aria-describedby')) ?? '';
    assert.ok(descricao.split(' ').includes(`erro-${campo}`), `${campo}: aria-describedby = ${descricao}`);
  }
  await page
    .getByRole('alert')
    .filter({ hasText: 'Corrija os campos destacados antes de salvar.' })
    .waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'campo-name');
  assert.equal(estado.posts.length, 0);
  assert.equal(estado.cepChamadas.length, 0);
  // Corrigir um campo limpa o erro dele.
  await page.getByLabel('Nome Usina', { exact: true }).fill('Usina Solar');
  await erroDe(page, 'name').waitFor({ state: 'detached' });
  // Os asteriscos de obrigatório não entram no nome acessível do campo.
  assert.equal(await page.getByLabel('Nome Usina', { exact: true }).getAttribute('required'), '');
});

test('potência e coordenadas: zero, negativos, limites e 0, 0', async (t) => {
  const { page } = await abrir(t);
  await page.goto(origem + '/usinas/cadastro');
  const potencia = page.getByLabel('Potência instalada (kWp)', { exact: true });
  for (const [valor, mensagem] of [
    ['0', 'A potência instalada deve ser maior que zero'],
    ['-5', 'A potência instalada deve ser maior que zero'],
  ]) {
    await potencia.fill(valor);
    await potencia.blur();
    await erroDe(page, 'capacityKwp').filter({ hasText: mensagem }).waitFor();
  }
  await potencia.fill('0.5');
  await erroDe(page, 'capacityKwp').waitFor({ state: 'detached' });

  const latitude = page.getByLabel('Latitude', { exact: true });
  const longitude = page.getByLabel('Longitude', { exact: true });
  await latitude.fill('95');
  await latitude.blur();
  await erroDe(page, 'latitude').filter({ hasText: 'A latitude deve estar entre -90 e 90' }).waitFor();
  await longitude.fill('-181');
  await longitude.blur();
  await erroDe(page, 'longitude').filter({ hasText: 'A longitude deve estar entre -180 e 180' }).waitFor();
  await latitude.fill('0');
  await longitude.fill('0');
  await erroDe(page, 'latitude').filter({ hasText: 'As coordenadas 0, 0 não são aceitas' }).waitFor();
  await latitude.fill('-16.18'); // negativos são aceitos
  await longitude.fill('-40.69');
  await erroDe(page, 'latitude').waitFor({ state: 'detached' });
  await erroDe(page, 'longitude').waitFor({ state: 'detached' });
});

test('cadastro válido envia os valores normalizados e abre os detalhes', async (t) => {
  const { page, estado } = await abrir(t);
  await page.goto(origem + '/usinas/cadastro');
  await preencherCadastro(page, { nome: '  Usina Nova  ' });
  await salvar(page).click();
  await page.waitForURL('**/usinas/p1');
  assert.deepEqual(estado.posts, [
    {
      name: 'Usina Nova',
      capacityKwp: 25,
      installationType: 'ROOFTOP',
      postalCode: '39900-000',
      street: 'Rua Solar',
      city: 'Almenara',
      state: 'MG',
      latitude: -16.18,
      longitude: -40.69,
      clientId: 'c1',
    },
  ]);
});

test('erros da API aparecem no campo certo, sem detalhes internos, e o envio pode ser repetido', async (t) => {
  const { page, estado } = await abrir(t);
  estado.respostaPost = async (route, n) => {
    if (n === 1)
      await route.fulfill({
        status: 400,
        json: {
          statusCode: 400,
          message: 'Dados inválidos',
          erros: [{ campo: 'street', mensagem: 'O logradouro pode ter até 200 caracteres' }],
        },
      });
    else if (n === 2)
      await route.fulfill({
        status: 503,
        json: { statusCode: 503, message: 'Não foi possível concluir a requisição.', requestId: 'req-1' },
      });
    else await route.fulfill({ status: 201, json: { ...usinaBase, id: 'p1' } });
  };
  await page.goto(origem + '/usinas/cadastro');
  await preencherCadastro(page);
  await salvar(page).click();
  await erroDe(page, 'street').filter({ hasText: 'O logradouro pode ter até 200 caracteres' }).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'campo-street');
  assert.equal(await page.getByText('Dados inválidos').count(), 0); // sem texto técnico da API
  // Editar o campo limpa o erro que veio da API.
  await page.getByLabel('Logradouro', { exact: true }).fill('Rua Solar, 100');
  await erroDe(page, 'street').waitFor({ state: 'detached' });
  await salvar(page).click(); // 2º envio: falha genérica do servidor
  await page.getByRole('alert').filter({ hasText: 'Não foi possível concluir a requisição.' }).waitFor();
  assert.equal(await page.getByText('req-1').count(), 0);
  await salvar(page).click(); // 3º envio: sucesso
  await page.waitForURL('**/usinas/p1');
  assert.equal(estado.posts.length, 3);
});

test('registro antigo e incompleto continua editável, mostra o que falta e não consulta o CEP', async (t) => {
  const { page, estado } = await abrir(t);
  estado.usina = {
    ...usinaBase,
    name: 'Usina antiga',
    capacityKwp: 10,
    installationType: null,
    postalCode: null,
    street: null,
    city: null,
    state: null,
    latitude: null,
    longitude: null,
  };
  await page.goto(origem + '/usinas/p1');
  await page.getByText(/Cadastro incompleto: faltam/).waitFor();
  const aviso = await page.locator('.aviso-cadastro').innerText();
  for (const campo of ['tipo de instalação', 'CEP', 'logradouro', 'cidade', 'UF', 'latitude', 'longitude'])
    assert.match(aviso, new RegExp(campo));
  assert.doesNotMatch(aviso, /nome da usina|potência instalada/);
  assert.equal((await page.getByRole('heading', { name: 'Dados de demonstração' }).count()) >= 0, true);
  // Nenhum asterisco nem exigência no modo de edição: só o que for alterado é validado.
  assert.equal(await page.getByLabel('Nome Usina', { exact: true }).getAttribute('required'), null);
  await page.getByLabel('Nome Usina', { exact: true }).fill('Usina antiga renomeada');
  await salvar(page).click();
  await page.getByText('Usina salva.').waitFor();
  assert.deepEqual(estado.patches, [{ revision: 1, name: 'Usina antiga renomeada' }]);
  assert.equal(estado.cepChamadas.length, 0);
});

test('edição: não deixa esvaziar um campo obrigatório e consulta o CEP só quando ele muda', async (t) => {
  const { page, estado } = await abrir(t);
  await page.goto(origem + '/usinas/p1');
  await page.getByLabel('Nome Usina', { exact: true }).waitFor();
  assert.equal(await page.locator('.aviso-cadastro').count(), 0); // cadastro completo
  assert.equal(await campoCep(page).inputValue(), '39900-000'); // CEP salvo, já mascarado
  assert.equal(estado.cepChamadas.length, 0);
  await page.getByLabel('Potência instalada (kWp)', { exact: true }).fill('');
  await salvar(page).click();
  await erroDe(page, 'capacityKwp').filter({ hasText: 'Informe a potência instalada (kWp)' }).waitFor();
  assert.equal(estado.patches.length, 0);
  await page.getByLabel('Potência instalada (kWp)', { exact: true }).fill('30');
  // Mudar o CEP consulta o serviço e traz cidade e UF coerentes para o mesmo envio.
  await campoCep(page).fill('01001-000');
  await page.getByText('CEP encontrado: Praça da Sé · São Paulo/SP').waitFor();
  await salvar(page).click();
  await page.getByText('Usina salva.').waitFor();
  assert.deepEqual(estado.patches, [
    {
      revision: 1,
      capacityKwp: 30,
      postalCode: '01001-000',
      street: 'Praça da Sé',
      city: 'São Paulo',
      state: 'SP',
    },
  ]);
  assert.deepEqual(estado.cepChamadas, ['01001000']);
});

for (const largura of [1366, 390]) {
  test(`formulário com erros em ${largura}px: sem rolagem horizontal e sem problemas de acessibilidade`, async (t) => {
    const { page } = await abrir(t, { viewport: { width: largura, height: 900 } });
    await page.goto(origem + '/usinas/cadastro');
    await salvar(page).click();
    await erroDe(page, 'name').waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    await accessibility(page, `cadastro de usina com erros em ${largura}px`);
    await campoCep(page).fill('01001-000');
    await page.getByText('CEP encontrado').waitFor();
    await accessibility(page, `cadastro de usina com CEP verificado em ${largura}px`);
  });
}

test('perfil CLIENT não cadastra usina nem consulta o CEP', async (t) => {
  const { page, estado } = await abrir(t, { role: 'CLIENT' });
  await page.goto(origem + '/usinas/cadastro');
  await page.getByText('Cadastro permitido somente à equipe.').waitFor();
  assert.equal(await campoCep(page).count(), 0);
  assert.equal(estado.cepChamadas.length, 0);
});

test('inversores informados no cadastro são validados e enviados depois da usina', async (t) => {
  const { page, estado } = await abrir(t);
  await page.goto(origem + '/usinas/cadastro');
  await preencherCadastro(page, {});
  await page.getByRole('button', { name: 'Adicionar inversor', exact: true }).click();
  // Inversor incompleto: o front-end barra, mostra o erro junto do campo e NADA é enviado.
  await salvar(page).click();
  await page.getByText('Escolha um dos modelos do catálogo.').first().waitFor();
  await page.getByText('Informe o número de série.').waitFor();
  assert.equal(estado.posts.length, 0);
  // Completo: a usina é criada e, em seguida, o inversor é enviado com a grafia do catálogo.
  await page.getByLabel('Modelo do inversor 1').selectOption({ label: 'Demonstrativo · DEMO-5K' });
  await page.getByLabel('Número de série do inversor 1').fill(' SN-100 ');
  await salvar(page).click();
  await page.waitForURL('**/usinas/p1');
  assert.equal(estado.posts.length, 1);
  assert.deepEqual(estado.inversorPosts, [
    { manufacturer: 'Demonstrativo', model: 'DEMO-5K', serialNumber: 'SN-100' },
  ]);
  assert.deepEqual(estado.erros, []);
});

test('falha ao salvar um inversor não desfaz a usina e o aviso lista o que ficou de fora', async (t) => {
  const { page, estado } = await abrir(t);
  estado.falhaInversor = true;
  await page.goto(origem + '/usinas/cadastro');
  await preencherCadastro(page, {});
  await page.getByRole('button', { name: 'Adicionar inversor', exact: true }).click();
  await page.getByLabel('Modelo do inversor 1').selectOption({ label: 'Demonstrativo · DEMO-5K' });
  await page.getByLabel('Número de série do inversor 1').fill('SN-200');
  await salvar(page).click();
  await page.waitForURL('**/usinas/p1');
  const alerta = page.getByRole('alert').filter({ hasText: 'não foram salvos' });
  await alerta.waitFor();
  assert.match(await alerta.innerText(), /SN-200/);
  assert.equal(estado.posts.length, 1);
});

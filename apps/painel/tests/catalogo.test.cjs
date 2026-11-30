const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { enderecoDoCep } = require('./cadastro.cjs');

test('React: cria manual, revisa descoberta, vincula sem duplicar e reflow móvel', async (t) => {
  const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
  const server = await createServer({
    root: path.resolve(__dirname, '..'),
    server: { host: '127.0.0.1', port: 0, strictPort: false },
  });
  await server.listen();
  t.after(() => server.close());
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // Confirmações usam modal da página; qualquer diálogo nativo é regressão.
  page.on('dialog', (dialog) => {
    errors.push(`diálogo nativo inesperado: ${dialog.message()}`);
    void dialog.dismiss();
  });
  const plants = [];
  const integration = {
    id: 'integration',
    name: 'Conta DEMO teste',
    enabled: true,
    archivedAt: null,
    revision: 0,
  };
  let discovered = false;
  let integrationReads = 0;
  const discovery = {
    id: 'discovery',
    integrationId: integration.id,
    externalId: '001',
    revision: 0,
    observedAt: new Date().toISOString(),
    snapshot: { name: 'Nome na plataforma', city: null, state: null, capacityKwp: 40 },
  };
  const envelope = (itens) => ({ itens, total: itens.length, pagina: 1, porPagina: 100 });
  // Intercepta TODAS as chamadas /api. O teste nunca usa um backend ou sessão real.
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;
    const method = route.request().method();
    let data;
    let status = 200;
    if (pathname === '/api/auth/me')
      data = { id: 'admin', nome: 'Admin teste', email: 'admin@example.test', role: 'ADMIN' };
    else if (pathname === '/api/alerts') data = envelope([]);
    else if (/^\/api\/plants\/[^/]+\/inverters$/.test(pathname)) data = envelope([]);
    else if (pathname === '/api/inverter-catalog')
      data = { definitivo: false, itens: [{ manufacturer: 'Demonstrativo', model: 'DEMO-5K' }] };
    else if (pathname.startsWith('/api/cep/')) data = enderecoDoCep(pathname.split('/').pop());
    else if (pathname === '/api/clients') data = envelope([{ id: 'c1', name: 'Cliente do catálogo' }]);
    else if (pathname === '/api/integrations') {
      integrationReads++;
      data = [integration];
    } else if (pathname.endsWith('/sync')) {
      discovered = true;
      data = { descobertasPendentes: 1 };
    } else if (pathname.endsWith('/discoveries')) data = envelope(discovered ? [discovery] : []);
    else if (pathname === '/api/plants' && method === 'GET') data = envelope(plants);
    else if (pathname === '/api/plants' && method === 'POST') {
      const body = route.request().postDataJSON();
      assert.equal(body.name, 'Minha usina');
      assert.equal(body.capacityKwp, 25);
      assert.equal(body.latitude, -23);
      assert.equal(body.longitude, -46);
      data = {
        ...body,
        operationStartDate: '2020-01-01T00:00:00.000Z',
        id: 'plant',
        origin: 'MANUAL',
        revision: 0,
        integrationId: null,
        externalId: null,
        clientId: null,
        client: null,
        monitoring: 'UNLINKED',
        metadataSources: { name: 'MANUAL', capacityKwp: 'MANUAL', city: 'UNSET', state: 'UNSET' },
      };
      plants.push(data);
      status = 201;
    } else if (pathname === '/api/plants/plant' && method === 'GET') {
      data = plants[0];
    } else if (pathname === '/api/plants/plant' && method === 'PATCH') {
      assert.deepEqual(route.request().postDataJSON(), { city: 'Recife', revision: 1, useRemote: [] });
      Object.assign(plants[0], { city: 'Recife', revision: 2 });
      data = plants[0];
    } else if (pathname === '/api/plants/plant/external-link') {
      const body = route.request().postDataJSON();
      assert.equal(body.externalId, '001');
      assert.equal(body.revision, 0);
      assert.equal(body.discoveryRevision, 0);
      Object.assign(plants[0], {
        integrationId: integration.id,
        externalId: '001',
        revision: 1,
        monitoring: 'WAITING',
      });
      discovered = false;
      data = plants[0];
      status = 201;
    } else throw new Error(`Chamada inesperada: ${method} ${pathname}`);
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
  });
  const port = server.httpServer.address().port;
  await page.goto(`http://127.0.0.1:${port}/usinas`);
  const cadastrar = page.getByRole('link', { name: 'Cadastrar usina', exact: true });
  await cadastrar.waitFor();
  assert.equal(await cadastrar.getByRole('button').count(), 0);
  await cadastrar.click();
  await page.waitForURL('**/usinas/cadastro');
  await page.getByLabel('Nome Usina', { exact: true }).fill('Minha usina');
  await page.getByLabel('Cliente responsável', { exact: true }).selectOption('c1');
  await page.getByLabel('Potência instalada (kWp)', { exact: true }).fill('25');
  await page.getByLabel('Início da operação', { exact: true }).fill('2020-01-01');
  await page.getByLabel('Latitude', { exact: true }).fill('-91');
  await page.getByRole('button', { name: 'Salvar usina', exact: true }).click();
  assert.equal(plants.length, 0);
  assert.equal(
    await page.getByLabel('Latitude', { exact: true }).evaluate((el) => el.validity.rangeUnderflow),
    true,
  );
  // Cada campo apontado junto de si: latitude fora do limite e os demais obrigatórios ainda vazios.
  await page.locator('#erro-latitude').filter({ hasText: 'A latitude deve estar entre -90 e 90' }).waitFor();
  await page.locator('#erro-postalCode').filter({ hasText: 'Informe o CEP' }).waitFor();
  await page.locator('#erro-street').filter({ hasText: 'Informe o logradouro' }).waitFor();
  await page
    .locator('#erro-installationType')
    .filter({ hasText: 'Selecione o tipo de instalação' })
    .waitFor();
  await page.getByLabel('Tipo de instalação').selectOption('ROOFTOP');
  await page.getByLabel('CEP', { exact: true }).fill('39900000');
  await page.getByText('CEP encontrado').waitFor();
  await page.getByLabel('Logradouro', { exact: true }).fill('Rua Solar');
  await page.getByLabel('Latitude', { exact: true }).fill('-23');
  await page.getByRole('button', { name: 'Salvar usina', exact: true }).click();
  await page.locator('#erro-longitude').filter({ hasText: 'Informe a longitude' }).waitFor();
  assert.equal(plants.length, 0);
  await page.getByLabel('Longitude', { exact: true }).fill('-46');
  await page.getByRole('button', { name: 'Salvar usina', exact: true }).click();
  await page.waitForURL('**/usinas/plant');
  await page.getByRole('heading', { name: 'Minha usina', exact: true }).waitFor();
  await page.getByRole('status').filter({ hasText: 'Usina cadastrada.' }).waitFor();
  assert.equal(await page.getByLabel('Início da operação', { exact: true }).inputValue(), '2020-01-01');
  const desfazer = page.getByRole('button', { name: 'Desfazer alterações' });
  assert.equal(await desfazer.isDisabled(), true);
  await page.getByLabel('Nome Usina', { exact: true }).fill('Rascunho');
  await desfazer.click();
  assert.equal(await page.getByLabel('Nome Usina', { exact: true }).inputValue(), 'Minha usina');
  await page.getByRole('link', { name: 'Cadastro', exact: true }).click();
  await page.getByRole('heading', { name: 'Cadastro de usina', exact: true }).waitFor();
  assert.equal(await page.getByLabel('Nome Usina', { exact: true }).inputValue(), '');
  for (const name of ['Identificação e operação', 'Endereço', 'Coordenadas', 'Observações']) {
    assert.equal(await page.getByRole('group', { name, exact: true }).count(), 1);
  }
  await page.getByRole('link', { name: 'Usinas', exact: true }).click();
  await page.getByRole('heading', { name: 'Cadastros (1)' }).waitFor();
  await page
    .getByLabel('Integração', { exact: true })
    .getByRole('option', { name: integration.name })
    .waitFor({ state: 'attached' });
  const reads = integrationReads;
  const busca = page.getByLabel('Buscar usina');
  const respostaBusca = page.waitForResponse((response) => response.url().includes('busca=Minha'));
  await busca.fill('Minha');
  await respostaBusca;
  assert.equal(integrationReads, reads);
  await page.getByLabel('Integração', { exact: true }).selectOption('integration');
  await page.getByRole('button', { name: 'Sincronizar', exact: true }).click();
  await page.getByLabel('Cadastro existente', { exact: true }).selectOption('plant');
  await page.getByRole('button', { name: 'Vincular existente', exact: true }).click();
  const confirmarVinculo = page.getByRole('dialog', { name: 'Vincular a cadastro existente?' });
  await confirmarVinculo.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await confirmarVinculo.waitFor({ state: 'detached' });
  assert.equal(plants[0].integrationId, null);
  await page.getByRole('button', { name: 'Vincular existente', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Vincular a cadastro existente?' })
    .getByRole('button', { name: 'Confirmar vínculo', exact: true })
    .click();
  await page.getByText('Vínculo criado sem duplicar o cadastro.').waitFor();
  assert.equal(plants.length, 1);
  assert.equal(plants[0].name, 'Minha usina');
  assert.equal(plants[0].capacityKwp, 25);
  await page.getByRole('button', { name: 'Editar', exact: true }).click();
  await page.getByRole('heading', { name: 'Editar dados principais de Minha usina' }).waitFor();
  assert.equal(await page.locator(':focus').textContent(), 'Editar dados principais de Minha usina');
  for (const width of [1366, 683, 390, 320]) {
    await page.setViewportSize({ width, height: 768 });
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      `overflow em ${width}`,
    );
  }
  await page.getByLabel('Cidade', { exact: true }).fill('Recife');
  await page.getByRole('button', { name: 'Salvar', exact: true }).click();
  await page.getByText('Cadastro salvo.', { exact: true }).waitFor();
  await page
    .getByRole('row')
    .filter({ hasText: 'Minha usina' })
    .getByText(/Recife/)
    .waitFor();
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  await menu.click();
  assert.equal(await menu.getAttribute('aria-expanded'), 'true');
  await page.getByRole('link', { name: 'Cadastro', exact: true }).focus();
  await page.keyboard.press('Escape');
  assert.equal(await menu.getAttribute('aria-expanded'), 'false');
  assert.equal(await menu.evaluate((el) => document.activeElement === el), true);
  await menu.click();
  await page.getByRole('link', { name: 'Cadastro', exact: true }).click();
  await page.waitForURL('**/usinas/cadastro');
  assert.equal(await page.locator('#navegacao-principal a[aria-current="page"]').count(), 1);
  assert.equal(await page.locator('main').evaluate((el) => document.activeElement === el), true);
  assert.deepEqual(errors, []);
});

test('React: sincroniza em Configurações e importa descobertas em lote com falha parcial', async (t) => {
  const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
  const server = await createServer({
    root: path.resolve(__dirname, '..'),
    server: { host: '127.0.0.1', port: 0, strictPort: false },
  });
  await server.listen();
  t.after(() => server.close());
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('dialog', (dialog) => {
    errors.push(`diálogo nativo inesperado: ${dialog.message()}`);
    void dialog.dismiss();
  });
  const integration = {
    id: 'integration',
    name: 'Conta DEMO lote',
    provider: 'DEMO',
    enabled: true,
    archivedAt: null,
    revision: 0,
    lastSyncAt: null,
  };
  const snapshot = (name) => ({ name, city: null, state: null, capacityKwp: 10 });
  const todas = ['A', 'B', 'C'].map((letra) => ({
    id: `d${letra}`,
    integrationId: integration.id,
    externalId: `00${letra}`,
    revision: 0,
    observedAt: new Date().toISOString(),
    snapshot: snapshot(`Usina ${letra}`),
  }));
  let pendentes = [];
  let syncs = 0;
  const importacoes = [];
  const envelope = (itens) => ({ itens, total: itens.length, pagina: 1, porPagina: 100 });
  await page.route('**/api/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const method = route.request().method();
    let data;
    let status = 200;
    if (pathname === '/api/auth/me')
      data = { id: 'admin', nome: 'Admin teste', email: 'admin@example.test', role: 'ADMIN' };
    else if (pathname === '/api/alerts') data = envelope([]);
    else if (/^\/api\/plants\/[^/]+\/inverters$/.test(pathname)) data = envelope([]);
    else if (pathname === '/api/inverter-catalog')
      data = { definitivo: false, itens: [{ manufacturer: 'Demonstrativo', model: 'DEMO-5K' }] };
    else if (pathname === '/api/alerts/notification-settings')
      data = {
        enabled: false,
        recipients: [],
        statuses: [],
        revision: 0,
        workerEnabled: false,
        smtpConfigured: false,
      };
    else if (pathname === '/api/alerts/notifications') data = envelope([]);
    else if (pathname === '/api/providers') data = [];
    else if (pathname === '/api/clients') data = envelope([{ id: 'c1', name: 'Cliente do lote' }]);
    else if (pathname === '/api/plants') data = envelope([]);
    else if (pathname === '/api/integrations') data = [integration];
    else if (pathname === '/api/integrations/integration/sync' && method === 'POST') {
      syncs++;
      pendentes = [...todas];
      integration.lastSyncAt = new Date().toISOString();
      data = { usinasSincronizadas: 0, descobertasPendentes: pendentes.length };
    } else if (pathname === '/api/integrations/integration/discoveries') data = envelope(pendentes);
    else if (pathname.endsWith('/import') && method === 'POST') {
      const id = pathname.split('/').at(-2);
      const body = route.request().postDataJSON();
      importacoes.push({ id, ...body });
      if (id === 'dB') {
        status = 409;
        data = { message: 'Descoberta alterada.' };
      } else {
        pendentes = pendentes.filter((item) => item.id !== id);
        status = 201;
        data = { plantId: `plant-${id}`, alreadyResolved: false };
      }
    } else throw new Error(`Chamada inesperada: ${method} ${pathname}`);
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
  });
  const port = server.httpServer.address().port;
  const origem = `http://127.0.0.1:${port}`;

  // Item 3: sincronizar direto da tela de Configurações
  await page.goto(`${origem}/configuracoes`);
  await page.getByText('Nenhuma coleta realizada.').waitFor();
  await page.getByRole('button', { name: 'Sincronizar', exact: true }).click();
  await page
    .getByRole('status')
    .filter({ hasText: 'Coleta concluída: 0 usina(s) atualizada(s), 3 descoberta(s) pendente(s).' })
    .waitFor();
  assert.equal(syncs, 1);
  await page.getByText(/Última coleta:/).waitFor();
  await page.getByRole('link', { name: 'Revisar 3 descoberta(s) em Usinas' }).click();
  await page.waitForURL('**/usinas');

  // Item 2: importação em lote com uma falha no meio
  await page.getByLabel('Integração', { exact: true }).selectOption('integration');
  const lote = page.getByRole('group', { name: 'Importação em lote' });
  await lote.waitFor();
  assert.equal(await lote.getByRole('button', { name: /Importar selecionadas/ }).isDisabled(), true);
  await lote.getByRole('checkbox', { name: /Selecionar todas/ }).check();
  await lote.getByLabel('Cliente das selecionadas').selectOption('c1');
  const importar = lote.getByRole('button', { name: 'Importar selecionadas (3)', exact: true });
  await importar.click();
  let dialogo = page.getByRole('dialog', { name: 'Importar 3 usina(s) como novas?' });
  await dialogo.getByText('Cliente do lote').waitFor();
  await dialogo.getByText('Usina C').waitFor();
  await dialogo.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await dialogo.waitFor({ state: 'detached' });
  assert.equal(importacoes.length, 0);
  await importar.click();
  dialogo = page.getByRole('dialog', { name: 'Importar 3 usina(s) como novas?' });
  await dialogo.getByRole('button', { name: 'Confirmar importação de 3', exact: true }).click();
  await page
    .getByRole('alert')
    .filter({ hasText: '2 importada(s); 1 não importada(s): Usina B (Descoberta alterada.)' })
    .waitFor();
  assert.deepEqual(
    importacoes.map((item) => [item.id, item.clientId, item.revision]),
    [
      ['dA', 'c1', 0],
      ['dB', 'c1', 0],
      ['dC', 'c1', 0],
    ],
  );
  await page.getByText('Usina B', { exact: true }).waitFor();
  assert.equal(await page.getByText('Usina A', { exact: true }).count(), 0);
  assert.deepEqual(errors, []);
});

test('React: exclui integração em modal, mostra erro da API e oferece exclusão também para arquivadas', async (t) => {
  const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
  const server = await createServer({
    root: path.resolve(__dirname, '..'),
    server: { host: '127.0.0.1', port: 0, strictPort: false },
  });
  await server.listen();
  t.after(() => server.close());
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('dialog', (dialog) => {
    errors.push(`diálogo nativo inesperado: ${dialog.message()}`);
    void dialog.dismiss();
  });
  const base = { provider: 'DEMO', enabled: true, archivedAt: null, revision: 0, lastSyncAt: null };
  let contas = [
    { ...base, id: 'ativa', name: 'Conta ativa', _count: { plants: 2 } },
    { ...base, id: 'arquivada', name: 'Conta arquivada', enabled: false, archivedAt: '2026-01-01T00:00:00Z' },
  ];
  const exclusoes = [];
  const envelope = (itens) => ({ itens, total: itens.length, pagina: 1, porPagina: 100 });
  await page.route('**/api/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const method = route.request().method();
    let data;
    let status = 200;
    if (pathname === '/api/auth/me')
      data = { id: 'admin', nome: 'Admin teste', email: 'admin@example.test', role: 'ADMIN' };
    else if (pathname === '/api/alerts') data = envelope([]);
    else if (/^\/api\/plants\/[^/]+\/inverters$/.test(pathname)) data = envelope([]);
    else if (pathname === '/api/inverter-catalog')
      data = { definitivo: false, itens: [{ manufacturer: 'Demonstrativo', model: 'DEMO-5K' }] };
    else if (pathname === '/api/alerts/notification-settings')
      data = {
        enabled: false,
        recipients: [],
        statuses: [],
        revision: 0,
        workerEnabled: false,
        smtpConfigured: false,
      };
    else if (pathname === '/api/alerts/notifications') data = envelope([]);
    else if (pathname === '/api/providers') data = [];
    else if (pathname === '/api/plants') data = envelope([]);
    else if (pathname === '/api/integrations' && method === 'GET') data = contas;
    else if (pathname.startsWith('/api/integrations/') && method === 'DELETE') {
      const id = pathname.split('/').at(-1);
      exclusoes.push(id);
      if (exclusoes.length === 1) {
        status = 409;
        data = {
          message:
            'Há usinas de cadastro manual vinculadas a esta integração: Casa. Desvincule-as antes de excluir.',
        };
      } else {
        contas = contas.filter((conta) => conta.id !== id);
        await route.fulfill({ status: 204 });
        return;
      }
    } else throw new Error(`Chamada inesperada: ${method} ${pathname}`);
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
  });
  const port = server.httpServer.address().port;
  await page.goto(`http://127.0.0.1:${port}/configuracoes`);

  const ativa = page.locator('article.linha-config').filter({ hasText: 'Conta ativa' });
  const arquivada = page.locator('article.linha-config').filter({ hasText: 'Conta arquivada' });
  await ativa.waitFor();
  // Integração arquivada: sem Sincronizar/Pausar/Arquivar, mas com Excluir.
  assert.equal(await arquivada.getByRole('button', { name: 'Sincronizar', exact: true }).count(), 0);
  assert.equal(await arquivada.getByRole('button', { name: 'Arquivar integração', exact: true }).count(), 0);
  await arquivada.getByRole('button', { name: 'Excluir integração', exact: true }).waitFor();

  // Cancelar não chama a API.
  await ativa.getByRole('button', { name: 'Excluir integração', exact: true }).click();
  let dialogo = page.getByRole('dialog', { name: 'Excluir integração permanentemente?' });
  await dialogo.getByText('Essa ação não poderá ser desfeita.').waitFor();
  await dialogo.getByText(/2 com vínculo ativo/).waitFor();
  await dialogo.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await dialogo.waitFor({ state: 'detached' });
  assert.deepEqual(exclusoes, []);

  // Erro da API (409) aparece e a integração continua na lista.
  await ativa.getByRole('button', { name: 'Excluir integração', exact: true }).click();
  dialogo = page.getByRole('dialog', { name: 'Excluir integração permanentemente?' });
  await dialogo.getByRole('button', { name: 'Excluir definitivamente', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'Desvincule-as antes de excluir.' }).waitFor();
  assert.deepEqual(exclusoes, ['ativa']);
  await ativa.waitFor();

  // Nova tentativa com sucesso (204): a integração some e o aviso aparece.
  await ativa.getByRole('button', { name: 'Excluir integração', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Excluir integração permanentemente?' })
    .getByRole('button', { name: 'Excluir definitivamente', exact: true })
    .click();
  await page.getByRole('status').filter({ hasText: 'Integração excluída.' }).waitFor();
  await ativa.waitFor({ state: 'detached' });
  assert.deepEqual(exclusoes, ['ativa', 'ativa']);
  assert.deepEqual(errors, []);
});

test('React: gera dados de demonstração em usina manual (só ADMIN), com confirmação e revisão', async (t) => {
  const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
  const server = await createServer({
    root: path.resolve(__dirname, '..'),
    server: { host: '127.0.0.1', port: 0, strictPort: false },
  });
  await server.listen();
  t.after(() => server.close());
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('dialog', (dialog) => {
    errors.push(`diálogo nativo inesperado: ${dialog.message()}`);
    void dialog.dismiss();
  });
  let role = 'ADMIN';
  let falhar = true;
  const chamadas = [];
  const usina = {
    id: 'plant',
    name: 'Usina manual',
    origin: 'MANUAL',
    revision: 3,
    capacityKwp: 20,
    integrationId: null,
    externalId: null,
    clientId: 'c1',
    client: { id: 'c1', name: 'Cliente' },
    monitoring: 'UNLINKED',
    lastDataAt: null,
    metadataSources: { name: 'MANUAL', capacityKwp: 'MANUAL', city: 'UNSET', state: 'UNSET' },
  };
  const envelope = (itens) => ({ itens, total: itens.length, pagina: 1, porPagina: 100 });
  await page.route('**/api/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    const method = route.request().method();
    let data;
    let status = 200;
    if (pathname === '/api/auth/me') data = { id: 'u', nome: 'Usuário teste', email: 'u@example.test', role };
    else if (pathname === '/api/alerts') data = envelope([]);
    else if (/^\/api\/plants\/[^/]+\/inverters$/.test(pathname)) data = envelope([]);
    else if (pathname === '/api/inverter-catalog')
      data = { definitivo: false, itens: [{ manufacturer: 'Demonstrativo', model: 'DEMO-5K' }] };
    else if (pathname === '/api/clients') data = envelope([{ id: 'c1', name: 'Cliente' }]);
    else if (pathname === '/api/plants/plant' && method === 'GET') data = usina;
    else if (pathname === '/api/plants/plant/demo' && method === 'POST') {
      chamadas.push(route.request().postDataJSON());
      if (falhar) {
        falhar = false;
        status = 409;
        data = { message: 'A integração de demonstração está pausada.' };
      } else {
        Object.assign(usina, {
          integrationId: 'demo',
          monitoring: 'ACTIVE',
          revision: 5,
          integration: { id: 'demo', name: 'Demonstração (usinas manuais)', provider: 'DEMO' },
        });
        data = { integrationId: 'demo', leituras: 1400 };
      }
    } else throw new Error(`Chamada inesperada: ${method} ${pathname}`);
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
  });
  const port = server.httpServer.address().port;
  const url = `http://127.0.0.1:${port}/usinas/plant`;

  // OPERATOR não vê a opção.
  role = 'OPERATOR';
  await page.goto(url);
  await page.getByRole('heading', { name: 'Usina manual', exact: true }).waitFor();
  assert.equal(await page.getByRole('heading', { name: 'Dados de demonstração' }).count(), 0);

  // ADMIN vê, cancela sem efeito, enfrenta um erro e depois conclui.
  role = 'ADMIN';
  await page.goto(url);
  const botao = page.getByRole('button', { name: 'Gerar dados de demonstração', exact: true });
  await botao.waitFor();
  await botao.click();
  let dialogo = page.getByRole('dialog', { name: 'Gerar dados de demonstração?' });
  await dialogo.getByText(/20 kWp/).waitFor();
  await dialogo.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await dialogo.waitFor({ state: 'detached' });
  assert.deepEqual(chamadas, []);

  await botao.click();
  await page
    .getByRole('dialog', { name: 'Gerar dados de demonstração?' })
    .getByRole('button', { name: 'Confirmar geração', exact: true })
    .click();
  await page.getByRole('alert').filter({ hasText: 'A integração de demonstração está pausada.' }).waitFor();
  assert.deepEqual(chamadas, [{ revision: 3 }]);

  await botao.click();
  await page
    .getByRole('dialog', { name: 'Gerar dados de demonstração?' })
    .getByRole('button', { name: 'Confirmar geração', exact: true })
    .click();
  await page.getByRole('status').filter({ hasText: 'Dados de demonstração gerados' }).waitFor();
  assert.deepEqual(chamadas, [{ revision: 3 }, { revision: 3 }]);
  // Com a fonte ativa, a seção desaparece.
  await page.getByRole('heading', { name: 'Dados de demonstração' }).waitFor({ state: 'detached' });
  assert.deepEqual(errors, []);
});

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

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
  page.on('dialog', (dialog) => dialog.accept());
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
    else if (pathname === '/api/clients') data = envelope([]);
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
  await page.getByLabel('Potência instalada (kWp)', { exact: true }).fill('25');
  await page.getByLabel('Início da operação', { exact: true }).fill('2020-01-01');
  await page.getByLabel('Latitude', { exact: true }).fill('-91');
  await page.getByRole('button', { name: 'Salvar usina', exact: true }).click();
  assert.equal(plants.length, 0);
  assert.equal(
    await page.getByLabel('Latitude', { exact: true }).evaluate((el) => el.validity.rangeUnderflow),
    true,
  );
  await page.getByLabel('Latitude', { exact: true }).fill('-23');
  await page.getByRole('button', { name: 'Salvar usina', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'Informe latitude e longitude juntas' }).waitFor();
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
    .getByRole('listitem')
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

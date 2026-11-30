const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { accessibility } = require('./quality.cjs');

// Menu lateral, menu do usuário, temas claro/escuro e lista de usinas (API simulada).
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const envelope = (itens) => ({ itens, total: itens.length, pagina: 1, porPagina: 20 });
const usina = (id, name, extra = {}) => ({
  id,
  name,
  city: 'Almenara',
  state: 'MG',
  status: 'ONLINE',
  capacityKwp: 50,
  currentPowerKw: 10,
  todayEnergyKwh: 120,
  totalEnergyKwh: 1000,
  lastDataAt: new Date().toISOString(),
  client: { id: 'c1', name: 'Cliente Um' },
  clientId: 'c1',
  origin: 'MANUAL',
  revision: 0,
  integrationId: null,
  externalId: null,
  monitoring: 'ACTIVE',
  metadataSources: { name: 'MANUAL', capacityKwp: 'MANUAL', city: 'UNSET', state: 'UNSET' },
  ...extra,
});

async function ambiente(t, { viewport = { width: 1366, height: 860 }, role = 'ADMIN', tema, esquema } = {}) {
  const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
  const server = await createServer({
    root: path.resolve(__dirname, '..'),
    server: { host: '127.0.0.1', port: 0 },
    logLevel: 'error',
  });
  await server.listen();
  t.after(() => server.close());
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport, colorScheme: esquema ?? 'light' });
  if (tema) await context.addInitScript((valor) => localStorage.setItem('solarsystem.tema', valor), tema);
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const estado = {
    erros: [],
    consultas: [],
    usinas: [
      usina('p1', 'Usina Alfa'),
      usina('p2', 'Usina Beta', { client: { id: 'c2', name: 'Cliente Dois' }, clientId: 'c2' }),
    ],
  };
  page.on('pageerror', (e) => estado.erros.push(e.message));
  await page.route('https://tile.openstreetmap.org/**', (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: PNG }),
  );
  await page.route('**/api/**', async (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    let data = { message: 'Rota não simulada.' };
    let status = 404;
    const ok = (corpo) => {
      data = corpo;
      status = 200;
    };
    if (pathname === '/api/auth/me')
      ok({
        id: 'u',
        nome: 'Maria da Silva',
        email: 'maria@example.test',
        role,
        clientId: role === 'CLIENT' ? 'c1' : null,
      });
    else if (pathname === '/api/plants/map')
      ok({ itens: [], total: 0, truncado: false, semLocalizacao: { total: 0, itens: [] } });
    else if (pathname === '/api/plants') {
      estado.consultas.push(searchParams.toString());
      const cliente = searchParams.get('clientId');
      ok(envelope(estado.usinas.filter((u) => !cliente || u.clientId === cliente)));
    } else if (pathname === '/api/alerts') ok(envelope([]));
    else if (pathname === '/api/clients')
      ok(
        envelope([
          { id: 'c1', name: 'Cliente Um' },
          { id: 'c2', name: 'Cliente Dois' },
        ]),
      );
    else if (pathname === '/api/integrations') ok([]);
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
  });
  const url = `http://127.0.0.1:${server.httpServer.address().port}`;
  return { page, estado, url };
}

const temaAtual = (page) => page.evaluate(() => document.documentElement.getAttribute('data-tema'));
const abrirMenuUsuario = async (page) => {
  const botao = page.getByRole('button', { name: /^Menu do usuário/ });
  await botao.click();
  return botao;
};

test('menu lateral recolhe e expande, guarda a preferência e mantém acessibilidade', async (t) => {
  const { page, estado, url } = await ambiente(t);
  await page.goto(url + '/usinas');
  const recolher = page.getByRole('button', { name: 'Recolher menu lateral' });
  assert.equal(await recolher.getAttribute('aria-expanded'), 'true');
  const larguraAberto = await page.locator('aside.menu').evaluate((el) => el.getBoundingClientRect().width);
  await recolher.click();
  const expandir = page.getByRole('button', { name: 'Expandir menu lateral' });
  assert.equal(await expandir.getAttribute('aria-expanded'), 'false');
  await page.waitForFunction(() => document.querySelector('aside.menu').getBoundingClientRect().width < 100);
  assert(
    (await page.locator('aside.menu').evaluate((el) => el.getBoundingClientRect().width)) < larguraAberto,
  );
  // Os itens continuam navegáveis por nome (o rótulo só some da vista) e mostram dica ao focar.
  await page.getByRole('link', { name: 'Visão geral' }).focus();
  await page.getByRole('tooltip').filter({ hasText: 'Visão geral' }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
  await accessibility(page, 'menu recolhido');
  // A preferência sobrevive ao recarregamento.
  await page.reload();
  await page.getByRole('button', { name: 'Expandir menu lateral' }).waitFor();
  await page.getByRole('button', { name: 'Expandir menu lateral' }).click();
  await page.getByRole('button', { name: 'Recolher menu lateral' }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('solarsystem.menu-recolhido')), '0');
  assert.deepEqual(estado.erros, []);
});

test('menu do usuário mostra só dados da sessão, fecha com Esc e clique fora e troca o tema', async (t) => {
  const { page, estado, url } = await ambiente(t, { role: 'OPERATOR' });
  await page.goto(url + '/');
  const botao = await abrirMenuUsuario(page);
  assert.equal(await botao.getAttribute('aria-expanded'), 'true');
  const painel = page.getByRole('group', { name: 'Conta e preferências' });
  const texto = await painel.innerText();
  assert.match(texto, /Maria da Silva/);
  assert.match(texto, /maria@example\.test/);
  assert.match(texto, /Operador/);
  await painel.getByRole('link', { name: 'Alterar senha' }).waitFor();
  await painel.getByRole('button', { name: 'Sair', exact: true }).waitFor();
  // Esc fecha e devolve o foco ao botão.
  await page.keyboard.press('Escape');
  await painel.waitFor({ state: 'detached' });
  assert.equal(await botao.evaluate((el) => document.activeElement === el), true);
  // Clique fora fecha.
  await botao.click();
  await painel.waitFor();
  await page.locator('main').click({ position: { x: 5, y: 300 } });
  await painel.waitFor({ state: 'detached' });
  // Tema: escolher Escuro aplica na hora e persiste; setas navegam entre as opções.
  await botao.click();
  assert.equal(await page.getByRole('radio', { name: 'Sistema' }).getAttribute('aria-checked'), 'true');
  await page.getByRole('radio', { name: 'Escuro' }).click();
  assert.equal(await temaAtual(page), 'escuro');
  assert.equal(await page.evaluate(() => localStorage.getItem('solarsystem.tema')), 'escuro');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await temaAtual(page), null);
  assert.equal(await page.evaluate(() => localStorage.getItem('solarsystem.tema')), 'claro');
  assert.deepEqual(estado.erros, []);
});

test('tema escuro salvo é aplicado antes da pintura, sobrevive ao recarregamento e passa na acessibilidade', async (t) => {
  const { page, estado, url } = await ambiente(t, { tema: 'escuro' });
  // O atributo já existe quando o DOM é interpretado (sem esperar o React): nada de piscar em branco.
  await page.goto(url + '/usinas', { waitUntil: 'commit' });
  await page.waitForFunction(() => document.documentElement.getAttribute('data-tema') === 'escuro');
  await page.getByText('Cadastros (2)').waitFor();
  const fundo = await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
  assert.equal(fundo, 'rgb(11, 22, 38)');
  await accessibility(page, 'lista em tema escuro');
  await page.goto(url + '/');
  await page.getByRole('heading', { name: 'Mapa das usinas', exact: true }).waitFor();
  await accessibility(page, 'visão geral em tema escuro');
  await page.goto(url + '/usinas/cadastro');
  await page.getByRole('heading', { name: 'Cadastro de usina', exact: true }).waitFor();
  await accessibility(page, 'cadastro em tema escuro');
  await page.reload();
  assert.equal(await temaAtual(page), 'escuro');
  assert.deepEqual(estado.erros, []);
});

test('"Sistema" acompanha a preferência do aparelho', async (t) => {
  const { page, url } = await ambiente(t, { esquema: 'dark' });
  await page.goto(url + '/');
  await page.getByRole('heading', { name: 'Mapa das usinas', exact: true }).waitFor();
  assert.equal(await temaAtual(page), 'escuro');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForFunction(() => !document.documentElement.hasAttribute('data-tema'));
});

test('lista de usinas: tabela, filtros por texto/status/cliente, limpar filtros e cartões no celular', async (t) => {
  const { page, estado, url } = await ambiente(t);
  await page.goto(url + '/usinas');
  await page.getByRole('heading', { name: 'Cadastros (2)' }).waitFor();
  const tabela = page.getByRole('table', { name: 'Lista de usinas cadastradas' });
  for (const coluna of ['Usina', 'Cliente', 'Cidade / UF', 'Potência', 'Status', 'Geração hoje', 'Ações'])
    await tabela.getByRole('columnheader', { name: coluna, exact: true }).waitFor();
  const alfa = tabela.getByRole('row').filter({ hasText: 'Usina Alfa' });
  assert.match(await alfa.innerText(), /Almenara \/ MG/);
  assert.match(await alfa.innerText(), /50 kWp/);
  await alfa.getByRole('link', { name: /Detalhes/ }).waitFor();
  // Filtro por cliente chega à API e o contador acompanha.
  await page.locator('.lista-filtros select').nth(1).selectOption('c2');
  await page.getByRole('heading', { name: 'Cadastros (1)' }).waitFor();
  assert.ok(estado.consultas.some((c) => c.includes('clientId=c2')));
  assert.equal(await tabela.getByRole('row').filter({ hasText: 'Usina Alfa' }).count(), 0);
  await page.getByRole('button', { name: 'Limpar filtros' }).click();
  await page.getByRole('heading', { name: 'Cadastros (2)' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Limpar filtros' }).count(), 0);
  // Estado vazio.
  estado.usinas = [];
  await page.getByLabel('Buscar usina').fill('nada');
  await page.getByText('Nenhuma usina encontrada com estes filtros.').waitFor();
  estado.usinas = [usina('p1', 'Usina Alfa')];
  await page.getByLabel('Buscar usina').fill('');
  // Celular: sem rolagem lateral e sem cabeçalho visual de tabela.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('heading', { name: 'Cadastros (1)' }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
  await accessibility(page, 'lista de usinas no celular');
  assert.deepEqual(estado.erros, []);
});

test('CLIENT não vê o filtro de cliente, o botão de cadastro nem ações de edição na lista', async (t) => {
  const { page, url } = await ambiente(t, { role: 'CLIENT' });
  await page.goto(url + '/usinas');
  await page.getByRole('heading', { name: /Cadastros \(\d+\)/ }).waitFor();
  assert.equal(await page.locator('.lista-filtros select').count(), 1); // só o status
  assert.equal(await page.getByRole('link', { name: 'Cadastrar usina' }).count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Editar', exact: true }).count(), 0);
  assert.equal(await page.getByRole('columnheader', { name: 'Cliente', exact: true }).count(), 0);
  await page
    .getByRole('link', { name: /Detalhes/ })
    .first()
    .waitFor();
});

test('cartões da Visão Geral: nomes não parecem links padrão do navegador', async (t) => {
  const { page, url } = await ambiente(t);
  await page.goto(url + '/');
  await page.getByText('Geração de hoje por usina').waitFor();
  const nome = page.locator('.barras-nome').first();
  const estilo = await nome.evaluate((el) => {
    const c = getComputedStyle(el);
    return { sublinhado: c.textDecorationLine, cor: c.color };
  });
  assert.equal(estilo.sublinhado, 'none');
  assert.notEqual(estilo.cor, 'rgb(0, 0, 238)');
  assert.notEqual(estilo.cor, 'rgb(85, 26, 139)');
});

test('usina inexistente (404) e falha de conexão mostram mensagem clara, sem quebrar a tela', async (t) => {
  const { page, estado, url } = await ambiente(t);
  // 404: a API não conhece o registro.
  await page.goto(url + '/usinas/00000000-0000-4000-8000-000000000000');
  const alerta = page.getByRole('alert').first();
  await alerta.waitFor();
  assert.ok((await alerta.innerText()).trim().length > 0);
  await accessibility(page, 'registro inexistente');
  // Falha de conexão: a requisição é derrubada; a tela informa e oferece nova tentativa.
  await page.route('**/api/plants/p1', (route) => route.abort('failed'));
  await page.goto(url + '/usinas/p1');
  await page.getByRole('alert').first().waitFor();
  assert.deepEqual(estado.erros, []);
});

// Larguras pedidas na homologação: desktop largo, notebook, tablet e celulares. Sem rolagem horizontal
// do documento e sem violações de acessibilidade nas telas principais.
for (const largura of [1920, 1366, 1024, 768, 390, 360]) {
  test(`telas principais em ${largura}px: sem rolagem horizontal e sem problemas de acessibilidade`, async (t) => {
    const { page, estado, url } = await ambiente(t, { viewport: { width: largura, height: 900 } });
    for (const rota of ['', 'usinas', 'usinas/cadastro', 'usinas/p1', 'alarmes', 'relatorios', 'clientes']) {
      await page.goto(`${url}/${rota}`);
      await page.locator('main').waitFor();
      await page.waitForTimeout(250);
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        true,
        `rolagem horizontal em /${rota} a ${largura}px`,
      );
    }
    await page.goto(`${url}/usinas`);
    await page.getByRole('heading', { name: /Cadastros \(\d+\)/ }).waitFor();
    await accessibility(page, `lista de usinas a ${largura}px`);
    assert.deepEqual(estado.erros, []);
  });
}

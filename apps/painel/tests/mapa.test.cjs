const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { accessibility } = require('./quality.cjs');

// PNG transparente de 1x1: os testes nunca falam com o servidor de tiles de verdade.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const envelope = (itens) => ({ itens, total: itens.length, pagina: 1, porPagina: 100 });

function noMapa(id, name, latitude, longitude, extra = {}) {
  return {
    id,
    name,
    latitude,
    longitude,
    city: 'Almenara',
    state: 'MG',
    capacityKwp: 50,
    status: 'ONLINE',
    monitoring: 'ACTIVE',
    client: { id: 'c1', name: `Cliente ${name}` },
    ...extra,
  };
}
// O que a Visão Geral já carrega de /plants (formato completo da listagem).
const usinaDaLista = (u) => ({
  id: u.id,
  name: u.name,
  city: u.city,
  state: u.state,
  status: u.status,
  capacityKwp: u.capacityKwp,
  currentPowerKw: 10,
  todayEnergyKwh: 40,
  totalEnergyKwh: 1000,
  lastDataAt: new Date().toISOString(),
  client: u.client,
  clientId: u.client?.id ?? null,
  origin: 'MANUAL',
  revision: 0,
  integrationId: null,
  externalId: null,
  monitoring: u.monitoring,
  metadataSources: { name: 'MANUAL', capacityKwp: 'MANUAL', city: 'UNSET', state: 'UNSET' },
});

async function ambiente(t, { viewport = { width: 1366, height: 900 }, role = 'ADMIN' } = {}) {
  const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
  const server = await createServer({
    root: path.resolve(__dirname, '..'),
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  t.after(() => server.close());
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport });
  page.setDefaultTimeout(8000);
  const estado = {
    role,
    errors: [],
    zooms: [],
    chamadasMapa: 0,
    falhaMapa: false,
    mapa: { itens: [], total: 0, truncado: false, semLocalizacao: { total: 0, itens: [] } },
    usinas: [],
  };
  page.on('pageerror', (e) => estado.errors.push(e.message));
  page.on('dialog', (d) => {
    estado.errors.push(`diálogo nativo inesperado: ${d.message()}`);
    void d.dismiss();
  });
  await page.route('https://tile.openstreetmap.org/**', async (route) => {
    const z = route
      .request()
      .url()
      .match(/\/(\d+)\/\d+\/\d+\.png/);
    if (z) estado.zooms.push(Number(z[1]));
    await route.fulfill({ status: 200, contentType: 'image/png', body: PNG });
  });
  await page.route('**/api/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    let status = 200;
    let data;
    if (pathname === '/api/auth/me')
      data = {
        id: 'u',
        nome: 'Usuário Teste',
        email: 'u@example.test',
        role: estado.role,
        clientId: estado.role === 'CLIENT' ? 'c1' : null,
      };
    else if (pathname === '/api/plants/map') {
      estado.chamadasMapa++;
      if (estado.falhaMapa) {
        status = 500;
        data = { message: 'Falha simulada no mapa.' };
      } else data = estado.mapa;
    } else if (pathname === '/api/plants') data = envelope(estado.usinas.map(usinaDaLista));
    else if (pathname === '/api/alerts') data = envelope([]);
    else if (/^\/api\/plants\/[^/]+\/inverters$/.test(pathname)) data = envelope([]);
    else if (pathname === '/api/inverter-catalog')
      data = { definitivo: false, itens: [{ manufacturer: 'Demonstrativo', model: 'DEMO-5K' }] };
    else {
      status = 404;
      data = { message: 'Rota não simulada neste teste.' };
    }
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
  });
  const url = `http://127.0.0.1:${server.httpServer.address().port}`;
  return { page, estado, url };
}

const quatro = [
  noMapa('a', 'Usina A', -16.18, -40.69),
  noMapa('b', 'Usina B', -16.19, -40.7), // ~1,5 km de A: agrupam em zoom baixo
  noMapa('c', 'Usina C', -23.55, -46.63, { city: 'São Paulo', state: 'SP' }),
  noMapa('d', 'Usina D', -8.05, -34.88, { city: 'Recife', state: 'PE', status: 'FAULT' }),
];

test('mapa: marcadores, agrupamento, zoom, cartão, teclado e navegação até os detalhes', async (t) => {
  const { page, estado, url } = await ambiente(t);
  estado.mapa = { itens: quatro, total: 4, truncado: false, semLocalizacao: { total: 0, itens: [] } };
  estado.usinas = quatro;
  await page.goto(url + '/');
  await page.getByRole('heading', { name: 'Mapa das usinas', exact: true }).waitFor();

  // Agrupamento: A e B viram um grupo "2"; C e D continuam marcadores individuais.
  const grupo = page.locator('.mapa-grupo');
  // Estado estável do agrupador: exatamente um grupo "2" (A+B) e dois marcadores individuais (C e D).
  await page.waitForFunction(() => {
    const grupos = document.querySelectorAll('.mapa-grupo');
    return (
      grupos.length === 1 &&
      grupos[0].textContent.trim() === '2' &&
      document.querySelectorAll('.mapa-pino-caixa').length === 2
    );
  });
  await page.getByText('4 localizada(s)').waitFor();
  // Resumo ao lado, a partir dos dados reais.
  const resumo = page.getByLabel('Resumo do mapa');
  await resumo.getByText('Online').waitFor();
  assert.match(await resumo.innerText(), /Online\s*3/);
  assert.match(await resumo.innerText(), /Falha\s*1/);

  // Controle de zoom: aproximar pede tiles em nível mais alto.
  const antes = Math.max(...estado.zooms);
  await page.locator('.leaflet-control-zoom-in').click();
  await page.waitForFunction(() => document.querySelectorAll('.leaflet-tile-loaded').length > 0);
  await page.waitForTimeout(600);
  assert.ok(Math.max(...estado.zooms) > antes, 'aproximar deve pedir tiles de zoom maior');

  // Clicar no grupo aproxima até separar as duas usinas.
  await grupo.first().click();
  await page.waitForFunction(() => document.querySelectorAll('.mapa-grupo').length === 0);
  await page.waitForFunction(() => document.querySelectorAll('.mapa-pino-caixa').length === 2);

  // Marcador por teclado: foco + Enter abre o cartão com dados reais.
  const pinoA = page.getByRole('button', { name: /^Usina A, Online/ });
  await pinoA.focus();
  await page.keyboard.press('Enter');
  const cartao = page.locator('.mapa-popup');
  await cartao.waitFor();
  const texto = await cartao.innerText();
  assert.match(texto, /Usina A/);
  assert.match(texto, /Online/);
  assert.match(texto, /Cliente\s*Cliente Usina A/);
  assert.match(texto, /Almenara \/ MG/);
  assert.match(texto, /50 kWp/);

  // "Ver detalhes" navega dentro do app (sem recarregar a página).
  await page.evaluate(() => {
    window.__semRecarga = true;
  });
  await cartao.getByRole('link', { name: 'Ver detalhes' }).click();
  await page.waitForURL('**/usinas/a');
  assert.equal(await page.evaluate(() => window.__semRecarga === true), true);
  assert.deepEqual(estado.errors, []);
});

test('mapa: "Ver todas as usinas" reenquadra o mapa depois de aproximar', async (t) => {
  const { page, estado, url } = await ambiente(t);
  estado.mapa = { itens: quatro, total: 4, truncado: false, semLocalizacao: { total: 0, itens: [] } };
  estado.usinas = quatro;
  await page.goto(url + '/');
  // Enquadramento inicial: todas as usinas à vista (grupo A+B com 2, mais C e D individuais).
  const enquadradoNoInicio = () =>
    page.waitForFunction(() => {
      const grupos = document.querySelectorAll('.mapa-grupo');
      return (
        grupos.length === 1 &&
        grupos[0].textContent.trim() === '2' &&
        document.querySelectorAll('.mapa-pino-caixa').length === 2
      );
    });
  await enquadradoNoInicio();
  await page.locator('.mapa-grupo').first().click(); // aproxima em A/B: o grupo some
  await page.waitForFunction(() => document.querySelectorAll('.mapa-grupo').length === 0);
  await page.getByRole('button', { name: 'Ver todas as usinas', exact: true }).click();
  await enquadradoNoInicio();
});

test('usinas sem coordenadas não viram marcador e a tela pede o cadastro da localização', async (t) => {
  const { page, estado, url } = await ambiente(t);
  estado.mapa = {
    itens: [noMapa('a', 'Usina A', -16.18, -40.69)],
    total: 1,
    truncado: false,
    semLocalizacao: {
      total: 7,
      itens: ['x1', 'x2', 'x3', 'x4', 'x5', 'x6', 'x7'].map((id) => ({ id, name: `Sem local ${id}` })),
    },
  };
  estado.usinas = [noMapa('a', 'Usina A', -16.18, -40.69)];
  await page.goto(url + '/');
  await page.locator('.mapa-pino-caixa').first().waitFor();
  assert.equal(await page.locator('.mapa-pino-caixa').count(), 1);
  await page.getByText('1 localizada(s) · 7 sem localização').waitFor();
  const aviso = page.locator('.mapa-sem-local');
  await aviso.getByRole('heading', { name: 'Sem localização (7)' }).waitFor();
  await aviso.getByText('Cadastre latitude e longitude').waitFor();
  assert.equal(await aviso.getByRole('link').count(), 5); // lista curta, com link para editar
  assert.equal(await aviso.getByRole('link', { name: 'Sem local x1' }).getAttribute('href'), '/usinas/x1');
  await aviso.getByText('e mais 2.').waitFor();
});

test('nenhuma usina com localização: mensagem amigável e nenhum mapa vazio', async (t) => {
  const { page, estado, url } = await ambiente(t);
  estado.mapa = {
    itens: [],
    total: 0,
    truncado: false,
    semLocalizacao: { total: 1, itens: [{ id: 'x', name: 'Sem local' }] },
  };
  estado.usinas = [noMapa('x', 'Sem local', 0, 0)];
  await page.goto(url + '/');
  await page.getByText('Nenhuma usina com localização cadastrada').waitFor();
  await page.getByText('Informe latitude e longitude no cadastro das usinas').waitFor();
  assert.equal(await page.locator('.leaflet-container').count(), 0);
  // O restante da Visão Geral segue funcionando.
  await page.getByText('Usinas monitoradas').waitFor();
});

test('CLIENT: cartão sem nome de cliente e mensagens sem links de edição', async (t) => {
  const { page, estado, url } = await ambiente(t, { role: 'CLIENT' });
  const propria = noMapa('a', 'Minha usina', -16.18, -40.69, { client: null });
  estado.mapa = {
    itens: [propria],
    total: 1,
    truncado: false,
    semLocalizacao: { total: 1, itens: [{ id: 'x', name: 'Outra minha' }] },
  };
  estado.usinas = [propria];
  await page.goto(url + '/');
  const pino = page.getByRole('button', { name: /^Minha usina, Online/ });
  await pino.waitFor();
  await pino.focus();
  await page.keyboard.press('Enter');
  const texto = await page.locator('.mapa-popup').innerText();
  assert.match(texto, /Minha usina/);
  assert.doesNotMatch(texto, /Cliente/);
  const aviso = page.locator('.mapa-sem-local');
  await aviso.getByText('A localização destas usinas ainda não foi cadastrada.').waitFor();
  assert.equal(await aviso.getByRole('link').count(), 0);
  assert.deepEqual(estado.errors, []);
});

test('falha da API do mapa não derruba a Visão Geral e permite tentar de novo', async (t) => {
  const { page, estado, url } = await ambiente(t);
  estado.falhaMapa = true;
  estado.usinas = quatro;
  estado.mapa = { itens: quatro, total: 4, truncado: false, semLocalizacao: { total: 0, itens: [] } };
  await page.goto(url + '/');
  const alerta = page.getByRole('alert').filter({ hasText: 'Falha simulada no mapa.' });
  await alerta.waitFor();
  // Indicadores e gráficos existentes continuam carregados e utilizáveis.
  await page.getByText('Usinas monitoradas').waitFor();
  await page.getByRole('heading', { name: 'Geração de hoje por usina' }).waitFor();
  await page.getByRole('heading', { name: 'Status das usinas' }).waitFor();
  estado.falhaMapa = false;
  await alerta.getByRole('button', { name: 'Tentar novamente' }).click();
  await page.locator('.mapa-grupo').first().waitFor();
});

test('falha ao carregar a biblioteca do mapa é isolada pelo limite de erro', async (t) => {
  const { page, estado, url } = await ambiente(t);
  estado.mapa = { itens: quatro, total: 4, truncado: false, semLocalizacao: { total: 0, itens: [] } };
  estado.usinas = quatro;
  await page.route('**/src/componentes/MapaUsinas.tsx*', (route) => route.abort());
  await page.goto(url + '/');
  await page
    .getByRole('alert')
    .filter({ hasText: 'Não foi possível exibir o mapa. O restante do painel continua disponível.' })
    .waitFor();
  await page.getByText('Usinas monitoradas').waitFor();
  await page.getByRole('heading', { name: 'Geração de hoje por usina' }).waitFor();
});

for (const largura of [1366, 1024, 768, 390]) {
  test(`mapa responsivo em ${largura}px: sem rolagem horizontal e sem cobrir o menu`, async (t) => {
    const { page, estado, url } = await ambiente(t, { viewport: { width: largura, height: 800 } });
    estado.mapa = { itens: quatro, total: 4, truncado: false, semLocalizacao: { total: 2, itens: [] } };
    estado.usinas = quatro;
    await page.goto(url + '/');
    await page.locator('.mapa-grupo').first().waitFor();
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      true,
      `rolagem horizontal em ${largura}px`,
    );
    const tela = await page.locator('.mapa-tela').boundingBox();
    assert.ok(
      tela && tela.width > 200 && tela.x + tela.width <= largura + 1,
      'mapa dentro da largura da tela',
    );
    // O primeiro item do menu continua sendo o elemento no topo, ou seja, o mapa não o cobre.
    const livre = await page.evaluate(() => {
      const item = document.querySelector('nav a');
      if (!item) return false;
      const caixa = item.getBoundingClientRect();
      const topo = document.elementFromPoint(caixa.x + caixa.width / 2, caixa.y + caixa.height / 2);
      return !!topo && (topo === item || item.contains(topo) || topo.contains(item));
    });
    assert.equal(livre, true, 'o menu não pode ficar sob o mapa');
    assert.deepEqual(estado.errors, []);
  });
}

test('acessibilidade da Visão Geral com o mapa', async (t) => {
  const { page, estado, url } = await ambiente(t);
  estado.mapa = {
    itens: quatro,
    total: 4,
    truncado: false,
    semLocalizacao: { total: 1, itens: [{ id: 'x', name: 'Sem local' }] },
  };
  estado.usinas = quatro;
  await page.goto(url + '/');
  await page.locator('.mapa-grupo').first().waitFor();
  await accessibility(page, 'Visão Geral com mapa');
});

test('desempenho: 3.000 usinas ficam agrupadas, com poucos marcadores no DOM', async (t) => {
  const { page, estado, url } = await ambiente(t);
  const muitas = Array.from({ length: 3000 }, (_, i) => {
    // Grade determinística sobre o Brasil, com ruído previsível.
    const linha = Math.floor(i / 60);
    const coluna = i % 60;
    return noMapa(
      `u${i}`,
      `Usina ${i}`,
      -33 + linha * 0.6 + ((i * 7) % 10) * 0.01,
      -73 + coluna * 0.65 + ((i * 3) % 10) * 0.01,
    );
  });
  estado.mapa = { itens: muitas, total: 3000, truncado: false, semLocalizacao: { total: 0, itens: [] } };
  estado.usinas = muitas.slice(0, 20);
  const inicio = Date.now();
  await page.goto(url + '/');
  await page.locator('.mapa-grupo').first().waitFor({ timeout: 15000 });
  const demora = Date.now() - inicio;
  const noDom = await page.locator('.leaflet-marker-icon').count();
  assert.ok(noDom < 400, `marcadores no DOM: ${noDom}`);
  assert.ok(demora < 12000, `mapa demorou ${demora} ms`);
  await page.locator('.leaflet-control-zoom-in').click();
  await page.waitForTimeout(500);
  assert.ok((await page.locator('.leaflet-marker-icon').count()) < 400);
  assert.deepEqual(estado.errors, []);
});

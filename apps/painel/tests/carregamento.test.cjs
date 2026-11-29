const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { accessibility } = require('./quality.cjs');

let server, browser, origin;
const usuario = { id: 'admin', nome: 'Admin', email: 'admin@example.test', role: 'ADMIN' };
const usina = {
  id: 'p1',
  name: 'Usina Teste',
  revision: 1,
  origin: 'MANUAL',
  monitoring: 'UNLINKED',
  clientId: null,
  client: null,
  integrationId: null,
  status: 'UNKNOWN',
  capacityKwp: null,
  currentPowerKw: null,
  todayEnergyKwh: null,
  totalEnergyKwh: null,
  lastDataAt: null,
  metadataSources: {},
};
const envelope = (itens) => ({ itens, total: itens.length, pagina: 1, porPagina: 100 });
const espera = () => Promise.withResolvers();
const status = (page, texto) => page.getByRole('status').filter({ hasText: texto });

before(async () => {
  const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
  server = await createServer({
    root: path.resolve(__dirname, '..'),
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  origin = server.resolvedUrls.local[0];
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined });
});
after(async () => {
  await browser?.close();
  await server?.close();
});

async function abrir(t, rota, interceptar) {
  const page = await browser.newPage();
  page.setDefaultTimeout(7000);
  const calls = [],
    errors = [],
    inesperadas = [];
  page.on('pageerror', (e) => errors.push(e.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
    assert.deepEqual(inesperadas, []);
  });
  await page.route('**/api/**', async (route) => {
    const p = new URL(route.request().url()).pathname;
    const method = route.request().method();
    calls.push({ p, method });
    if (await interceptar?.(route, p, method)) return;
    const dados = {
      '/api/auth/me': usuario,
      '/api/alerts': envelope([]),
      '/api/plants': envelope([usina]),
      '/api/plants/p1': usina,
      '/api/clients': envelope([{ id: 'c1', name: 'Cliente Teste' }]),
      '/api/users': envelope([]),
      '/api/plants/p1/inverters': envelope([]),
      '/api/integrations': [{ id: 'i1', name: 'Conta Teste', enabled: true, revision: 0 }],
      '/api/integrations/i1/discoveries': envelope([]),
      '/api/providers': [{ tipo: 'DEMO', nome: 'DEMO', campos: [] }],
      '/api/alerts/notification-settings': {
        enabled: false,
        recipients: [],
        statuses: ['OPEN'],
        revision: 0,
        workerEnabled: false,
        smtpConfigured: false,
      },
      '/api/alerts/notifications': envelope([]),
      '/api/plants/p1/alert-policy': {
        communicationMinutes: 30,
        generationEnabled: false,
        lowPowerRatio: 0.1,
        highPowerRatio: 1.5,
        durationMinutes: 10,
        minimumSamples: 2,
        dayStartHour: 8,
        dayEndHour: 17,
        timeZone: 'America/Sao_Paulo',
        allowSimulated: false,
        revision: 0,
      },
      '/api/plants/p1/measurements/sources': [
        { id: 'link1', provider: 'DEMO', state: 'ACTIVE', linkedAt: '2026-01-01T00:00:00Z' },
      ],
    };
    if (method !== 'GET' || !(p in dados)) {
      inesperadas.push(method + ' ' + p);
      return route.fulfill({ status: 500, json: { message: 'Chamada inesperada no teste' } });
    }
    await route.fulfill({ json: dados[p] });
  });
  await page.goto(origin + rota);
  return {
    page,
    total: (p, method) => calls.filter((c) => c.p === '/api' + p && c.method === method).length,
  };
}

async function duplicar(form) {
  await form.evaluate((el) => {
    el.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    el.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}

test('sessão e login mantêm overlay até falha ou sucesso, com envio único e movimento reduzido', async (t) => {
  const sessao = espera(),
    falha = espera(),
    sucesso = espera();
  let tentativa = 0;
  const { page, total } = await abrir(t, 'login', async (route, p) => {
    if (p === '/api/auth/me') {
      await sessao.promise;
      await route.fulfill({ status: 401, json: { message: 'Faça login' } });
      return true;
    }
    if (p === '/api/auth/login') {
      tentativa++;
      const n = tentativa;
      await (n === 1 ? falha : sucesso).promise;
      await route.fulfill(
        n === 1
          ? { status: 503, json: { message: 'Serviço temporariamente indisponível.' } }
          : { json: { usuario } },
      );
      return true;
    }
  });
  await status(page, 'Verificando sua sessão...').waitFor();
  sessao.resolve();
  await page.getByRole('button', { name: 'Entrar', exact: true }).waitFor();
  await page.getByLabel('E-mail').fill('admin@example.test');
  await page.locator('input[autocomplete="current-password"]').fill('SenhaTeste123');
  await duplicar(page.locator('form'));
  await status(page, 'Entrando no SolarSystem...').waitFor();
  assert.equal(total('/auth/login', 'POST'), 1);
  assert.equal(await page.locator('button[type=submit]').isDisabled(), true);
  assert.equal(await page.locator('form').getAttribute('aria-busy'), 'true');
  assert.equal(await page.locator('.login').getAttribute('inert'), '');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await page.locator('.spinner').evaluate((el) => getComputedStyle(el).animationName), 'none');
  await accessibility(page, 'overlay de autenticação');
  if (process.env.PAINEL_SCREENSHOT_DIR) {
    await page.screenshot({ path: path.join(process.env.PAINEL_SCREENSHOT_DIR, 'login-carregando.png') });
    await page.setViewportSize({ width: 320, height: 768 });
    await page.screenshot({
      path: path.join(process.env.PAINEL_SCREENSHOT_DIR, 'login-carregando-mobile.png'),
    });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    await page.setViewportSize({ width: 1280, height: 720 });
  }
  falha.resolve();
  await page.getByRole('alert').filter({ hasText: 'temporariamente indisponível' }).waitFor();
  assert.equal(await page.locator('.carregamento-overlay').count(), 0);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await status(page, 'Entrando no SolarSystem...').waitFor();
  sucesso.resolve();
  await page.waitForURL(origin);
  assert.equal(total('/auth/login', 'POST'), 2);
  assert.equal(await page.locator('.carregamento-overlay').count(), 0);
});

test('usina mantém indicador, trata erro de rede, permite tentar novamente e protege cadastro e edição', async (t) => {
  const gates = [espera(), espera(), espera()];
  let escrita = 0,
    salva = { ...usina };
  const { page, total } = await abrir(t, 'usinas/cadastro', async (route, p, method) => {
    if (p === '/api/plants/p1' && method === 'GET') {
      await route.fulfill({ json: salva });
      return true;
    }
    if ((p === '/api/plants' && method === 'POST') || (p === '/api/plants/p1' && method === 'PATCH')) {
      const n = escrita++;
      await gates[n].promise;
      if (n === 0) await route.abort('failed');
      else {
        salva = { ...salva, ...route.request().postDataJSON(), revision: n + 1 };
        await route.fulfill({ json: salva });
      }
      return true;
    }
  });
  await page.getByLabel('Nome Usina', { exact: true }).fill('Usina Nova');
  await duplicar(page.locator('form'));
  await status(page, 'Salvando usina...').waitFor();
  assert.equal(total('/plants', 'POST'), 1);
  assert.equal(await page.getByLabel('Nome Usina', { exact: true }).isDisabled(), true);
  assert.equal(await page.locator('.carregamento-overlay').count(), 0);
  gates[0].resolve();
  await page.getByRole('alert').filter({ hasText: 'Verifique sua conexão' }).waitFor();
  assert.equal(await status(page, 'Salvando usina...').count(), 0);
  await page.getByRole('button', { name: 'Salvar usina', exact: true }).click();
  await status(page, 'Salvando usina...').waitFor();
  gates[1].resolve();
  await page.waitForURL('**/usinas/p1');
  await status(page, 'Usina cadastrada.').waitFor();
  await page.getByLabel('Cidade', { exact: true }).fill('Recife');
  await duplicar(page.locator('form'));
  await status(page, 'Salvando usina...').waitFor();
  assert.equal(total('/plants/p1', 'PATCH'), 1);
  gates[2].resolve();
  await status(page, 'Usina salva.').waitFor();
  assert.equal(await status(page, 'Salvando usina...').count(), 0);
});

for (const fluxo of [
  {
    rota: 'clientes',
    abrir: 'Novo cliente',
    campos: { Nome: 'Cliente Novo' },
    botao: 'Salvar',
    endpoint: '/clients',
    texto: 'Salvando cliente...',
  },
  {
    rota: 'usuarios',
    abrir: 'Novo usuário',
    campos: { Nome: 'Usuário Novo', 'E-mail': 'user@example.test', Senha: 'SenhaTeste123' },
    botao: 'Salvar',
    endpoint: '/users',
    texto: 'Salvando usuário...',
  },
  {
    rota: 'inversores?usina=p1',
    abrir: 'Novo inversor',
    campos: { Fabricante: 'Teste', Modelo: 'Modelo', 'Número de série': 'SN1' },
    botao: 'Salvar inversor',
    endpoint: '/plants/p1/inverters',
    texto: 'Salvando inversor...',
  },
]) {
  test(fluxo.rota + ' mostra espera, erro, sucesso e impede envio duplicado', async (t) => {
    const gates = [espera(), espera()];
    let n = 0;
    const { page, total } = await abrir(t, fluxo.rota, async (route, p, method) => {
      if (p === '/api' + fluxo.endpoint && method === 'POST') {
        const atual = n++;
        await gates[atual].promise;
        await route.fulfill(
          atual === 0
            ? { status: 400, json: { message: 'Revise os dados informados.' } }
            : { json: { id: 'novo', ...route.request().postDataJSON() } },
        );
        return true;
      }
    });
    await page.getByRole('button', { name: fluxo.abrir, exact: true }).click();
    for (const [label, valor] of Object.entries(fluxo.campos))
      await page.getByLabel(label, { exact: true }).fill(valor);
    await duplicar(page.locator('form'));
    await status(page, fluxo.texto).waitFor();
    assert.equal(total(fluxo.endpoint, 'POST'), 1);
    gates[0].resolve();
    await page.getByRole('alert').filter({ hasText: 'Revise os dados' }).waitFor();
    assert.equal(await status(page, fluxo.texto).count(), 0);
    await page.getByRole('button', { name: fluxo.botao, exact: true }).click();
    await status(page, fluxo.texto).waitFor();
    gates[1].resolve();
    await status(page, fluxo.rota.startsWith('inversores') ? 'Inversor salvo.' : 'Cadastro salvo.').waitFor();
    assert.equal(await status(page, fluxo.texto).count(), 0);
  });
}

test('operações simultâneas de integrações e notificações mantêm seus indicadores independentes', async (t) => {
  const integracao = espera(),
    notificacoes = espera(),
    politica = espera(),
    sininho = espera();
  const { page, total } = await abrir(t, 'configuracoes', async (route, p, method) => {
    if (p === '/api/alerts') {
      await sininho.promise;
      await route.fulfill({ json: envelope([]) });
      return true;
    }
    if (p === '/api/integrations' && method === 'POST') {
      await integracao.promise;
      await route.fulfill({ json: { id: 'nova' } });
      return true;
    }
    if (p === '/api/alerts/notification-settings' && method === 'PATCH') {
      await notificacoes.promise;
      await route.fulfill({ status: 503, json: { message: 'Notificações indisponíveis.' } });
      return true;
    }
    if (p === '/api/plants/p1/alert-policy' && method === 'PATCH') {
      await politica.promise;
      await route.fulfill({ json: {} });
      return true;
    }
  });
  await page.getByLabel('Nome da conta').fill('Nova conta');
  await page.getByLabel('Plataforma', { exact: false }).selectOption('DEMO');
  await page.getByLabel('Usina da política').selectOption('p1');
  assert.equal(await page.locator('.carregamento-overlay').count(), 0);
  await page.getByRole('button', { name: 'Cadastrar integração', exact: true }).click();
  await page.getByRole('button', { name: 'Salvar notificações', exact: true }).click();
  await page.getByRole('button', { name: 'Salvar política', exact: true }).click();
  await status(page, 'Cadastrando integração...').waitFor();
  await status(page, 'Salvando notificações...').waitFor();
  await status(page, 'Salvando política de alertas...').waitFor();
  assert.equal(total('/integrations', 'POST'), 1);
  assert.equal(total('/alerts/notification-settings', 'PATCH'), 1);
  integracao.resolve();
  await status(page, 'Integração cadastrada.').waitFor();
  assert.equal(await status(page, 'Cadastrando integração...').count(), 0);
  assert.equal(await status(page, 'Salvando notificações...').isVisible(), true);
  assert.equal(
    await page.getByRole('button', { name: 'Salvar notificações', exact: true }).isDisabled(),
    true,
  );
  notificacoes.resolve();
  await page.getByRole('alert').filter({ hasText: 'Notificações indisponíveis' }).waitFor();
  assert.equal(await status(page, 'Salvando notificações...').count(), 0);
  assert.equal(await status(page, 'Salvando política de alertas...').isVisible(), true);
  politica.resolve();
  await status(page, 'Política de alertas salva.').waitFor();
  assert.equal(await status(page, 'Salvando política de alertas...').count(), 0);
  sininho.resolve();
});

test('sincronização e ações de alarmes mostram espera até a resposta e recuperam falhas', async (t) => {
  const sync = [espera(), espera()],
    ack = espera(),
    resolver = [espera(), espera()];
  let sincronizacoes = 0,
    resolucoes = 0,
    reconhecido = false,
    resolvido = false;
  const { page, total } = await abrir(t, 'usinas', async (route, p, method) => {
    if (p === '/api/integrations/i1/sync') {
      const n = sincronizacoes++;
      await sync[n].promise;
      await route.fulfill(
        n === 0 ? { status: 503, json: { message: 'Coleta indisponível.' } } : { json: {} },
      );
      return true;
    }
    if (p === '/api/alerts' && !new URL(route.request().url()).searchParams.has('ativos')) {
      await route.fulfill({
        json: envelope([
          {
            id: 'a1',
            plant: usina,
            message: 'Sem comunicação',
            severity: 'WARNING',
            status: resolvido ? 'RESOLVED' : reconhecido ? 'ACKNOWLEDGED' : 'OPEN',
            openedAt: '2026-01-01T00:00:00Z',
          },
        ]),
      });
      return true;
    }
    if (p === '/api/alerts/a1/ack' && method === 'PATCH') {
      await ack.promise;
      reconhecido = true;
      await route.fulfill({ json: {} });
      return true;
    }
    if (p === '/api/alerts/a1/resolve' && method === 'PATCH') {
      const n = resolucoes++;
      await resolver[n].promise;
      if (n > 0) resolvido = true;
      await route.fulfill(
        n === 0 ? { status: 409, json: { message: 'A condição permanece ativa.' } } : { json: {} },
      );
      return true;
    }
  });
  await page.getByLabel('Integração', { exact: true }).selectOption('i1');
  await page.getByRole('button', { name: 'Sincronizar', exact: true }).click();
  await status(page, 'Sincronizando integração...').waitFor();
  assert.equal(total('/integrations/i1/sync', 'POST'), 1);
  sync[0].resolve();
  await page.getByRole('alert').filter({ hasText: 'Coleta indisponível.' }).waitFor();
  assert.equal(await status(page, 'Sincronizando integração...').count(), 0);
  await page.getByRole('button', { name: 'Sincronizar', exact: true }).click();
  await status(page, 'Sincronizando integração...').waitFor();
  sync[1].resolve();
  await status(page, 'Coleta concluída.').waitFor();
  await page.goto(origin + 'alarmes');
  await page.getByRole('button', { name: 'Reconhecer', exact: true }).click();
  await status(page, 'Reconhecendo alarme...').waitFor();
  ack.resolve();
  await status(page, 'Alerta reconhecido.').waitFor();
  await page.getByRole('button', { name: 'Resolver', exact: true }).click();
  await page.getByLabel('Motivo da resolução').fill('Revisão concluída');
  await duplicar(page.locator('form'));
  await status(page, 'Resolvendo alarme...').waitFor();
  assert.equal(total('/alerts/a1/resolve', 'PATCH'), 1);
  resolver[0].resolve();
  await page.getByRole('alert').filter({ hasText: 'A condição permanece ativa.' }).waitFor();
  assert.equal(await status(page, 'Resolvendo alarme...').count(), 0);
  await page.getByRole('button', { name: 'Confirmar resolução', exact: true }).click();
  await status(page, 'Resolvendo alarme...').waitFor();
  resolver[1].resolve();
  await status(page, 'Alerta resolvido.').waitFor();
});

test('geração e exportação do relatório têm esperas independentes, erro e nova tentativa', async (t) => {
  const geracao = espera(),
    exportacao = espera();
  let consultas = 0,
    exportacoes = 0;
  const { page, total } = await abrir(t, 'relatorios?usina=p1', async (route, p) => {
    if (p === '/api/plants/p1/reports') {
      if (++consultas > 1) await geracao.promise;
      await route.fulfill({
        json: { buckets: [{ bucket: '2026-01', peakPowerKw: 1, samples: 1, excludedPeriods: 0 }] },
      });
      return true;
    }
    if (p === '/api/plants/p1/reports/pdf') {
      if (++exportacoes === 1) {
        await exportacao.promise;
        await route.fulfill({ status: 503, json: { message: 'Exportação indisponível.' } });
      } else await route.fulfill({ contentType: 'application/pdf', body: '%PDF-teste' });
      return true;
    }
  });
  await page.getByLabel('Apresentação').selectOption('month');
  await page.getByRole('button', { name: 'Consultar relatório', exact: true }).click();
  await page.getByRole('cell', { name: '2026-01', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Exportar relatório PDF', exact: true }).click();
  await status(page, 'Exportando relatório PDF...').waitFor();
  assert.equal(
    await page.getByRole('button', { name: 'Exportar relatório CSV', exact: true }).isDisabled(),
    true,
  );
  await duplicar(page.locator('form'));
  await status(page, 'Gerando relatório...').waitFor();
  assert.equal(total('/plants/p1/reports', 'GET'), 2);
  geracao.resolve();
  await page.getByRole('cell', { name: '2026-01', exact: true }).waitFor();
  assert.equal(await status(page, 'Exportando relatório PDF...').isVisible(), true);
  exportacao.resolve();
  await page.getByRole('alert').filter({ hasText: 'Exportação indisponível' }).waitFor();
  assert.equal(await status(page, 'Exportando relatório PDF...').count(), 0);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Exportar relatório PDF', exact: true }).click();
  assert.equal((await download).suggestedFilename(), 'solarsystem-month.pdf');
  await status(page, 'Download do relatório iniciado.').waitFor();
});

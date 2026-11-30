import { ConfigModule } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { PrismaClient, Role } from '@prisma/client';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { hash } from 'bcryptjs';
import request from 'supertest';
import { AlertsModule } from '../src/alerts/alerts.module';
import { AuthModule } from '../src/auth/auth.module';
import { NOME_DO_COOKIE } from '../src/auth/sessao-cookie';
import { ClientsModule } from '../src/clients/clients.module';
import { configurarHttp } from '../src/config/http';
import { InvertersModule } from '../src/inverters/inverters.module';
import { CredentialEncryption } from '../src/integrations/credential-encryption';
import { IntegrationsModule } from '../src/integrations/integrations.module';
import { MeasurementsModule } from '../src/measurements/measurements.module';
import { PlantsModule } from '../src/plants/plants.module';
import { PlantsService } from '../src/plants/plants.service';
import { PlantCatalogService } from '../src/plants/plant-catalog.service';
import { PrismaModule } from '../src/prisma/prisma.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { UsersModule } from '../src/users/users.module';
import { IntegrationsService } from '../src/integrations/integrations.service';
import { ProviderRegistry } from '../src/providers/provider-registry';
import { catalogTransaction } from '../src/plants/catalog-transaction';
import { PasswordMailer } from '../src/auth/password-mailer';
import { PasswordService } from '../src/auth/password.service';
import { ClientsService } from '../src/clients/clients.service';
import { AccountDeletionService } from '../src/accounts/account-deletion.service';
import { CepService } from '../src/cep/cep.service';

const database = process.env.SOLARSYSTEM_PERMISSIONS_TEST_DATABASE_URL;
const suite = database ? describe : describe.skip;

suite('Isolamento de clientes via HTTP e PostgreSQL', () => {
  let prisma: PrismaClient;
  let app: NestExpressApplication;
  let jwt: JwtService;
  const range = { from: '2026-01-01T00:00:00Z', to: '2026-01-02T00:00:00Z', includeSimulated: 'true' };
  const zero = '00000000-0000-0000-0000-000000000000';
  const mailer = {
    habilitado: true,
    enviar: jest.fn<Promise<void>, [string, string]>(() => Promise.resolve()),
  };
  // O CEP é simulado: nenhum teste acessa o serviço externo.
  const cepFalso = {
    consultar: jest.fn(() =>
      Promise.resolve({
        cep: '39900000',
        logradouro: 'Rua Solar',
        bairro: null,
        cidade: 'Almenara',
        uf: 'MG',
      }),
    ),
  };
  // Cadastro completo e válido, como o formulário exige.
  const usinaCompleta = (name: string, extra: Record<string, unknown> = {}) => ({
    name,
    capacityKwp: 25,
    installationType: 'ROOFTOP',
    postalCode: '39900-000',
    street: 'Rua Solar',
    city: 'Almenara',
    state: 'MG',
    latitude: -16.18,
    longitude: -40.69,
    ...extra,
  });

  beforeAll(async () => {
    const alvo = new URL(database!);
    expect(alvo.hostname).toBe('127.0.0.1');
    expect(alvo.pathname).toBe('/solarsystem_permissions_validation');
    prisma = new PrismaClient({ datasourceUrl: alvo.href });
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          skipProcessEnv: true,
          load: [
            () => ({
              NODE_ENV: 'test',
              JWT_SECRET: 'segredo-exclusivo-do-teste-de-isolamento',
              JWT_EXPIRES_IN: 60,
              SYNC_INTERVAL_MIN: 0,
              WEB_ORIGIN: 'http://localhost:5173',
              INTEGRATION_CREDENTIALS_KEY: Buffer.alloc(32, 7).toString('base64'),
            }),
          ],
        }),
        PrismaModule,
        AuthModule,
        ClientsModule,
        PlantsModule,
        AlertsModule,
        InvertersModule,
        MeasurementsModule,
        IntegrationsModule,
        UsersModule,
      ],
    })
      .overrideProvider(PasswordMailer)
      .useValue(mailer)
      .overrideProvider(CepService)
      .useValue(cepFalso)
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();
    app = module.createNestApplication<NestExpressApplication>();
    configurarHttp(app, { NODE_ENV: 'test', WEB_ORIGIN: 'http://localhost:5173', TRUSTED_PROXY_IPS: [] });
    await app.init();
    jwt = app.get(JwtService);
  });

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  async function sessao(role: Role, clientId: string | null) {
    const usuario = await prisma.user.create({
      data: {
        name: 'Conta de teste',
        email: `${randomUUID()}@example.test`,
        passwordHash: 'fixture',
        role,
        clientId,
      },
    });
    return `${NOME_DO_COOKIE}=${jwt.sign({ sub: usuario.id, role, sv: 0 })}`;
  }

  function post(path: string, cookie: string, body: object = {}) {
    return request(app.getHttpServer())
      .post('/api' + path)
      .set('Cookie', cookie)
      .set('X-CSRF-Protection', '1')
      .send(body);
  }
  async function aguardar(check: () => Promise<boolean>) {
    for (let i = 0; i < 200; i++) {
      if (await check()) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('Operação assíncrona do teste não concluiu');
  }
  async function tokenDoEmail(email: string) {
    await aguardar(() => Promise.resolve(mailer.enviar.mock.calls.some((call) => call[0] === email)));
    const link = mailer.enviar.mock.calls.find((call) => call[0] === email)![1];
    return new URLSearchParams(new URL(link).hash.slice(1)).get('token')!;
  }

  for (const role of [Role.ADMIN, Role.OPERATOR]) {
    it(`${role} cadastra cliente e uma única conta CLIENT com o mesmo vínculo`, async () => {
      const cookie = await sessao(role, null);
      const email = `${randomUUID()}@example.test`;
      const existing = await prisma.user.findUniqueOrThrow({
        where: { id: jwt.verify<{ sub: string }>(cookie.split('=')[1]).sub },
      });
      const response = await post('/clients', cookie, { name: 'Cadastro unificado', email }).expect(201);
      const cliente = response.body as { id: string; firstAccess: string };
      expect(typeof cliente.firstAccess).toBe('string');
      expect(/passwordHash|passwordReset|token=/.test(response.text)).toBe(false);
      const accounts = await prisma.user.findMany({ where: { clientId: cliente.id } });
      expect(accounts).toHaveLength(1);
      expect(accounts[0]).toMatchObject({ role: Role.CLIENT, email, active: true, clientId: cliente.id });
      expect(accounts[0].passwordHash.startsWith('$2')).toBe(true);
      await tokenDoEmail(email);
      expect(await prisma.user.findUnique({ where: { id: existing.id } })).toEqual(existing);
      await post('/clients', cookie, { name: 'Duplicado', email: email.toUpperCase() }).expect(409);
      await post('/clients', cookie, { name: 'Sem acesso' }).expect(400);
      await post('/clients', cookie, {
        name: 'Elevação indevida',
        email: `${randomUUID()}@example.test`,
        role: 'ADMIN',
      }).expect(400);
    });
  }

  it('duplicidade concorrente cria somente um par, sem vincular cadastro por coincidência de e-mail', async () => {
    const cookie = await sessao(Role.ADMIN, null);
    const email = `${randomUUID()}@example.test`;
    const results = await Promise.all([
      post('/clients', cookie, { name: 'Concorrente', email }),
      post('/clients', cookie, { name: 'Concorrente', email: email.toUpperCase() }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await prisma.user.count({ where: { email } })).toBe(1);
    expect(await prisma.client.count({ where: { email } })).toBe(1);
    await tokenDoEmail(email);
    const staff = await prisma.user.findUniqueOrThrow({
      where: { id: jwt.verify<{ sub: string }>(cookie.split('=')[1]).sub },
    });
    await post('/clients', cookie, { name: 'Ambíguo', email: staff.email }).expect(409);
    const legacy = await prisma.client.create({
      data: { name: 'Legado sem conta', email: `${randomUUID()}@example.test` },
    });
    await post('/clients', cookie, { name: 'Legado duplicado', email: legacy.email }).expect(409);
    expect(await prisma.user.count({ where: { clientId: legacy.id } })).toBe(0);
    expect(await prisma.client.findUnique({ where: { id: legacy.id } })).toEqual(legacy);
  });

  it('falha ao criar a conta reverte cliente e auditoria e não agenda convite', async () => {
    const email = `${randomUUID()}@example.test`;
    const client = prisma.$extends({
      query: {
        user: {
          create() {
            return Promise.reject(new Error('fixture account failure'));
          },
        },
      },
    });
    const senhas = { solicitar: jest.fn() };
    const service = new ClientsService(
      client as unknown as PrismaService,
      senhas as unknown as PasswordService,
    );
    const audits = await prisma.securityAuditEvent.count();
    await expect(service.criar({ name: 'Rollback unificado', email })).rejects.toThrow(
      'fixture account failure',
    );
    expect(await prisma.client.count({ where: { email } })).toBe(0);
    expect(await prisma.user.count({ where: { email } })).toBe(0);
    expect(await prisma.securityAuditEvent.count()).toBe(audits);
    expect(senhas.solicitar).not.toHaveBeenCalled();
  });

  it('primeiro acesso define senha, permite login, consome o token e mantém isolamento e permissões', async () => {
    const admin = await sessao(Role.ADMIN, null);
    const email = `${randomUUID()}@example.test`;
    const response = await post('/clients', admin, { name: 'Primeiro acesso', email }).expect(201);
    const cliente = response.body as { id: string };
    const token = await tokenDoEmail(email);
    const novaSenha = 'SenhaPrimeiroAcesso123';
    await post('/auth/login', '', { email, senha: novaSenha }).expect(401);
    await post('/auth/password/reset', '', { token, novaSenha }).expect(204);
    await post('/auth/password/reset', '', { token, novaSenha }).expect(400);
    const login = await post('/auth/login', '', { email, senha: novaSenha }).expect(200);
    const cookie = login.get('Set-Cookie')![0].split(';')[0];
    const own = await post(
      '/plants',
      admin,
      usinaCompleta('Primeira usina', { clientId: cliente.id }),
    ).expect(201);
    await post('/plants', admin, usinaCompleta('Segunda usina', { clientId: cliente.id })).expect(201);
    const other = await prisma.client.create({ data: { name: 'Outro titular' } });
    const foreign = await post(
      '/plants',
      admin,
      usinaCompleta('Usina alheia', { clientId: other.id }),
    ).expect(201);
    const ownId = (own.body as { id: string }).id;
    const foreignId = (foreign.body as { id: string }).id;
    const get = (route: string) =>
      request(app.getHttpServer())
        .get('/api' + route)
        .set('Cookie', cookie);
    const list = await get('/plants').expect(200);
    expect((list.body as { total: number }).total).toBe(2);
    await get(`/plants/${ownId}`).expect(200);
    await get(`/plants/${foreignId}`).expect(404);
    await get(`/plants/${foreignId}/measurements`).query(range).expect(404);
    await get('/users').expect(403);
    await post('/clients', cookie, { name: 'Indevido', email: `${randomUUID()}@example.test` }).expect(403);
    await post(`/clients/${other.id}/first-access`, cookie).expect(403);
    for (const body of [
      usinaCompleta('Sem cliente'),
      usinaCompleta('Cliente nulo', { clientId: null }),
      usinaCompleta('Inexistente', { clientId: randomUUID() }),
    ])
      await post('/plants', admin, body).expect(400);
    await request(app.getHttpServer())
      .patch(`/api/plants/${ownId}/client`)
      .set('Cookie', admin)
      .set('X-CSRF-Protection', '1')
      .send({ clientId: null })
      .expect(400);
    await post('/users', admin, {
      name: 'Conta CLIENT isolada',
      email: `${randomUUID()}@example.test`,
      role: 'CLIENT',
      clientId: cliente.id,
      senha: novaSenha,
    }).expect(400);
    expect(await prisma.plant.findUnique({ where: { id: foreignId } })).not.toBeNull();
  });

  it('falha de e-mail preserva o cadastro e o reenvio reutiliza a conta existente', async () => {
    const admin = await sessao(Role.ADMIN, null);
    const email = `${randomUUID()}@example.test`;
    mailer.enviar.mockRejectedValueOnce(new Error('fixture SMTP failure'));
    const response = await post('/clients', admin, { name: 'Reenvio seguro', email }).expect(201);
    const cliente = response.body as { id: string };
    await tokenDoEmail(email);
    await aguardar(
      async () => (await prisma.user.findUniqueOrThrow({ where: { email } })).passwordResetDigest === null,
    );
    const account = await prisma.user.findUniqueOrThrow({ where: { email } });
    const count = mailer.enviar.mock.calls.length;
    await post(`/clients/${cliente.id}/first-access`, admin).expect(202);
    await aguardar(() => Promise.resolve(mailer.enviar.mock.calls.length > count));
    expect(await prisma.user.count({ where: { clientId: cliente.id } })).toBe(1);
    expect((await prisma.user.findUniqueOrThrow({ where: { email } })).passwordHash).toBe(
      account.passwordHash,
    );
  });

  it('token expirado não altera credenciais e alterações cadastrais mantêm cliente e conta coerentes', async () => {
    const admin = await sessao(Role.ADMIN, null);
    const email = `${randomUUID()}@example.test`;
    const created = await post('/clients', admin, { name: 'Conta coerente', email }).expect(201);
    const cliente = created.body as { id: string };
    const token = await tokenDoEmail(email);
    const account = await prisma.user.findUniqueOrThrow({ where: { email } });
    await prisma.user.update({ where: { id: account.id }, data: { passwordResetExpiresAt: new Date(0) } });
    await post('/auth/password/reset', '', { token, novaSenha: 'SenhaNaoAplicada123' }).expect(400);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: account.id } })).passwordHash).toBe(
      account.passwordHash,
    );
    const patch = (path: string, body: object) =>
      request(app.getHttpServer())
        .patch('/api' + path)
        .set('Cookie', admin)
        .set('X-CSRF-Protection', '1')
        .send(body);
    const novoEmail = `${randomUUID()}@example.test`;
    await patch(`/clients/${cliente.id}`, { name: 'Nome atualizado', email: novoEmail }).expect(200);
    expect(await prisma.user.findUnique({ where: { id: account.id } })).toMatchObject({
      email: novoEmail,
      name: 'Nome atualizado',
      passwordHash: account.passwordHash,
      sessionVersion: account.sessionVersion + 1,
      passwordResetDigest: null,
    });
    await patch(`/users/${account.id}`, { name: 'Nome pela conta' }).expect(200);
    expect(await prisma.client.findUnique({ where: { id: cliente.id } })).toMatchObject({
      name: 'Nome pela conta',
      email: novoEmail,
    });
    await patch(`/users/${account.id}`, { role: 'ADMIN' }).expect(400);
    await patch(`/users/${account.id}`, { clientId: randomUUID() }).expect(400);
    await patch(`/clients/${cliente.id}`, { email: null }).expect(400);
    expect(await prisma.user.count({ where: { clientId: cliente.id } })).toBe(1);
  });

  it('importação exige cliente válido e preserva o vínculo nas repetições', async () => {
    const admin = await sessao(Role.ADMIN, null);
    const integration = await conta();
    const cliente = await prisma.client.create({ data: { name: 'Titular da descoberta' } });
    const discovery = await prisma.plantDiscovery.create({
      data: {
        integrationId: integration.id,
        externalId: 'nova-usina',
        observedAt: new Date(),
        snapshot: {
          externalId: 'nova-usina',
          name: 'Descoberta com dono',
          city: null,
          state: null,
          capacityKwp: 10,
          status: 'ONLINE',
          currentPowerKw: 1,
          todayEnergyKwh: 2,
          totalEnergyKwh: 3,
          lastDataAt: new Date().toISOString(),
        },
      },
    });
    const route = `/integrations/${integration.id}/discoveries/${discovery.id}/import`;
    await post(route, admin, { revision: 0 }).expect(400);
    await post(route, admin, { revision: 0, clientId: randomUUID() }).expect(400);
    expect(await prisma.plant.count({ where: { integrationId: integration.id } })).toBe(0);
    const result = await post(route, admin, { revision: 0, clientId: cliente.id }).expect(201);
    const plantId = (result.body as { plantId: string }).plantId;
    expect(await prisma.plant.findUnique({ where: { id: plantId } })).toMatchObject({
      clientId: cliente.id,
      origin: 'IMPORTED',
    });
    await post(route, admin, { revision: 0, clientId: cliente.id }).expect(201);
    expect(await prisma.plant.count({ where: { integrationId: integration.id } })).toBe(1);
  });

  async function acesso(role: Role, clientId: string | null = null) {
    const token = randomBytes(32).toString('base64url');
    const user = await prisma.user.create({
      data: {
        name: 'Conta para exclusão',
        email: `${randomUUID()}@example.test`,
        role,
        clientId,
        passwordHash: await hash('SenhaExclusao123', 4),
        passwordResetDigest: createHash('sha256').update(token).digest('hex'),
        passwordResetExpiresAt: new Date(Date.now() + 60000),
      },
    });
    return {
      user,
      token,
      cookie: `${NOME_DO_COOKIE}=${jwt.sign({ sub: user.id, role, sv: 0 })}`,
      ator: { id: user.id, nome: user.name, email: user.email, role, clientId },
    };
  }
  async function clienteComUsinas(integrationId: string, quantidade: number) {
    const client = await prisma.client.create({ data: { name: 'Cliente a excluir' } });
    const account = await acesso(Role.CLIENT, client.id);
    const plants: Awaited<ReturnType<typeof operacional>>[] = [];
    for (let i = 0; i < quantidade; i++) {
      const item = await operacional(integrationId);
      item.plant = await prisma.plant.update({ where: { id: item.plant.id }, data: { clientId: client.id } });
      plants.push(item);
    }
    return { client, account, plants };
  }
  function apagar(path: string, cookie?: string) {
    const req = request(app.getHttpServer())
      .delete('/api' + path)
      .set('X-CSRF-Protection', '1');
    return cookie ? req.set('Cookie', cookie) : req;
  }
  async function snapshotCliente(fixture: Awaited<ReturnType<typeof clienteComUsinas>>) {
    return {
      client: await prisma.client.findUnique({ where: { id: fixture.client.id } }),
      user: await prisma.user.findUnique({ where: { id: fixture.account.user.id } }),
      plants: await Promise.all(fixture.plants.map(snapshotOperacional)),
    };
  }

  for (const [role, base, count] of [
    [Role.ADMIN, 'clients', 2],
    [Role.OPERATOR, 'clients', 1],
    [Role.ADMIN, 'users', 1],
    [Role.OPERATOR, 'users', 2],
  ] as const) {
    it(`${role} DELETE ${base} exclui cliente e ${count} usina(s) completas, preservando terceiros e sessões`, async () => {
      const actor = await acesso(role);
      const integration = await conta();
      const target = await clienteComUsinas(integration.id, count);
      const other = await clienteComUsinas(integration.id, 1);
      const before = await snapshotCliente(other);
      const settings = await prisma.alertNotificationSettings.findMany();
      const id = base === 'clients' ? target.client.id : target.account.user.id;
      const response = await apagar(`/${base}/${id}`, actor.cookie).expect(204);
      expect(response.text).toBe('');
      expect(await prisma.client.findUnique({ where: { id: target.client.id } })).toBeNull();
      expect(await prisma.user.findUnique({ where: { id: target.account.user.id } })).toBeNull();
      for (const plant of target.plants)
        expect(await snapshotOperacional(plant)).toEqual({
          plant: null,
          inverters: [],
          measurements: [],
          alerts: [],
          events: [],
          emails: [],
          policies: [],
          links: [],
          discoveries: [],
          audits: [],
        });
      expect(await snapshotCliente(other)).toEqual(before);
      expect(await prisma.alertNotificationSettings.findMany()).toEqual(settings);
      expect(await prisma.integration.findUnique({ where: { id: integration.id } })).toEqual({
        ...integration,
        revision: integration.revision + count,
        updatedAt: expect.any(Date) as unknown,
      });
      expect(await prisma.plantSyncExclusion.count({ where: { integrationId: integration.id } })).toBe(count);
      expect(
        await prisma.securityAuditEvent.count({
          where: { entityId: target.client.id, action: 'deleted', actorId: actor.user.id },
        }),
      ).toBe(1);
      await request(app.getHttpServer()).get('/api/auth/me').set('Cookie', target.account.cookie).expect(401);
      await post('/auth/login', '', { email: target.account.user.email, senha: 'SenhaExclusao123' }).expect(
        401,
      );
      await post('/auth/password/reset', '', {
        token: target.account.token,
        novaSenha: 'SenhaNaoAplicada123',
      }).expect(400);
      await request(app.getHttpServer()).get('/api/auth/me').set('Cookie', other.account.cookie).expect(200);
      await apagar(`/${base}/${id}`, actor.cookie).expect(404);
    });
  }

  it('ADMIN exclui OPERATOR e preserva cliente, usina e histórico com referências técnicas independentes', async () => {
    const admin = await acesso(Role.ADMIN);
    const operator = await acesso(Role.OPERATOR);
    const integration = await conta();
    const owner = await clienteComUsinas(integration.id, 1);
    const plant = owner.plants[0];
    await prisma.alert.update({
      where: { id: plant.alert.id },
      data: { acknowledgedById: operator.user.id },
    });
    const event = await prisma.alertEvent.create({
      data: { alertId: plant.alert.id, status: 'OPEN', actorId: operator.user.id },
    });
    const audit = await prisma.plantAuditEvent.create({
      data: { plantId: plant.plant.id, actorId: operator.user.id, operation: 'EDIT', details: {} },
    });
    const before = await snapshotCliente(owner);
    await apagar(`/users/${operator.user.id}`, admin.cookie).expect(204);
    expect(await prisma.user.findUnique({ where: { id: operator.user.id } })).toBeNull();
    expect(await snapshotCliente(owner)).toEqual({
      ...before,
      plants: before.plants.map((item) => ({
        ...item,
        alerts: item.alerts.map((alert) => ({ ...alert, acknowledgedById: null })),
      })),
    });
    expect(await prisma.alertEvent.findUnique({ where: { id: event.id } })).toEqual(event);
    expect(await prisma.plantAuditEvent.findUnique({ where: { id: audit.id } })).toEqual(audit);
    expect(await prisma.integration.findUnique({ where: { id: integration.id } })).toEqual(integration);
    await request(app.getHttpServer()).get('/api/auth/me').set('Cookie', operator.cookie).expect(401);
    await post('/auth/login', '', { email: operator.user.email, senha: 'SenhaExclusao123' }).expect(401);
    await post('/auth/password/reset', '', {
      token: operator.token,
      novaSenha: 'SenhaNaoAplicada123',
    }).expect(400);
  });

  it('protege ADMIN, impede OPERATOR excluir técnicos e nega CLIENT, anônimos e IDs inválidos', async () => {
    const admin = await acesso(Role.ADMIN),
      op = await acesso(Role.OPERATOR),
      other = await acesso(Role.OPERATOR);
    const integration = await conta();
    const target = await clienteComUsinas(integration.id, 0);
    const before = await prisma.user.findMany({
      where: { id: { in: [admin.user.id, op.user.id, other.user.id, target.account.user.id] } },
      orderBy: { id: 'asc' },
    });
    await apagar(`/users/${other.user.id}`, op.cookie)
      .send({ role: 'ADMIN', clientId: target.client.id })
      .expect(403);
    for (const cookie of [admin.cookie, op.cookie, target.account.cookie])
      await apagar(`/users/${admin.user.id}`, cookie).expect(403);
    await apagar(`/users/${other.user.id}`, target.account.cookie).expect(403);
    await apagar(`/clients/${target.client.id}`, target.account.cookie).expect(403);
    await apagar(`/users/${other.user.id}`).expect(401);
    await apagar(`/clients/${target.client.id}`).expect(401);
    for (const base of ['users', 'clients']) {
      await apagar(`/${base}/invalido`, admin.cookie).expect(400);
      await apagar(`/${base}/${randomUUID()}`, admin.cookie).expect(404);
    }
    expect(
      await prisma.user.findMany({ where: { id: { in: before.map((u) => u.id) } }, orderBy: { id: 'asc' } }),
    ).toEqual(before);
    expect(await prisma.client.findUnique({ where: { id: target.client.id } })).not.toBeNull();
  });

  it('cliente sem usinas é removido e vínculos legados ambíguos permanecem intactos', async () => {
    const actor = await acesso(Role.OPERATOR);
    const integration = await conta();
    const empty = await clienteComUsinas(integration.id, 0);
    await apagar(`/clients/${empty.client.id}`, actor.cookie).expect(204);
    const target = await clienteComUsinas(integration.id, 1);
    const staff = await acesso(Role.OPERATOR, target.client.id);
    const before = await snapshotCliente(target);
    await apagar(`/clients/${target.client.id}`, actor.cookie).expect(409);
    await apagar(`/users/${target.account.user.id}`, actor.cookie).expect(409);
    expect(await snapshotCliente(target)).toEqual(before);
    expect(await prisma.user.findUnique({ where: { id: staff.user.id } })).toEqual(staff.user);
    const legacy = await prisma.client.create({ data: { name: 'Cliente legado sem conta' } });
    await apagar(`/clients/${legacy.id}`, actor.cookie).expect(409);
    expect(await prisma.client.findUnique({ where: { id: legacy.id } })).toEqual(legacy);
  });

  it('falha na última remoção reverte todas as usinas, conta, reservas e auditoria do cliente', async () => {
    const actor = await acesso(Role.ADMIN);
    const integration = await conta();
    const target = await clienteComUsinas(integration.id, 2);
    const before = await snapshotCliente(target);
    const audits = await prisma.securityAuditEvent.count();
    const client = prisma.$extends({
      query: {
        client: {
          delete() {
            return Promise.reject(new Error('fixture customer rollback'));
          },
        },
      },
    });
    const service = new AccountDeletionService(client as unknown as PrismaService);
    await expect(service.removerCliente(target.client.id, actor.ator)).rejects.toThrow(
      'fixture customer rollback',
    );
    expect(await snapshotCliente(target)).toEqual(before);
    expect(await prisma.integration.findUnique({ where: { id: integration.id } })).toEqual(integration);
    expect(await prisma.plantSyncExclusion.count({ where: { integrationId: integration.id } })).toBe(0);
    expect(await prisma.securityAuditEvent.count()).toBe(audits);
  });

  it('exclusões simultâneas de cliente e conta compartilham a mesma transação de negócio', async () => {
    const actor = await acesso(Role.ADMIN);
    const integration = await conta();
    const target = await clienteComUsinas(integration.id, 2);
    const results = await Promise.all([
      apagar(`/clients/${target.client.id}`, actor.cookie),
      apagar(`/users/${target.account.user.id}`, actor.cookie),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([204, 404]);
    expect(await prisma.plant.count({ where: { clientId: target.client.id } })).toBe(0);
    expect(await prisma.user.count({ where: { id: target.account.user.id } })).toBe(0);
    expect(
      await prisma.securityAuditEvent.count({ where: { entityId: target.client.id, action: 'deleted' } }),
    ).toBe(1);
  });

  it('criar uma usina durante a exclusão espera o lock e não deixa dependências órfãs', async () => {
    const actor = await acesso(Role.ADMIN);
    const integration = await conta();
    const target = await clienteComUsinas(integration.id, 1);
    let release!: () => void, entered!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const client = prisma.$extends({
      query: {
        client: {
          async delete({ args, query }) {
            entered();
            await gate;
            return query(args);
          },
        },
      },
    });
    const deletion = new AccountDeletionService(client as unknown as PrismaService).removerCliente(
      target.client.id,
      actor.ator,
    );
    const outcome = deletion.then(
      () => null,
      (error: unknown) => error,
    );
    try {
      await started;
      const creation = app
        .get(PlantsService)
        .criar(usinaCompleta('Não pode ficar órfã', { clientId: target.client.id }) as never, actor.ator);
      const created = creation.then(
        () => null,
        (error: unknown) => error,
      );
      release();
      expect(await outcome).toBeNull();
      expect(await created).toMatchObject({ status: 400 });
      expect(await prisma.plant.count({ where: { clientId: target.client.id } })).toBe(0);
      expect(await prisma.client.count({ where: { id: target.client.id } })).toBe(0);
    } finally {
      release();
    }
  });

  it('exclusão de cliente invalida sync em voo, reserva todas as identidades e mantém outra usina sincronizando', async () => {
    const actor = await acesso(Role.OPERATOR);
    const integration = await conta();
    const target = await clienteComUsinas(integration.id, 2);
    const other = await clienteComUsinas(integration.id, 1);
    const remotePlant = other.plants[0];
    await prisma.$transaction(async (tx) => {
      await tx.plantExternalLink.update({
        where: { id: remotePlant.link.id },
        data: { state: 'ACTIVE', detachedAt: null },
      });
      await tx.plant.update({
        where: { id: remotePlant.plant.id },
        data: { integrationId: integration.id, externalId: remotePlant.link.externalId },
      });
    });
    const snapshots = [...target.plants, remotePlant].map((item) => ({
      externalId: item.link.externalId,
      name: item.plant.name,
      capacityKwp: 10,
      city: null,
      state: null,
      status: 'ONLINE' as const,
      currentPowerKw: 1,
      todayEnergyKwh: 2,
      totalEnergyKwh: 3,
      lastDataAt: new Date(),
    }));
    let release!: () => void, entered!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const adapter = app.get(ProviderRegistry).obter('DEMO');
    const spy = jest.spyOn(adapter, 'listarUsinas').mockImplementation(async () => {
      entered();
      await gate;
      return snapshots;
    });
    try {
      const running = app.get(IntegrationsService).sincronizar(integration.id);
      const outcome = running.then(
        () => null,
        (error: unknown) => error,
      );
      await started;
      await apagar(`/clients/${target.client.id}`, actor.cookie).expect(204);
      release();
      expect(await outcome).toMatchObject({ status: 409 });
      expect(await app.get(IntegrationsService).sincronizar(integration.id)).toMatchObject({
        usinasSincronizadas: 1,
        descobertasPendentes: 0,
        identidadesReservadas: 2,
      });
      expect(await prisma.plant.count({ where: { clientId: target.client.id } })).toBe(0);
      expect(
        await prisma.plantDiscovery.count({
          where: {
            integrationId: integration.id,
            externalId: { in: target.plants.map((plant) => plant.link.externalId) },
          },
        }),
      ).toBe(0);
      expect(await prisma.plantDiscovery.count({ where: { plantId: remotePlant.plant.id } })).toBe(1);
      expect(await prisma.plant.findUnique({ where: { id: remotePlant.plant.id } })).toMatchObject({
        clientId: other.client.id,
      });
      expect(await prisma.user.findUnique({ where: { id: other.account.user.id } })).toEqual(
        other.account.user,
      );
      expect(await prisma.integration.findUnique({ where: { id: integration.id } })).toMatchObject({
        enabled: true,
        archivedAt: null,
      });
    } finally {
      release();
      spy.mockRestore();
    }
  });

  it('uma notificação em envio na última usina cancela a exclusão inteira do cliente, sem bloquear históricos concluídos', async () => {
    const actor = await acesso(Role.ADMIN);
    const integration = await conta();
    const target = await clienteComUsinas(integration.id, 2);
    const last = [...target.plants].sort((a, b) => a.plant.id.localeCompare(b.plant.id))[1];
    await prisma.alertEmail.updateMany({ where: { eventId: last.event.id }, data: { status: 'SENDING' } });
    const before = await snapshotCliente(target);
    const auditCount = await prisma.securityAuditEvent.count();
    await apagar(`/clients/${target.client.id}`, actor.cookie).expect(409);
    expect(await snapshotCliente(target)).toEqual(before);
    expect(await prisma.securityAuditEvent.count()).toBe(auditCount);
    expect(await prisma.plantSyncExclusion.count({ where: { integrationId: integration.id } })).toBe(0);
    expect(await prisma.integration.findUnique({ where: { id: integration.id } })).toEqual(integration);
    await prisma.alertEmail.updateMany({ where: { eventId: last.event.id }, data: { status: 'SENT' } });
    await apagar(`/clients/${target.client.id}`, actor.cookie).expect(204);
    expect(await prisma.client.findUnique({ where: { id: target.client.id } })).toBeNull();
  });

  function excluir(id: string, cookie?: string) {
    const req = request(app.getHttpServer()).delete(`/api/plants/${id}`).set('X-CSRF-Protection', '1');
    return cookie ? req.set('Cookie', cookie) : req;
  }

  async function operacional(integrationId: string) {
    return prisma.$transaction(async (tx) => {
      const plant = await tx.plant.create({ data: { name: 'Histórico completo', origin: 'MANUAL' } });
      const link = await tx.plantExternalLink.create({
        data: {
          plantId: plant.id,
          integrationId,
          externalId: plant.id,
          state: 'DETACHED',
          remoteMetadata: {},
          observedAt: new Date(),
          detachedAt: new Date(),
        },
      });
      const inverter = await tx.inverter.create({
        data: {
          plantId: plant.id,
          manufacturer: 'Teste',
          manufacturerKey: 'TESTE',
          model: 'M',
          serialNumber: plant.id,
          serialKey: plant.id.toUpperCase(),
        },
      });
      await tx.measurement.createMany({
        data: [null, inverter.id].map((inverterId) => ({
          plantId: plant.id,
          inverterId,
          sourceLinkId: link.id,
          sourceProvider: 'DEMO' as const,
          measuredAt: new Date(),
          periodStartAt: new Date(Date.now() - 60000),
          quality: 'VALID' as const,
          periodEnergyKwh: 2,
          isSimulated: true,
        })),
      });
      const alert = await tx.alert.create({
        data: {
          plantId: plant.id,
          integrationId,
          type: 'PLANT_FAULT',
          severity: 'WARNING',
          message: 'Histórico',
        },
      });
      const event = await tx.alertEvent.create({ data: { alertId: alert.id, status: 'OPEN' } });
      await tx.alertEmail.create({ data: { eventId: event.id, recipient: 'fixture@example.test' } });
      await tx.alertPolicy.create({ data: { plantId: plant.id } });
      await tx.plantAuditEvent.create({ data: { plantId: plant.id, operation: 'EDIT', details: {} } });
      await tx.plantDiscovery.create({
        data: {
          integrationId,
          externalId: plant.id,
          plantId: plant.id,
          snapshot: {},
          observedAt: new Date(),
        },
      });
      return { plant, link, inverter, alert, event };
    });
  }

  async function conta() {
    const id = randomUUID();
    const cipher = new CredentialEncryption(Buffer.alloc(32, 7).toString('base64'));
    return prisma.integration.create({
      data: {
        id,
        name: 'Conta preservada',
        provider: 'DEMO',
        credentials: cipher.cifrar({}, id, 'DEMO'),
      },
    });
  }

  async function snapshotOperacional(fixture: Awaited<ReturnType<typeof operacional>>) {
    const plantId = fixture.plant.id;
    return {
      plant: await prisma.plant.findUnique({ where: { id: plantId } }),
      inverters: await prisma.inverter.findMany({ where: { plantId } }),
      measurements: await prisma.measurement.findMany({ where: { plantId } }),
      alerts: await prisma.alert.findMany({ where: { plantId } }),
      events: await prisma.alertEvent.findMany({ where: { alert: { plantId } } }),
      emails: await prisma.alertEmail.findMany({ where: { event: { alert: { plantId } } } }),
      policies: await prisma.alertPolicy.findMany({ where: { plantId } }),
      links: await prisma.plantExternalLink.findMany({ where: { plantId } }),
      discoveries: await prisma.plantDiscovery.findMany({ where: { plantId } }),
      audits: await prisma.plantAuditEvent.findMany({ where: { plantId } }),
    };
  }

  for (const role of [Role.ADMIN, Role.OPERATOR]) {
    it(`${role} exclui todos os dependentes e preserva outra usina e conta compartilhada`, async () => {
      const integration = await conta();
      const target = await operacional(integration.id);
      const other = await operacional(integration.id);
      const before = await snapshotOperacional(other);
      const cookie = await sessao(role, null);
      await excluir(target.plant.id, cookie).expect(204);
      expect(await snapshotOperacional(target)).toEqual({
        plant: null,
        inverters: [],
        measurements: [],
        alerts: [],
        events: [],
        emails: [],
        policies: [],
        links: [],
        discoveries: [],
        audits: [],
      });
      expect(await snapshotOperacional(other)).toEqual(before);
      expect(await prisma.integration.findUnique({ where: { id: integration.id } })).toEqual({
        ...integration,
        revision: integration.revision + 1,
        updatedAt: expect.any(Date) as unknown,
      });
      expect(
        await prisma.securityAuditEvent.findFirst({ where: { entityId: target.plant.id } }),
      ).toMatchObject({
        action: 'PLANT_DELETED',
        actorRole: role,
        plantName: target.plant.name,
        actorId: jwt.verify<{ sub: string }>(cookie.split('=')[1]).sub,
        createdAt: expect.any(Date) as unknown,
      });
      expect(await prisma.plantSyncExclusion.count({ where: { integrationId: integration.id } })).toBe(1);
    });
  }

  it('OPERATOR exclui diretamente uma usina sem dependentes', async () => {
    const plant = await prisma.plant.create({ data: { name: 'Simples', origin: 'MANUAL' } });
    await excluir(plant.id, await sessao(Role.OPERATOR, null)).expect(204);
    expect(await prisma.plant.count({ where: { id: plant.id } })).toBe(0);
  });

  it('aguarda notificação em envio sem excluir parcialmente e permite nova tentativa', async () => {
    const integration = await conta();
    const target = await operacional(integration.id);
    await prisma.alertEmail.updateMany({ where: { eventId: target.event.id }, data: { status: 'SENDING' } });
    const before = await snapshotOperacional(target);
    const admin = await sessao(Role.ADMIN, null);
    const response = await excluir(target.plant.id, admin).expect(409);
    expect(response.body).toMatchObject({
      message: expect.stringContaining('notificação em envio') as unknown,
    });
    expect(await snapshotOperacional(target)).toEqual(before);
    expect(await prisma.plantSyncExclusion.count({ where: { integrationId: integration.id } })).toBe(0);
    await prisma.alertEmail.updateMany({ where: { eventId: target.event.id }, data: { status: 'SENT' } });
    await excluir(target.plant.id, admin).expect(204);
    expect(await prisma.alertEmail.count({ where: { eventId: target.event.id } })).toBe(0);
  });

  it('mantém eventos imutáveis fora da exclusão integral auditada', async () => {
    const integration = await conta();
    const target = await operacional(integration.id);
    await expect(
      prisma.alertEvent.update({ where: { id: target.event.id }, data: { reason: 'alterar' } }),
    ).rejects.toThrow(/imutável/);
    await expect(prisma.alertEvent.deleteMany({ where: { alertId: target.alert.id } })).rejects.toThrow(
      /imutável/,
    );
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT set_config('solarsystem.deleting_plant_id', ${target.plant.id}, true)`;
        await tx.alertEvent.deleteMany({ where: { alertId: target.alert.id } });
      }),
    ).rejects.toThrow(/imutável/);
  });

  it('reverte todos os dependentes e a reserva técnica se a última remoção falhar', async () => {
    const integration = await conta();
    const target = await operacional(integration.id);
    const before = await snapshotOperacional(target);
    // Falha injetada somente neste cliente/transação do banco descartável.
    const client = prisma.$extends({
      query: {
        plant: {
          delete() {
            return Promise.reject(new Error('fixture rollback'));
          },
        },
      },
    });
    const service = new PlantsService(client as unknown as PrismaService, new PlantCatalogService());
    await expect(
      service.excluir(target.plant.id, {
        id: randomUUID(),
        nome: 'Operador',
        email: 'fixture@example.test',
        role: Role.OPERATOR,
        clientId: null,
      }),
    ).rejects.toThrow('fixture rollback');
    expect(await snapshotOperacional(target)).toEqual(before);
    expect(await prisma.integration.findUnique({ where: { id: integration.id } })).toEqual(integration);
    expect(await prisma.plantSyncExclusion.count({ where: { integrationId: integration.id } })).toBe(0);
    expect(await prisma.securityAuditEvent.count({ where: { entityId: target.plant.id } })).toBe(0);
  });

  it('invalida coleta em voo e impede recriação, descoberta e revinculação da identidade excluída', async () => {
    const integration = await conta();
    const catalog = app.get(PlantCatalogService);
    const now = new Date();
    const owner = await prisma.client.create({ data: { name: 'Dono da importada' } });
    const remote = {
      externalId: 'remota',
      name: 'Importada',
      city: null,
      state: null,
      capacityKwp: 10,
      status: 'ONLINE' as const,
      currentPowerKw: 1,
      todayEnergyKwh: 2,
      totalEnergyKwh: 3,
      lastDataAt: now.toISOString(),
    };
    await catalogTransaction(prisma as PrismaService, (tx) =>
      catalog.apply(tx, integration.id, remote, now, true, null, owner.id),
    );
    const plant = await prisma.plant.findFirstOrThrow({ where: { integrationId: integration.id } });
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const adapter = app.get(ProviderRegistry).obter('DEMO');
    const spy = jest.spyOn(adapter, 'listarUsinas').mockImplementation(async () => {
      entered();
      await gate;
      return [{ ...remote, lastDataAt: now }];
    });
    try {
      const syncing = app.get(IntegrationsService).sincronizar(integration.id);
      const outcome = syncing.then(
        () => null,
        (error: unknown) => error,
      );
      await started;
      await excluir(plant.id, await sessao(Role.OPERATOR, null)).expect(204);
      release();
      expect(await outcome).toMatchObject({ status: 409 });
      expect(await app.get(IntegrationsService).sincronizar(integration.id)).toMatchObject({
        usinasSincronizadas: 0,
        descobertasPendentes: 0,
        identidadesReservadas: 1,
      });
      await expect(
        catalogTransaction(prisma as PrismaService, (tx) =>
          catalog.apply(tx, integration.id, remote, now, true),
        ),
      ).resolves.toBe('reserved');
      const manual = await prisma.plant.create({ data: { name: 'Outra', origin: 'MANUAL' } });
      await expect(
        catalogTransaction(prisma as PrismaService, (tx) =>
          catalog.link(
            tx,
            manual.id,
            { integrationId: integration.id, externalId: remote.externalId, revision: 0 },
            randomUUID(),
          ),
        ),
      ).rejects.toMatchObject({ status: 409 });
      expect(await prisma.plant.count({ where: { integrationId: integration.id } })).toBe(0);
      expect(await prisma.plantDiscovery.count({ where: { integrationId: integration.id } })).toBe(0);
    } finally {
      release();
      spy.mockRestore();
    }
  });

  it('exclui uma única vez, preserva o cliente e a outra usina e registra o administrador', async () => {
    const cliente = await prisma.client.create({ data: { name: 'Cliente compartilhado' } });
    const criar = () =>
      prisma.plant.create({ data: { name: 'Legada', clientId: cliente.id, origin: 'MANUAL' } });
    const alvo = await criar();
    const outra = await criar();
    for (const plantId of [alvo.id, outra.id]) await prisma.alertPolicy.create({ data: { plantId } });
    const admin = await sessao(Role.ADMIN, null);
    await excluir(alvo.id).expect(401);
    await excluir(alvo.id, await sessao(Role.CLIENT, cliente.id)).expect(403);

    await excluir('invalido', admin).expect(400);
    await excluir(randomUUID(), admin).expect(404);
    const respostas = await Promise.all([excluir(alvo.id, admin), excluir(alvo.id, admin)]);
    expect(respostas.map((r) => r.status).sort()).toEqual([204, 404]);
    const sucesso = respostas.find((r) => r.status === 204)!;
    expect(sucesso.text).toBe('');
    expect(await prisma.plant.findUnique({ where: { id: alvo.id } })).toBeNull();
    expect(await prisma.alertPolicy.findUnique({ where: { plantId: alvo.id } })).toBeNull();
    expect(await prisma.client.findUnique({ where: { id: cliente.id } })).toEqual(cliente);
    expect(await prisma.plant.findUnique({ where: { id: outra.id } })).toEqual(outra);
    expect(await prisma.alertPolicy.count({ where: { plantId: outra.id } })).toBe(1);
    const eventos = await prisma.securityAuditEvent.findMany({
      where: { entityType: 'plants', entityId: alvo.id },
    });
    expect(eventos).toHaveLength(1);
    expect(eventos[0]).toMatchObject({
      action: 'PLANT_DELETED',
      actorId: jwt.verify<{ sub: string }>(admin.split('=')[1]).sub,
      requestId: sucesso.get('X-Request-Id'),
    });
  });

  it('remove eventos operacionais e mantém a auditoria independente', async () => {
    const admin = await sessao(Role.ADMIN, null);
    const responsavel = await prisma.client.create({ data: { name: 'Responsável da usina' } });
    const criada = await request(app.getHttpServer())
      .post('/api/plants')
      .set('Cookie', admin)
      .set('X-CSRF-Protection', '1')
      .send(usinaCompleta('Usina auditada', { clientId: responsavel.id }))
      .expect(201);
    const { id } = criada.body as { id: string };
    await request(app.getHttpServer())
      .patch('/api/plants/' + id)
      .set('Cookie', admin)
      .set('X-CSRF-Protection', '1')
      .send({ revision: 0, technicalNotes: 'Observação auditada' })
      .expect(200);
    expect(await prisma.plantAuditEvent.count({ where: { plantId: id } })).toBe(2);
    await excluir(id, admin).expect(204);
    expect(await prisma.plantAuditEvent.count({ where: { plantId: id } })).toBe(0);
    expect(await prisma.securityAuditEvent.findFirst({ where: { entityId: id } })).toMatchObject({
      plantName: 'Usina auditada',
      actorRole: 'ADMIN',
      action: 'PLANT_DELETED',
    });
    await excluir(id, admin).expect(404);
  });

  it('reverte a exclusão da política e da usina se a gravação final da auditoria falhar', async () => {
    const data = await prisma.plant.create({ data: { name: 'Rollback', origin: 'MANUAL' } });
    const politica = await prisma.alertPolicy.create({ data: { plantId: data.id } });
    const evento = await prisma.plantAuditEvent.create({
      data: { plantId: data.id, operation: 'CREATE', details: {} },
    });
    const alvo = new URL(database!);
    alvo.searchParams.set('options', '-c lock_timeout=500ms');
    const conexao = new PrismaService({ datasourceUrl: alvo.href });
    const service = new PlantsService(conexao, new PlantCatalogService());
    try {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`LOCK TABLE security_audit_events IN SHARE MODE`;
        await expect(
          service.excluir(data.id, {
            id: randomUUID(),
            nome: 'Admin',
            email: 'admin@example.test',
            role: Role.ADMIN,
            clientId: null,
          }),
        ).rejects.toThrow(/lock timeout|55P03/i);
      });
    } finally {
      await conexao.$disconnect();
    }
    expect(await prisma.plant.findUnique({ where: { id: data.id } })).toEqual(data);
    expect(await prisma.alertPolicy.findUnique({ where: { plantId: data.id } })).toEqual(politica);
    expect(await prisma.plantAuditEvent.findUnique({ where: { id: evento.id } })).toEqual(evento);
    expect(await prisma.securityAuditEvent.count({ where: { entityId: data.id } })).toBe(0);
  });

  it('restringe listas, contagens, detalhes, alertas, equipamentos e série temporal ao dono', async () => {
    const nome = randomUUID();
    const a = await prisma.client.create({
      data: { name: `Cliente A ${nome}`, email: 'privado@example.test', phone: '12345', document: nome },
    });
    const b = await prisma.client.create({ data: { name: `Cliente B ${nome}` } });
    const integrationId = randomUUID();
    const cipher = new CredentialEncryption(Buffer.alloc(32, 7).toString('base64'));
    const integracao = await prisma.integration.create({
      data: {
        id: integrationId,
        provider: 'DEMO',
        name: 'Conta compartilhada',
        credentials: cipher.cifrar({ segredo: 'nao-expor' }, integrationId, 'DEMO'),
      },
    });
    const criarPlanta = (clientId: string, externalId: string) =>
      prisma.$transaction(async (tx) => {
        const plant = await tx.plant.create({
          data: {
            name: nome,
            clientId,
            integrationId: integracao.id,
            externalId,
            street: 'Rua privada',
            latitude: -23,
            longitude: -46,
            technicalNotes: 'Observação privada',
          },
        });
        const link = await tx.plantExternalLink.create({
          data: {
            plantId: plant.id,
            integrationId: integracao.id,
            externalId,
            remoteMetadata: {},
            observedAt: new Date(),
          },
        });
        const inverter = await tx.inverter.create({
          data: {
            plantId: plant.id,
            manufacturer: 'Teste',
            manufacturerKey: 'TESTE',
            model: 'M',
            serialNumber: plant.id,
            serialKey: plant.id.toUpperCase(),
            origin: 'IMPORTED',
            integrationId: integracao.id,
            externalId,
          },
        });
        const alert = await tx.alert.create({
          data: {
            plantId: plant.id,
            integrationId: integracao.id,
            type: 'PLANT_FAULT',
            message: 'Falha da usina',
            severity: 'WARNING',
          },
        });
        await tx.measurement.create({
          data: {
            plantId: plant.id,
            sourceLinkId: link.id,
            sourceProvider: 'DEMO',
            isSimulated: true,
            measuredAt: new Date('2026-01-01T12:00:00Z'),
            quality: 'VALID',
            powerKw: 1,
          },
        });
        return { plant, link, inverter, alert };
      });
    const propria = await criarPlanta(a.id, 'identidade-interna-a');
    const alheia = await criarPlanta(b.id, 'identidade-interna-b');
    await prisma.plantDiscovery.create({
      data: {
        plantId: propria.plant.id,
        integrationId,
        externalId: 'identidade-interna-a',
        snapshot: {},
        observedAt: new Date(),
      },
    });
    await prisma.measurement.create({
      data: {
        plantId: propria.plant.id,
        inverterId: propria.inverter.id,
        sourceLinkId: propria.link.id,
        sourceProvider: 'DEMO',
        isSimulated: true,
        measuredAt: new Date('2026-01-01T12:00:00Z'),
        quality: 'VALID',
        powerKw: 1,
      },
    });
    await prisma.alert.create({
      data: {
        plantId: propria.plant.id,
        integrationId: integracao.id,
        type: 'SYNC_FAILED',
        message: 'Mensagem interna',
        severity: 'WARNING',
      },
    });

    const cliente = await sessao(Role.CLIENT, a.id);
    const equipeParaAlertas = await prisma.user.create({
      data: {
        name: 'Nome privado da equipe',
        email: `${randomUUID()}@example.test`,
        passwordHash: 'fixture',
      },
    });
    await prisma.alert.update({
      where: { id: propria.alert.id },
      data: { acknowledgedById: equipeParaAlertas.id, acknowledgedAt: new Date(), status: 'ACKNOWLEDGED' },
    });
    const get = (path: string, cookie = cliente) =>
      request(app.getHttpServer())
        .get('/api' + path)
        .set('Cookie', cookie);
    const listas = [
      { path: '/clients', query: { busca: nome }, id: a.id },
      { path: '/plants', query: { busca: nome }, id: propria.plant.id },
      { path: '/alerts', query: {}, id: propria.alert.id },
      { path: `/plants/${propria.plant.id}/inverters`, query: {}, id: propria.inverter.id },
    ];
    for (const lista of listas) {
      const resultado = await get(lista.path)
        .query(lista.query)
        .expect(200)
        .expect('Cache-Control', 'private, no-store');
      const payload = resultado.body as { total: number; itens: { id: string }[] };
      expect(payload.total).toBe(1);
      expect(payload.itens.map((item) => item.id)).toEqual([lista.id]);
    }
    const alertas = await get('/alerts').expect(200);
    expect(alertas.body).toMatchObject({
      itens: [{ integrationId: null, integration: null, acknowledgedById: null, acknowledgedBy: null }],
    });
    const listaClientes = await get('/clients').expect(200);
    expect(listaClientes.body).toMatchObject({ itens: [{ id: a.id, name: a.name }] });
    expect(listaClientes.text).not.toContain('privado@example.test');
    expect(listaClientes.text).not.toContain('"document"');
    expect(listaClientes.text).not.toContain('"phone"');
    const detalheCliente = await get(`/clients/${a.id}`).expect(200);
    expect(detalheCliente.body).toMatchObject({ id: a.id, email: 'privado@example.test' });
    await get(`/clients/${b.id}`).expect(404);
    const planta = await get(`/plants/${propria.plant.id}`).expect(200);
    expect(planta.body).toMatchObject({
      integration: null,
      integrationId: null,
      externalId: null,
      street: null,
      latitude: null,
      longitude: null,
      technicalNotes: null,
      activeLink: { id: propria.link.id },
    });
    const inversor = await get(`/plants/${propria.plant.id}/inverters/${propria.inverter.id}`).expect(200);
    expect(inversor.body).toMatchObject({ integrationId: null, externalId: null });
    for (const path of [
      `/plants/${alheia.plant.id}`,
      `/plants/${alheia.plant.id}/inverters`,
      `/plants/${alheia.plant.id}/inverters/${alheia.inverter.id}`,
      `/plants/${propria.plant.id}/inverters/${alheia.inverter.id}`,
    ])
      await get(path).expect(404);
    const own = `/plants/${propria.plant.id}/measurements`;
    const other = `/plants/${alheia.plant.id}/measurements`;
    const historico = await get(own).query(range).expect(200);
    expect(historico.body).toMatchObject({ total: 1, itens: [{ plantId: propria.plant.id }] });
    await get(other).query(range).expect(404);
    await get(own)
      .query({ ...range, inverterId: alheia.inverter.id })
      .expect(404);
    await get(own)
      .query({ ...range, sourceLinkId: alheia.link.id })
      .expect(404);
    const agregado = { ...range, sourceLinkId: propria.link.id, period: 'day' };
    await get(own + '/aggregations')
      .query(agregado)
      .expect(200);
    await get(other + '/aggregations')
      .query({ ...agregado, sourceLinkId: alheia.link.id })
      .expect(404);
    await get(own + '/aggregations')
      .query({ ...agregado, sourceLinkId: alheia.link.id })
      .expect(404);

    for (const role of [Role.ADMIN, Role.OPERATOR]) {
      const equipe = await sessao(role, null);
      const lista = await get('/plants', equipe).query({ busca: nome }).expect(200);
      expect((lista.body as { itens: { id: string }[] }).itens.map((p) => p.id).sort()).toEqual(
        [propria.plant.id, alheia.plant.id].sort(),
      );
      await get(other, equipe).query(range).expect(200);
      const detalheUsina = await get(`/plants/${propria.plant.id}`, equipe).expect(200);
      expect(detalheUsina.body).toMatchObject({
        street: 'Rua privada',
        technicalNotes: 'Observação privada',
      });
    }
    const operador = await sessao(Role.OPERATOR, null);
    await request(app.getHttpServer())
      .patch(`/api/plants/${propria.plant.id}/client`)
      .set('Cookie', operador)
      .set('X-CSRF-Protection', '1')
      .send({ clientId: b.id })
      .expect(200);
    await get(`/plants/${propria.plant.id}`).expect(404);
    await get(own).query(range).expect(404);
    const novoDono = await sessao(Role.CLIENT, b.id);
    await get(`/plants/${propria.plant.id}`, novoDono).expect(200);
  });

  it('audita alterações críticas com ator e correlação e reverte eventos de transações abortadas', async () => {
    const cookie = await sessao(Role.ADMIN, null);
    const ator = jwt.verify<{ sub: string }>(cookie.split('=')[1]).sub;
    const post = (path: string) =>
      request(app.getHttpServer())
        .post('/api' + path)
        .set('X-CSRF-Protection', '1')
        .set('Cookie', cookie);
    const patch = (path: string) =>
      request(app.getHttpServer())
        .patch('/api' + path)
        .set('X-CSRF-Protection', '1')
        .set('Cookie', cookie);
    const criado = await post('/clients')
      .send({ name: 'Cliente auditado', email: 'auditado@example.test' })
      .expect(201);
    const clientId = (criado.body as { id: string }).id;
    await patch(`/clients/${clientId}`).send({ phone: '12345' }).expect(200);
    const eventosCliente = await prisma.securityAuditEvent.findMany({
      where: { entityId: clientId, entityType: 'clients' },
      orderBy: { id: 'asc' },
    });
    expect(eventosCliente.map((evento) => evento.action)).toEqual(['created', 'profile_changed']);
    expect(eventosCliente[0]).toMatchObject({ actorId: ator, requestId: criado.get('X-Request-Id') });
    const revogado = await sessao(Role.OPERATOR, null);
    await request(app.getHttpServer())
      .delete(`/api/clients/${clientId}`)
      .set('X-CSRF-Protection', '1')
      .set('Cookie', revogado)
      .expect(204);
    expect(await prisma.securityAuditEvent.count({ where: { entityId: clientId } })).toBe(3);

    const criadoUsuario = await post('/users')
      .send({
        name: 'Usuário auditado',
        email: `${randomUUID()}@example.test`,
        senha: 'SenhaInicial123',
      })
      .expect(201);
    const userId = (criadoUsuario.body as { id: string }).id;
    const alteradoUsuario = await patch(`/users/${userId}`)
      .send({ active: false, senha: 'OutraSenha123' })
      .expect(200);
    const eventosUsuario = await prisma.securityAuditEvent.findMany({
      where: { entityId: userId, requestId: alteradoUsuario.get('X-Request-Id') },
      orderBy: { id: 'asc' },
    });
    expect(eventosUsuario.map((item) => item.action)).toEqual(['password_changed', 'access_changed']);
    expect(eventosUsuario.every((item) => item.actorId === ator)).toBe(true);

    const criadaIntegracao = await post('/integrations')
      .send({
        provider: 'DEMO',
        name: 'Conta auditada',
        credentials: { semente: 'nao-guardar-na-auditoria' },
      })
      .expect(201);
    const integrationId = (criadaIntegracao.body as { id: string }).id;
    await patch(`/integrations/${integrationId}`).send({ enabled: false, revision: 0 }).expect(200);
    await prisma.integration.update({ where: { id: integrationId }, data: { lastSyncAt: new Date() } });
    const eventosIntegracao = await prisma.securityAuditEvent.findMany({
      where: { entityId: integrationId, entityType: 'integrations' },
      orderBy: { id: 'asc' },
    });
    expect(eventosIntegracao.map((item) => item.action)).toEqual(['created', 'configuration_changed']);
    expect(eventosIntegracao[0]).toMatchObject({
      actorId: ator,
      requestId: criadaIntegracao.get('X-Request-Id'),
    });
    expect(Object.keys(eventosIntegracao[0]).sort()).toEqual(
      [
        'id',
        'action',
        'entityType',
        'entityId',
        'actorId',
        'actorRole',
        'plantName',
        'requestId',
        'createdAt',
      ].sort(),
    );

    const planta = await prisma.plant.create({ data: { name: 'Auditoria', origin: 'MANUAL' } });
    await patch(`/plants/${planta.id}`)
      .send({ revision: 0, technicalNotes: 'Texto privado de vistoria' })
      .expect(200);
    const eventoUsina = await prisma.plantAuditEvent.findFirstOrThrow({
      where: { plantId: planta.id, operation: 'EDIT' },
    });
    expect(eventoUsina.details).toEqual({ revision: 0, fields: ['technicalNotes'], useRemote: [] });
    const criadoInversor = await post(`/plants/${planta.id}/inverters`)
      .send({ manufacturer: 'Demonstrativo', model: 'DEMO-10K', serialNumber: randomUUID() })
      .expect(201);
    const inversor = criadoInversor.body as { id: string; serialNumber: string };
    const arquivado = await request(app.getHttpServer())
      .delete(`/api/plants/${planta.id}/inverters/${inversor.id}`)
      .set('X-CSRF-Protection', '1')
      .set('Cookie', cookie)
      .send({ revision: 0, reason: 'Texto privado', confirmSerialNumber: inversor.serialNumber })
      .expect(200);
    const alerta = await prisma.alert.create({
      data: { plantId: planta.id, message: 'Alerta de teste', severity: 'WARNING', type: 'PLANT_FAULT' },
    });
    const reconhecido = await patch(`/alerts/${alerta.id}/ack`).expect(200);
    for (const [entityId, action, requestId] of [
      [inversor.id, 'archived', arquivado.get('X-Request-Id')],
      [alerta.id, 'acknowledged', reconhecido.get('X-Request-Id')],
    ]) {
      expect(await prisma.securityAuditEvent.findFirst({ where: { entityId, action } })).toMatchObject({
        actorId: ator,
        requestId,
      });
    }

    const revertido = randomUUID();
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.client.create({ data: { id: revertido, name: 'Reverter' } });
        throw new Error('Rollback explícito');
      }),
    ).rejects.toThrow('Rollback explícito');
    expect(await prisma.securityAuditEvent.count({ where: { entityId: revertido } })).toBe(0);
  });

  it('cliente sem vínculo recebe listas vazias mesmo se o banco contém um cliente com UUID zero', async () => {
    const cliente = await prisma.client.upsert({
      where: { id: zero },
      update: {},
      create: { id: zero, name: 'Cliente UUID zero' },
    });
    const plant = await prisma.plant.create({
      data: { clientId: cliente.id, origin: 'MANUAL', name: 'Usina UUID zero' },
    });
    await prisma.alert.create({
      data: { plantId: plant.id, message: 'Não pode aparecer', severity: 'WARNING', type: 'PLANT_FAULT' },
    });
    const cookie = await sessao(Role.CLIENT, null);
    for (const path of ['/clients', '/plants', '/alerts']) {
      const resposta = await request(app.getHttpServer())
        .get('/api' + path)
        .set('Cookie', cookie)
        .expect(200);
      expect(resposta.body).toMatchObject({ itens: [], total: 0 });
    }
    for (const path of [`/plants/${plant.id}`, `/plants/${plant.id}/inverters`]) {
      await request(app.getHttpServer())
        .get('/api' + path)
        .set('Cookie', cookie)
        .expect(404);
    }
    await request(app.getHttpServer())
      .get(`/api/plants/${plant.id}/measurements`)
      .set('Cookie', cookie)
      .query(range)
      .expect(404);
  });
});

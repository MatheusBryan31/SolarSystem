import { ConfigModule } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { PrismaClient, Role } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AlertsModule } from '../src/alerts/alerts.module';
import { AuthModule } from '../src/auth/auth.module';
import { PasswordMailer } from '../src/auth/password-mailer';
import { NOME_DO_COOKIE } from '../src/auth/sessao-cookie';
import { ClientsModule } from '../src/clients/clients.module';
import { configurarHttp } from '../src/config/http';
import { NOME_INTEGRACAO_MANUAIS } from '../src/integrations/demo-plants.service';
import { IntegrationsModule } from '../src/integrations/integrations.module';
import { InvertersModule } from '../src/inverters/inverters.module';
import { MeasurementsModule } from '../src/measurements/measurements.module';
import { PlantsModule } from '../src/plants/plants.module';
import { PrismaModule } from '../src/prisma/prisma.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { leituraDemo } from '../src/providers/demo/demo-solar';
import { UsersModule } from '../src/users/users.module';

const database = process.env.SOLARSYSTEM_PERMISSIONS_TEST_DATABASE_URL;
const suite = database ? describe : describe.skip;

suite('Dados de demonstração para usinas manuais via HTTP e PostgreSQL', () => {
  let prisma: PrismaClient;
  let app: NestExpressApplication;
  let jwt: JwtService;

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
              JWT_SECRET: 'segredo-exclusivo-do-teste-de-demonstracao-manual',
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
      .useValue({ habilitado: false, enviar: jest.fn(() => Promise.resolve()) })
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

  async function sessao(role: Role) {
    const usuario = await prisma.user.create({
      data: { name: 'Conta de teste', email: `${randomUUID()}@example.test`, passwordHash: 'fixture', role },
    });
    return `${NOME_DO_COOKIE}=${jwt.sign({ sub: usuario.id, role, sv: 0 })}`;
  }
  const csrf = { 'X-CSRF-Protection': '1' };
  function ativar(id: string, revision: number, cookie?: string) {
    const req = request(app.getHttpServer()).post(`/api/plants/${id}/demo`).set(csrf).send({ revision });
    return cookie ? req.set('Cookie', cookie) : req;
  }
  function manual(capacityKwp: number | null = 20, name = 'Usina manual de teste') {
    return prisma.plant.create({ data: { name, origin: 'MANUAL', capacityKwp } });
  }
  const periodos = (sourceLinkId: string) =>
    prisma.measurement.count({ where: { sourceLinkId, periodEnergyKwh: { not: null } } });

  it('ADMIN gera 30 dias de histórico e leitura atual, e o relatório diário fecha com 48 intervalos', async () => {
    const plant = await manual();
    const admin = await sessao(Role.ADMIN);

    const resposta = await ativar(plant.id, plant.revision, admin).expect(200);
    const corpo = resposta.body as { integrationId: string; leituras: number };
    expect(corpo.leituras).toBeGreaterThan(1300);

    const integracao = await prisma.integration.findUniqueOrThrow({ where: { id: corpo.integrationId } });
    expect(integracao).toMatchObject({ provider: 'DEMO', name: NOME_INTEGRACAO_MANUAIS, enabled: true });
    const atual = await prisma.plant.findUniqueOrThrow({ where: { id: plant.id } });
    expect(atual).toMatchObject({
      integrationId: integracao.id,
      externalId: `DEMO-MANUAL-${plant.id}`,
      origin: 'MANUAL',
      name: plant.name,
      capacityKwp: 20,
      status: 'ONLINE',
    });
    expect(atual.lastDataAt).not.toBeNull();
    expect(atual.revision).toBeGreaterThan(plant.revision);

    const link = await prisma.plantExternalLink.findFirstOrThrow({ where: { plantId: plant.id } });
    expect(link.state).toBe('ACTIVE');
    const todas = await prisma.measurement.findMany({ where: { plantId: plant.id } });
    expect(todas.length).toBe(corpo.leituras);
    expect(
      todas.every(
        (m) =>
          m.isSimulated && m.sourceProvider === 'DEMO' && m.quality === 'VALID' && m.sourceLinkId === link.id,
      ),
    ).toBe(true);
    expect(await periodos(link.id)).toBe(corpo.leituras - 1);
    expect(
      await prisma.plantAuditEvent.count({ where: { plantId: plant.id, operation: 'DEMO_ENABLE' } }),
    ).toBe(1);

    // Relatório diário (America/Sao_Paulo) de um dia completo no passado.
    const dia = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(
      new Date(Date.now() - 5 * 86_400_000),
    );
    const from = new Date(`${dia}T00:00:00-03:00`);
    const to = new Date(from.getTime() + 86_400_000);
    const agregado = await request(app.getHttpServer())
      .get(`/api/plants/${plant.id}/measurements/aggregations`)
      .set('Cookie', admin)
      .query({
        from: from.toISOString(),
        to: to.toISOString(),
        period: 'day',
        timeZone: 'America/Sao_Paulo',
        sourceLinkId: link.id,
        includeSimulated: 'true',
      })
      .expect(200);
    const buckets = (
      agregado.body as {
        buckets: {
          bucket: string;
          acceptedPeriods: number;
          excludedPeriods: number;
          observedPeriodEnergyKwh: number;
          simulated: boolean;
        }[];
      }
    ).buckets;
    const bucket = buckets.find((item) => item.bucket === dia)!;
    expect(bucket).toMatchObject({ acceptedPeriods: 48, excludedPeriods: 0, simulated: true });
    const esperado = leituraDemo(`DEMO-MANUAL-${plant.id}`, 20, new Date(from.getTime() + 18 * 3_600_000));
    expect(bucket.observedPeriodEnergyKwh).toBeCloseTo(esperado.energiaHojeKwh, 1);
    expect(bucket.observedPeriodEnergyKwh).toBeGreaterThan(0);
  });

  it('sincronizar a integração completa intervalos faltantes sem criar descobertas nem duplicar', async () => {
    const plant = await manual(30, 'Usina para sincronizar');
    const admin = await sessao(Role.ADMIN);
    const { integrationId } = (await ativar(plant.id, plant.revision, admin).expect(200)).body as {
      integrationId: string;
    };
    const link = await prisma.plantExternalLink.findFirstOrThrow({ where: { plantId: plant.id } });
    const antes = await periodos(link.id);
    // Simula um período sem coleta: apaga os 3 últimos intervalos.
    const ultimos = await prisma.measurement.findMany({
      where: { sourceLinkId: link.id, periodEnergyKwh: { not: null } },
      orderBy: { measuredAt: 'desc' },
      take: 3,
    });
    await prisma.measurement.deleteMany({ where: { id: { in: ultimos.map((m) => m.id) } } });
    expect(await periodos(link.id)).toBe(antes - 3);

    const resposta = await request(app.getHttpServer())
      .post(`/api/integrations/${integrationId}/sync`)
      .set('Cookie', admin)
      .set(csrf)
      .expect(200);
    // A integração é compartilhada: todas as usinas de demonstração vinculadas são atualizadas.
    expect((resposta.body as { usinasSincronizadas: number }).usinasSincronizadas).toBeGreaterThanOrEqual(1);
    expect(resposta.body).toMatchObject({ descobertasPendentes: 0 });
    expect(await periodos(link.id)).toBeGreaterThanOrEqual(antes - 3);
    expect(await periodos(link.id)).toBeLessThanOrEqual(antes + 1);
    expect(await prisma.plantDiscovery.count({ where: { integrationId } })).toBe(0);
    // Repetir o sync não duplica nada.
    const depois = await periodos(link.id);
    await request(app.getHttpServer())
      .post(`/api/integrations/${integrationId}/sync`)
      .set('Cookie', admin)
      .set(csrf)
      .expect(200);
    expect(await periodos(link.id)).toBe(depois);
  });

  it('valida revisão, potência, fonte ativa, permissões e identificadores', async () => {
    const admin = await sessao(Role.ADMIN);
    const plant = await manual();
    await ativar(plant.id, plant.revision + 5, admin).expect(409);
    const semPotencia = await manual(null, 'Sem potência');
    const erro = await ativar(semPotencia.id, semPotencia.revision, admin).expect(400);
    expect((erro.body as { message: string }).message).toContain('potência instalada');
    expect(await prisma.measurement.count({ where: { plantId: semPotencia.id } })).toBe(0);

    await ativar(plant.id, plant.revision, admin).expect(200);
    const ativa = await prisma.plant.findUniqueOrThrow({ where: { id: plant.id } });
    await ativar(plant.id, ativa.revision, admin).expect(409); // já tem fonte ativa

    for (const role of [Role.OPERATOR, Role.CLIENT])
      await ativar(plant.id, ativa.revision, await sessao(role)).expect(403);
    await ativar(plant.id, ativa.revision).expect(401);
    await ativar('nao-e-uuid', 0, admin).expect(400);
    await ativar(randomUUID(), 0, admin).expect(404);
  });

  it('reaproveita a integração, reativa após desvincular sem duplicar e respeita a pausa', async () => {
    const admin = await sessao(Role.ADMIN);
    const a = await manual(20, 'Demo A');
    const b = await manual(25, 'Demo B');
    const ra = (await ativar(a.id, a.revision, admin).expect(200)).body as { integrationId: string };
    const rb = (await ativar(b.id, b.revision, admin).expect(200)).body as { integrationId: string };
    expect(rb.integrationId).toBe(ra.integrationId);
    expect(await prisma.integration.count({ where: { id: ra.integrationId } })).toBe(1);

    // Desvincular (já existente) interrompe; ativar de novo reativa o mesmo vínculo.
    const linkA = await prisma.plantExternalLink.findFirstOrThrow({ where: { plantId: a.id } });
    const noA = await prisma.plant.findUniqueOrThrow({ where: { id: a.id } });
    await request(app.getHttpServer())
      .post(`/api/plants/${a.id}/external-link/detach`)
      .set('Cookie', admin)
      .set(csrf)
      .send({ revision: noA.revision, reason: 'Desligar a demonstração' })
      .expect(201);
    const historico = await prisma.measurement.count({ where: { plantId: a.id } });
    const semFonte = await prisma.plant.findUniqueOrThrow({ where: { id: a.id } });
    expect(semFonte.integrationId).toBeNull();
    await ativar(a.id, semFonte.revision, admin).expect(200);
    expect(await prisma.plantExternalLink.count({ where: { plantId: a.id } })).toBe(1);
    const religado = await prisma.plantExternalLink.findUniqueOrThrow({ where: { id: linkA.id } });
    expect(religado.state).toBe('ACTIVE');
    // O histórico não é duplicado: só entram a leitura atual e, no máximo, intervalos novos.
    expect(await prisma.measurement.count({ where: { plantId: a.id } })).toBeLessThanOrEqual(historico + 3);

    // Integração pausada bloqueia novas ativações.
    await prisma.integration.update({ where: { id: ra.integrationId }, data: { enabled: false } });
    const c = await manual(20, 'Demo C');
    const pausada = await ativar(c.id, c.revision, admin).expect(409);
    expect((pausada.body as { message: string }).message).toContain('pausada');
    await prisma.integration.update({ where: { id: ra.integrationId }, data: { enabled: true } });
  });

  it('excluir a integração de demonstração exige desvincular as usinas manuais e depois mantém as usinas', async () => {
    const admin = await sessao(Role.ADMIN);
    const plant = await manual(20, 'Demo para excluir');
    const { integrationId } = (await ativar(plant.id, plant.revision, admin).expect(200)).body as {
      integrationId: string;
    };
    const bloqueio = await request(app.getHttpServer())
      .delete(`/api/integrations/${integrationId}`)
      .set('Cookie', admin)
      .set(csrf)
      .expect(409);
    expect((bloqueio.body as { message: string }).message).toContain('Desvincule');

    // Desvincula todas as usinas manuais ligadas à integração e exclui.
    const ativas = await prisma.plant.findMany({ where: { integrationId } });
    for (const item of ativas)
      await request(app.getHttpServer())
        .post(`/api/plants/${item.id}/external-link/detach`)
        .set('Cookie', admin)
        .set(csrf)
        .send({ revision: item.revision, reason: 'Preparar exclusão da integração' })
        .expect(201);
    await request(app.getHttpServer())
      .delete(`/api/integrations/${integrationId}`)
      .set('Cookie', admin)
      .set(csrf)
      .expect(204);
    expect(await prisma.integration.count({ where: { id: integrationId } })).toBe(0);
    expect(await prisma.plant.count({ where: { id: plant.id } })).toBe(1);
    expect(await prisma.measurement.count({ where: { plantId: plant.id } })).toBe(0);
  });
});

import { ConfigModule } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { PrismaClient, Role } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AlertsModule } from '../src/alerts/alerts.module';
import { AuthModule } from '../src/auth/auth.module';
import { NOME_DO_COOKIE } from '../src/auth/sessao-cookie';
import { ClientsModule } from '../src/clients/clients.module';
import { configurarHttp } from '../src/config/http';
import { CredentialEncryption } from '../src/integrations/credential-encryption';
import { IntegrationsModule } from '../src/integrations/integrations.module';
import { InvertersModule } from '../src/inverters/inverters.module';
import { MeasurementsModule } from '../src/measurements/measurements.module';
import { PlantsModule } from '../src/plants/plants.module';
import { PasswordMailer } from '../src/auth/password-mailer';
import { PrismaModule } from '../src/prisma/prisma.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { UsersModule } from '../src/users/users.module';

const database = process.env.SOLARSYSTEM_PERMISSIONS_TEST_DATABASE_URL;
const suite = database ? describe : describe.skip;

suite('Exclusão completa de integração via HTTP e PostgreSQL', () => {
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
              JWT_SECRET: 'segredo-exclusivo-do-teste-de-exclusao-de-integracao',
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
    return { id: usuario.id, cookie: `${NOME_DO_COOKIE}=${jwt.sign({ sub: usuario.id, role, sv: 0 })}` };
  }

  function excluir(id: string, cookie?: string) {
    const req = request(app.getHttpServer()).delete(`/api/integrations/${id}`).set('X-CSRF-Protection', '1');
    return cookie ? req.set('Cookie', cookie) : req;
  }

  async function conta() {
    const id = randomUUID();
    const cipher = new CredentialEncryption(Buffer.alloc(32, 7).toString('base64'));
    return prisma.integration.create({
      data: { id, name: 'Conta de teste', provider: 'DEMO', credentials: cipher.cifrar({}, id, 'DEMO') },
    });
  }

  // Usina com todo o histórico operacional. ACTIVE: vínculo ativo e projeção coerente na mesma transação.
  async function usina(
    integrationId: string,
    origin: 'MANUAL' | 'IMPORTED',
    state: 'ACTIVE' | 'DETACHED',
    nome = 'Usina de teste',
  ) {
    return prisma.$transaction(async (tx) => {
      const id = randomUUID();
      const plant = await tx.plant.create({
        data: {
          id,
          name: nome,
          origin,
          ...(state === 'ACTIVE' ? { integrationId, externalId: id } : {}),
        },
      });
      const link = await tx.plantExternalLink.create({
        data: {
          plantId: plant.id,
          integrationId,
          externalId: plant.id,
          state,
          remoteMetadata: {},
          observedAt: new Date(),
          ...(state === 'DETACHED' ? { detachedAt: new Date() } : {}),
        },
      });
      await tx.measurement.create({
        data: {
          plantId: plant.id,
          sourceLinkId: link.id,
          sourceProvider: 'DEMO',
          measuredAt: new Date(),
          quality: 'VALID',
          powerKw: 1,
          isSimulated: true,
        },
      });
      const alert = await tx.alert.create({
        data: {
          plantId: plant.id,
          integrationId,
          type: 'PLANT_FAULT',
          severity: 'WARNING',
          message: 'Teste',
        },
      });
      const event = await tx.alertEvent.findFirstOrThrow({ where: { alertId: alert.id } });
      await tx.alertEmail.create({ data: { eventId: event.id, recipient: 'fixture@example.test' } });
      await tx.alertPolicy.create({ data: { plantId: plant.id } });
      await tx.plantDiscovery.create({
        data: { integrationId, externalId: `d-${plant.id}`, snapshot: {}, observedAt: new Date() },
      });
      return { plant, link, alert, event };
    });
  }

  // Alerta próprio da integração (sem usina), como a falha de sincronização.
  async function alertaDaIntegracao(integrationId: string) {
    const alert = await prisma.alert.create({
      data: { integrationId, type: 'SYNC_FAILED', severity: 'WARNING', message: 'Falha na coleta' },
    });
    const event = await prisma.alertEvent.findFirstOrThrow({ where: { alertId: alert.id } });
    await prisma.alertEmail.create({ data: { eventId: event.id, recipient: 'fixture@example.test' } });
    return { alert, event };
  }

  async function contagens(integrationId: string) {
    return {
      integration: await prisma.integration.count({ where: { id: integrationId } }),
      links: await prisma.plantExternalLink.count({ where: { integrationId } }),
      discoveries: await prisma.plantDiscovery.count({ where: { integrationId } }),
      exclusions: await prisma.plantSyncExclusion.count({ where: { integrationId } }),
      alerts: await prisma.alert.count({ where: { integrationId } }),
      measurements: await prisma.measurement.count({ where: { sourceLink: { integrationId } } }),
    };
  }

  it('ADMIN exclui a integração e as usinas importadas, mantém usina só desvinculada e preserva outra conta', async () => {
    const alvo = await conta();
    const outra = await conta();
    const importada = await usina(alvo.id, 'IMPORTED', 'ACTIVE', 'Importada ativa');
    const desvinculada = await usina(alvo.id, 'MANUAL', 'DETACHED', 'Manual desvinculada');
    const propria = await alertaDaIntegracao(alvo.id);
    await prisma.plantSyncExclusion.create({ data: { integrationId: alvo.id, externalId: 'reservada' } });
    const preservada = await usina(outra.id, 'IMPORTED', 'ACTIVE', 'Outra conta');
    const antes = await contagens(outra.id);
    const admin = await sessao(Role.ADMIN);

    await excluir(alvo.id, admin.cookie).expect(204);

    expect(await contagens(alvo.id)).toEqual({
      integration: 0,
      links: 0,
      discoveries: 0,
      exclusions: 0,
      alerts: 0,
      measurements: 0,
    });
    // Usina importada ativa: removida por inteiro.
    expect(await prisma.plant.count({ where: { id: importada.plant.id } })).toBe(0);
    expect(await prisma.alertPolicy.count({ where: { plantId: importada.plant.id } })).toBe(0);
    expect(await prisma.alertEvent.count({ where: { id: importada.event.id } })).toBe(0);
    // Alerta próprio da integração: histórico removido pela exceção auditada do trigger.
    expect(await prisma.alertEvent.count({ where: { id: propria.event.id } })).toBe(0);
    expect(await prisma.alertEmail.count({ where: { eventId: propria.event.id } })).toBe(0);
    // Usina manual só com vínculo desvinculado: mantida, sem vínculo nem leituras da integração.
    expect(await prisma.plant.count({ where: { id: desvinculada.plant.id } })).toBe(1);
    expect(
      await prisma.plantAuditEvent.count({
        where: { plantId: desvinculada.plant.id, operation: 'INTEGRATION_DELETED' },
      }),
    ).toBe(1);
    // Outra conta intacta.
    expect(await contagens(outra.id)).toEqual(antes);
    expect(await prisma.plant.count({ where: { id: preservada.plant.id } })).toBe(1);
    expect(await prisma.alertEvent.count({ where: { id: preservada.event.id } })).toBe(1);
    // Auditoria independente.
    expect(
      await prisma.securityAuditEvent.findFirst({
        where: { entityId: alvo.id, action: 'INTEGRATION_DELETED' },
      }),
    ).toMatchObject({ entityType: 'integrations', actorId: admin.id, actorRole: 'ADMIN' });
  });

  it('bloqueia quando há usina manual ainda vinculada e não altera nada', async () => {
    const alvo = await conta();
    const manual = await usina(alvo.id, 'MANUAL', 'ACTIVE', 'Manual vinculada');
    const importada = await usina(alvo.id, 'IMPORTED', 'ACTIVE', 'Importada');
    const antes = await contagens(alvo.id);
    const admin = await sessao(Role.ADMIN);

    const resposta = await excluir(alvo.id, admin.cookie).expect(409);

    expect((resposta.body as { message: string }).message).toContain('Manual vinculada');
    expect(await contagens(alvo.id)).toEqual(antes);
    expect(await prisma.plant.count({ where: { id: { in: [manual.plant.id, importada.plant.id] } } })).toBe(
      2,
    );
    expect(await prisma.securityAuditEvent.count({ where: { entityId: alvo.id } })).toBe(
      await prisma.securityAuditEvent.count({
        where: { entityId: alvo.id, action: { not: 'INTEGRATION_DELETED' } },
      }),
    );
  });

  it('notificação em envio cancela tudo e permite nova tentativa depois', async () => {
    const alvo = await conta();
    const importada = await usina(alvo.id, 'IMPORTED', 'ACTIVE');
    const propria = await alertaDaIntegracao(alvo.id);
    await prisma.alertEmail.updateMany({ where: { eventId: propria.event.id }, data: { status: 'SENDING' } });
    const antes = await contagens(alvo.id);
    const admin = await sessao(Role.ADMIN);

    await excluir(alvo.id, admin.cookie).expect(409);
    expect(await contagens(alvo.id)).toEqual(antes);
    expect(await prisma.plant.count({ where: { id: importada.plant.id } })).toBe(1);

    await prisma.alertEmail.updateMany({ where: { eventId: propria.event.id }, data: { status: 'SENT' } });
    await excluir(alvo.id, admin.cookie).expect(204);
    expect((await contagens(alvo.id)).integration).toBe(0);
  });

  it('só ADMIN exclui; valida autenticação, UUID e existência', async () => {
    const alvo = await conta();
    const antes = await contagens(alvo.id);
    await excluir(alvo.id).expect(401);
    for (const role of [Role.OPERATOR, Role.CLIENT])
      await excluir(alvo.id, (await sessao(role)).cookie).expect(403);
    const admin = await sessao(Role.ADMIN);
    await excluir('nao-e-uuid', admin.cookie).expect(400);
    await excluir(randomUUID(), admin.cookie).expect(404);
    expect(await contagens(alvo.id)).toEqual(antes);
  });

  it('mantém o histórico de alertas imutável fora da exclusão auditada', async () => {
    const alvo = await conta();
    const propria = await alertaDaIntegracao(alvo.id);
    await expect(prisma.alertEvent.deleteMany({ where: { id: propria.event.id } })).rejects.toThrow();
    expect(await prisma.alertEvent.count({ where: { id: propria.event.id } })).toBe(1);
  });
});

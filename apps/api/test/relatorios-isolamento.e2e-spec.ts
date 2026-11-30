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
import { IntegrationsModule } from '../src/integrations/integrations.module';
import { InvertersModule } from '../src/inverters/inverters.module';
import { MeasurementsModule } from '../src/measurements/measurements.module';
import { PlantsModule } from '../src/plants/plants.module';
import { PrismaModule } from '../src/prisma/prisma.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { ReportsModule } from '../src/reports/reports.module';
import { UsersModule } from '../src/users/users.module';

const database = process.env.SOLARSYSTEM_PERMISSIONS_TEST_DATABASE_URL;
const suite = database ? describe : describe.skip;
const csrf = { 'X-CSRF-Protection': '1' };

// ISOLAMENTO de medições, relatórios e EXPORTAÇÕES (CSV e PDF): o dono acessa; outro cliente recebe 404 em
// todas as rotas, mesmo conhecendo o id da usina e o id da fonte de medição.
suite('isolamento entre clientes em medições, relatórios e exportações (PostgreSQL real)', () => {
  let prisma: PrismaClient;
  let app: NestExpressApplication;
  let jwt: JwtService;

  const cookie = (id: string, role: Role) => `${NOME_DO_COOKIE}=${jwt.sign({ sub: id, role, sv: 0 })}`;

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
              JWT_SECRET: 'segredo-exclusivo-do-teste-de-isolamento-de-relatorios',
              JWT_EXPIRES_IN: 120,
              SYNC_INTERVAL_MIN: 0,
              ALERT_EVALUATION_INTERVAL_SECONDS: 0,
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
        ReportsModule,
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

  it('o dono lê medições e baixa CSV/PDF; outro cliente recebe 404 em todas as rotas', async () => {
    const sufixo = randomUUID().slice(0, 8);
    const clienteA = await prisma.client.create({ data: { name: `Iso A ${sufixo}` } });
    const clienteB = await prisma.client.create({ data: { name: `Iso B ${sufixo}` } });
    const novoUsuario = (role: Role, clientId: string | null) =>
      prisma.user.create({
        data: {
          name: `Iso ${role}`,
          email: `${randomUUID()}@example.test`,
          passwordHash: 'fixture',
          role,
          clientId,
        },
      });
    const [admin, donoA, donoB] = await Promise.all([
      novoUsuario(Role.ADMIN, null),
      novoUsuario(Role.CLIENT, clienteA.id),
      novoUsuario(Role.CLIENT, clienteB.id),
    ]);
    const usina = await prisma.plant.create({
      data: {
        name: `Iso usina ${sufixo}`,
        origin: 'MANUAL',
        clientId: clienteA.id,
        capacityKwp: 30,
        installationType: 'GROUND',
        postalCode: '39900000',
        street: 'Rua Isolada',
        city: 'Almenara',
        state: 'MG',
        latitude: -16.18,
        longitude: -40.69,
      },
    });
    // O ADMIN liga o DEMO: cria a fonte de medições e grava o histórico simulado.
    await request(app.getHttpServer())
      .post(`/api/plants/${usina.id}/demo`)
      .set('Cookie', cookie(admin.id, Role.ADMIN))
      .set(csrf)
      .send({ revision: usina.revision })
      .expect(200);

    const fontes = await request(app.getHttpServer())
      .get(`/api/plants/${usina.id}/measurements/sources`)
      .set('Cookie', cookie(donoA.id, Role.CLIENT))
      .expect(200);
    const corpoFontes = fontes.body as { id: string }[] | { itens: { id: string }[] };
    const sourceLinkId = (Array.isArray(corpoFontes) ? corpoFontes : corpoFontes.itens)[0].id;

    const agora = Date.now();
    const intervalo = {
      from: new Date(agora - 3 * 86_400_000).toISOString(),
      to: new Date(agora).toISOString(),
      sourceLinkId,
      includeSimulated: 'true',
    };
    // O histórico aceita só estes filtros; agregações e relatórios também exigem o período (consultas estritas).
    const historico = new URLSearchParams(intervalo).toString();
    const periodo = new URLSearchParams({ ...intervalo, period: 'day' }).toString();
    const base = `/api/plants/${usina.id}`;
    const rotas = [
      `${base}/measurements/sources`,
      `${base}/measurements?${historico}`,
      `${base}/measurements/aggregations?${periodo}`,
      `${base}/reports?${periodo}`,
      `${base}/reports/csv?${periodo}`,
      `${base}/reports/pdf?${periodo}`,
    ];

    // O dono (CLIENT do cliente A) acessa tudo, inclusive as exportações.
    for (const rota of rotas) {
      const r = await request(app.getHttpServer()).get(rota).set('Cookie', cookie(donoA.id, Role.CLIENT));
      expect({ rota: rota.split('?')[0], status: r.status }).toEqual({
        rota: rota.split('?')[0],
        status: 200,
      });
    }
    const csv = await request(app.getHttpServer())
      .get(`${base}/reports/csv?${periodo}`)
      .set('Cookie', cookie(donoA.id, Role.CLIENT))
      .expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    const pdf = await request(app.getHttpServer())
      .get(`${base}/reports/pdf?${periodo}`)
      .set('Cookie', cookie(donoA.id, Role.CLIENT))
      .buffer(true)
      .parse((res, fim) => {
        const partes: Buffer[] = [];
        res.on('data', (parte: Buffer) => partes.push(parte));
        res.on('end', () => fim(null, Buffer.concat(partes)));
      })
      .expect(200);
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');

    // Outro cliente, com o id da usina e da fonte em mãos: 404 em tudo (não revela que existe).
    for (const rota of rotas) {
      await request(app.getHttpServer()).get(rota).set('Cookie', cookie(donoB.id, Role.CLIENT)).expect(404);
    }
    // Sem sessão: 401.
    for (const rota of rotas) await request(app.getHttpServer()).get(rota).expect(401);
  });
});

import { ConfigModule } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { AlertsModule } from '../src/alerts/alerts.module';
import { AlertsService } from '../src/alerts/alerts.service';
import { AuthModule } from '../src/auth/auth.module';
import { PasswordMailer } from '../src/auth/password-mailer';
import { ClientsModule } from '../src/clients/clients.module';
import { configurarHttp } from '../src/config/http';
import { IntegrationsModule } from '../src/integrations/integrations.module';
import { InvertersModule } from '../src/inverters/inverters.module';
import { MeasurementsModule } from '../src/measurements/measurements.module';
import { PlantsModule } from '../src/plants/plants.module';
import { PrismaModule } from '../src/prisma/prisma.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { UsersModule } from '../src/users/users.module';
import { semearDemonstracao } from '../prisma/seed-demo';
import { ativarDemonstracaoPelaApi, provocarPerdaDeComunicacao } from '../prisma/seed-demo-dados';

const database = process.env.SOLARSYSTEM_PERMISSIONS_TEST_DATABASE_URL;
const suite = database ? describe : describe.skip;

// Segunda etapa do ambiente demonstrativo: a API real liga o provedor DEMO, grava medições simuladas e
// as regras reais de alarme reagem à perda de comunicação provocada.
suite('seed demonstrativo, etapa de dados (API + PostgreSQL real)', () => {
  let prisma: PrismaClient;
  let app: NestExpressApplication;
  let baseUrl: string;
  const senha = 'SenhaDemoDadosTeste1';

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
              JWT_SECRET: 'segredo-exclusivo-do-teste-do-seed-de-dados',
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
    await app.listen(0, '127.0.0.1');
    baseUrl = (await app.getUrl()).replace('[::1]', 'localhost');
  });
  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  it('liga o DEMO pela API, grava medições simuladas, é repetível e a regra real abre o alarme', async () => {
    await semearDemonstracao(prisma, senha);

    const primeira = await ativarDemonstracaoPelaApi(baseUrl, senha);
    expect(primeira.usinasAtivadas).toBeGreaterThanOrEqual(2);
    const segunda = await ativarDemonstracaoPelaApi(baseUrl, senha);
    expect(segunda.usinasAtivadas).toBe(0); // repetir não duplica

    const usinas = await prisma.plant.findMany({ where: { name: { startsWith: 'Demo Usina' } } });
    expect(usinas.every((u) => u.integrationId !== null)).toBe(true);
    // Medições gravadas no banco, todas marcadas como simuladas (a CHECK do banco garante a coerência).
    const medicoes = await prisma.measurement.findMany({
      where: { plantId: { in: usinas.map((u) => u.id) } },
      take: 50,
    });
    expect(medicoes.length).toBeGreaterThan(0);
    expect(medicoes.every((m) => m.isSimulated)).toBe(true);

    // Alarme: perda de comunicação simulada + avaliação pelas regras REAIS.
    expect(await provocarPerdaDeComunicacao(prisma)).toBe(true);
    const alvo = usinas.find((u) => u.name === 'Demo Usina Jequitinhonha')!;
    await app.get(AlertsService).avaliarUsinas(alvo.integrationId!, new Date());
    const alertas = await prisma.alert.findMany({ where: { plantId: alvo.id } });
    expect(alertas.some((a) => a.type === 'PLANT_OFFLINE' && a.severity === 'CRITICAL')).toBe(true);
  });

  it('recusa senha incorreta sem alterar nada', async () => {
    await expect(ativarDemonstracaoPelaApi(baseUrl, 'SenhaErradaDemo123')).rejects.toThrow('Login recusado');
  });
});

import { ConfigModule } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { PrismaClient, Role } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthModule } from '../src/auth/auth.module';
import { PasswordMailer } from '../src/auth/password-mailer';
import { NOME_DO_COOKIE } from '../src/auth/sessao-cookie';
import { configurarHttp } from '../src/config/http';
import { PlantsModule } from '../src/plants/plants.module';
import { PrismaModule } from '../src/prisma/prisma.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { ClientsModule } from '../src/clients/clients.module';

const database = process.env.SOLARSYSTEM_PERMISSIONS_TEST_DATABASE_URL;
const suite = database ? describe : describe.skip;

// MEDIÇÃO de desempenho (não é teste de carga): o que a Visão Geral faz com `listarTudo()` — percorrer
// TODAS as páginas de /plants (100 por requisição) — com 500 usinas, e o endpoint do mapa. Imprime os
// tempos reais e só falha se algo estiver absurdamente lento (limite folgado, para não ser frágil).
suite('desempenho da listagem de usinas (PostgreSQL real, 500 usinas)', () => {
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
              JWT_SECRET: 'segredo-exclusivo-da-medicao-de-desempenho',
              JWT_EXPIRES_IN: 120,
              SYNC_INTERVAL_MIN: 0,
              WEB_ORIGIN: 'http://localhost:5173',
            }),
          ],
        }),
        PrismaModule,
        AuthModule,
        ClientsModule,
        PlantsModule,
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

  it('percorrer todas as páginas e carregar o mapa continua rápido com 500 usinas', async () => {
    const prefixo = `Perf ${randomUUID().slice(0, 6)}`;
    const cliente = await prisma.client.create({ data: { name: `${prefixo} cliente` } });
    const admin = await prisma.user.create({
      data: {
        name: 'Perf admin',
        email: `${randomUUID()}@example.test`,
        passwordHash: 'fixture',
        role: Role.ADMIN,
      },
    });
    await prisma.plant.createMany({
      data: Array.from({ length: 500 }, (_, i) => ({
        name: `${prefixo} ${String(i).padStart(3, '0')}`,
        origin: 'MANUAL' as const,
        clientId: cliente.id,
        capacityKwp: 10 + (i % 50),
        installationType: 'GROUND' as const,
        postalCode: '39900000',
        street: 'Rua Carga',
        city: 'Almenara',
        state: 'MG',
        latitude: -16.18 - (i % 10) / 100,
        longitude: -40.69 - (i % 10) / 100,
      })),
    });
    const cookie = `${NOME_DO_COOKIE}=${jwt.sign({ sub: admin.id, role: Role.ADMIN, sv: 0 })}`;
    const busca = encodeURIComponent(prefixo);

    const tempos: number[] = [];
    let total = 0;
    const inicioListar = performance.now();
    for (let pagina = 1; ; pagina++) {
      const t0 = performance.now();
      const r = await request(app.getHttpServer())
        .get(`/api/plants?pagina=${pagina}&porPagina=100&busca=${busca}`)
        .set('Cookie', cookie)
        .expect(200);
      tempos.push(performance.now() - t0);
      const corpo = r.body as { itens: unknown[]; total: number };
      total += corpo.itens.length;
      if (total >= corpo.total || corpo.itens.length === 0) break;
    }
    const listarTudoMs = performance.now() - inicioListar;

    const t1 = performance.now();
    await request(app.getHttpServer()).get('/api/plants/map').set('Cookie', cookie).expect(200);
    const mapaMs = performance.now() - t1;

    process.stderr.write(
      `[desempenho] ${total} usinas em ${tempos.length} páginas: listarTudo ${listarTudoMs.toFixed(0)} ms ` +
        `(páginas: ${tempos.map((t) => t.toFixed(0)).join(', ')} ms); /plants/map ${mapaMs.toFixed(0)} ms
`,
    );
    expect(total).toBe(500);
    expect(listarTudoMs).toBeLessThan(15_000);
    expect(mapaMs).toBeLessThan(10_000);
  });
});

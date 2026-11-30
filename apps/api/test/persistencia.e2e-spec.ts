import { ConfigModule } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { PrismaClient, Role } from '@prisma/client';
import { hash } from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthModule } from '../src/auth/auth.module';
import { PasswordMailer } from '../src/auth/password-mailer';
import { CepService } from '../src/cep/cep.service';
import { ClientsModule } from '../src/clients/clients.module';
import { configurarHttp } from '../src/config/http';
import { PlantsModule } from '../src/plants/plants.module';
import { PrismaModule } from '../src/prisma/prisma.module';
import { PrismaService } from '../src/prisma/prisma.service';

const database = process.env.SOLARSYSTEM_PERMISSIONS_TEST_DATABASE_URL;
const suite = database ? describe : describe.skip;
const csrf = { 'X-CSRF-Protection': '1' };

// PERSISTÊNCIA: cadastro → API → banco → "reinício" da aplicação → nova autenticação → nova consulta.
// O "reinício" é real para o servidor: a aplicação Nest é encerrada e outra, nova, é criada sobre o
// mesmo PostgreSQL; nada fica em memória entre as duas.
suite('Persistência com PostgreSQL real e reinício da aplicação', () => {
  let prisma: PrismaClient;
  const senha = 'SenhaPersistenciaTeste1';
  const email = `${randomUUID()}@example.test`;

  async function subirAplicacao(): Promise<NestExpressApplication> {
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          skipProcessEnv: true,
          load: [
            () => ({
              NODE_ENV: 'test',
              JWT_SECRET: 'segredo-exclusivo-do-teste-de-persistencia',
              JWT_EXPIRES_IN: 300,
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
      ],
    })
      .overrideProvider(PasswordMailer)
      .useValue({ habilitado: false, enviar: jest.fn(() => Promise.resolve()) })
      .overrideProvider(CepService)
      .useValue({
        consultar: () =>
          Promise.resolve({
            cep: '39900000',
            logradouro: null,
            bairro: null,
            cidade: 'Almenara',
            uf: 'MG',
          }),
      })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .compile();
    const app = module.createNestApplication<NestExpressApplication>();
    configurarHttp(app, { NODE_ENV: 'test', WEB_ORIGIN: 'http://localhost:5173', TRUSTED_PROXY_IPS: [] });
    await app.init();
    return app;
  }

  beforeAll(async () => {
    const alvo = new URL(database!);
    expect(alvo.hostname).toBe('127.0.0.1');
    expect(alvo.pathname).toBe('/solarsystem_permissions_validation');
    prisma = new PrismaClient({ datasourceUrl: alvo.href });
    await prisma.user.create({
      data: { name: 'Admin persistência', email, passwordHash: await hash(senha, 4), role: Role.ADMIN },
    });
  });
  afterAll(() => prisma?.$disconnect());

  it('o registro sobrevive ao reinício e à nova autenticação, e é o mesmo no banco', async () => {
    // 1) Aplicação A: login, cliente e usina pela API.
    const a = await subirAplicacao();
    const login = await request(a.getHttpServer())
      .post('/api/auth/login')
      .set(csrf)
      .send({ email, senha })
      .expect(200);
    const cookieA = (login.get('Set-Cookie') ?? [])[0].split(';')[0];
    const nome = `Persistência ${randomUUID().slice(0, 8)}`;
    const cliente = await request(a.getHttpServer())
      .post('/api/clients')
      .set('Cookie', cookieA)
      .set(csrf)
      .send({ name: `${nome} Cliente`, email: `${randomUUID()}@example.test` })
      .expect(201);
    const criada = await request(a.getHttpServer())
      .post('/api/plants')
      .set('Cookie', cookieA)
      .set(csrf)
      .send({
        name: nome,
        capacityKwp: 25,
        installationType: 'GROUND',
        postalCode: '39900-000',
        street: 'Rua Persistente',
        city: 'Almenara',
        state: 'MG',
        latitude: -16.18,
        longitude: -40.69,
        clientId: (cliente.body as { id: string }).id,
      })
      .expect(201);
    const id = (criada.body as { id: string }).id;

    // 2) Consulta pela API e 3) consulta direta no banco.
    const pelaApi = await request(a.getHttpServer())
      .get(`/api/plants/${id}`)
      .set('Cookie', cookieA)
      .expect(200);
    const noBanco = await prisma.plant.findUniqueOrThrow({ where: { id } });
    expect(noBanco).toMatchObject({
      name: nome,
      capacityKwp: 25,
      installationType: 'GROUND',
      postalCode: '39900000',
    });
    expect((pelaApi.body as { name: string }).name).toBe(nome);

    // 4) Reinício: a aplicação A é encerrada por completo e uma B nova sobe sobre o mesmo banco.
    await a.close();
    const b = await subirAplicacao();
    try {
      // O mesmo cookie (a sessão) continua valendo: a verdade está no banco, não na memória.
      const depoisDoReinicio = await request(b.getHttpServer())
        .get(`/api/plants/${id}`)
        .set('Cookie', cookieA)
        .expect(200);
      expect(depoisDoReinicio.body).toEqual(pelaApi.body);

      // 5) Nova autenticação e nova consulta do registro.
      const novoLogin = await request(b.getHttpServer())
        .post('/api/auth/login')
        .set(csrf)
        .send({ email, senha })
        .expect(200);
      const cookieB = (novoLogin.get('Set-Cookie') ?? [])[0].split(';')[0];
      const lista = await request(b.getHttpServer())
        .get(`/api/plants?busca=${encodeURIComponent(nome)}`)
        .set('Cookie', cookieB)
        .expect(200);
      expect((lista.body as { itens: { id: string }[] }).itens.map((i) => i.id)).toEqual([id]);
    } finally {
      await b.close();
    }
  });
});

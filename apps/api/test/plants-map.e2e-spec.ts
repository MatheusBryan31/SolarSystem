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
import { UsersModule } from '../src/users/users.module';

const database = process.env.SOLARSYSTEM_PERMISSIONS_TEST_DATABASE_URL;
const suite = database ? describe : describe.skip;

interface Mapa {
  itens: {
    id: string;
    name: string;
    latitude: number;
    longitude: number;
    city: string | null;
    state: string | null;
    capacityKwp: number | null;
    status: string;
    monitoring: string;
    client: { id: string; name: string } | null;
  }[];
  total: number;
  truncado: boolean;
  semLocalizacao: { total: number; itens: { id: string; name: string }[] };
}

suite('Mapa de usinas da Visão Geral via HTTP e PostgreSQL', () => {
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
              JWT_SECRET: 'segredo-exclusivo-do-teste-do-mapa-de-usinas',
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

  async function sessao(role: Role, clientId: string | null = null) {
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
  const mapa = (cookie?: string) => {
    const req = request(app.getHttpServer()).get('/api/plants/map');
    return cookie ? req.set('Cookie', cookie) : req;
  };

  // Todas as usinas do teste têm este prefixo, para isolar do restante do banco compartilhado.
  const prefixo = `Mapa ${randomUUID().slice(0, 8)}`;
  let clienteA: { id: string; name: string };
  let clienteB: { id: string; name: string };
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    clienteA = await prisma.client.create({ data: { name: `${prefixo} Cliente A` } });
    clienteB = await prisma.client.create({ data: { name: `${prefixo} Cliente B` } });
    const criar = async (chave: string, dados: Record<string, unknown>) => {
      const usina = await prisma.plant.create({
        data: { name: `${prefixo} ${chave}`, origin: 'MANUAL', ...dados },
      });
      ids[chave] = usina.id;
    };
    await criar('A1', {
      clientId: clienteA.id,
      latitude: -16.18,
      longitude: -40.69,
      city: 'Almenara',
      state: 'MG',
      capacityKwp: 25,
      status: 'ONLINE', // sem integração: o status gravado não vale como leitura atual
    });
    await criar('A2', { clientId: clienteA.id, latitude: -16.18, longitude: -40.69, capacityKwp: 10 }); // mesma posição
    await criar('A3 sem coordenadas', { clientId: clienteA.id, capacityKwp: 5 });
    await criar('B1', {
      clientId: clienteB.id,
      latitude: -23.55,
      longitude: -46.63,
      city: 'São Paulo',
      state: 'SP',
    });
    await criar('B2 sem coordenadas', { clientId: clienteB.id });
  });

  const meus = (corpo: Mapa) => corpo.itens.filter((item) => item.name.startsWith(prefixo));
  const nomes = (lista: { name: string }[]) => lista.map((item) => item.name.replace(`${prefixo} `, ''));

  it.each([Role.ADMIN, Role.OPERATOR])(
    '%s vê todas as usinas com coordenadas, o nome do cliente e as sem localização separadas',
    async (role) => {
      const resposta = await mapa(await sessao(role)).expect(200);
      const corpo = resposta.body as Mapa;
      expect(nomes(meus(corpo))).toEqual(['A1', 'A2', 'B1']); // ordenadas por nome
      const a1 = meus(corpo).find((item) => item.name.endsWith(' A1'))!;
      expect(a1).toMatchObject({
        id: ids.A1,
        latitude: -16.18,
        longitude: -40.69,
        city: 'Almenara',
        state: 'MG',
        capacityKwp: 25,
        client: { id: clienteA.id, name: clienteA.name },
        monitoring: 'UNLINKED',
        status: 'UNKNOWN', // sem fonte ativa, o status gravado ONLINE não é exibido
      });
      // As usinas sem coordenadas (A3, B2) nunca viram marcador, mas são contadas como "sem localização".
      // O banco é compartilhado entre as suítes: só confiro o mínimo.
      expect(corpo.semLocalizacao.total).toBeGreaterThanOrEqual(2);
      expect(corpo.semLocalizacao.itens.length).toBeLessThanOrEqual(20);
      expect(corpo.truncado).toBe(false);
    },
  );

  it('CLIENT recebe só as próprias usinas, sem o nome do cliente e sem as de outro cliente', async () => {
    const resposta = await mapa(await sessao(Role.CLIENT, clienteA.id)).expect(200);
    const corpo = resposta.body as Mapa;
    expect(nomes(corpo.itens)).toEqual(['A1', 'A2']);
    expect(corpo.itens.every((item) => item.client === null)).toBe(true);
    expect(corpo.total).toBe(2);
    // As pendentes de localização também são só as dele.
    expect(nomes(corpo.semLocalizacao.itens).sort()).toEqual(['A3 sem coordenadas']);
    expect(corpo.semLocalizacao.total).toBe(1);
    // Nada do outro cliente vaza, nem nome, nem posição.
    const texto = JSON.stringify(corpo);
    expect(texto).not.toContain('B1');
    expect(texto).not.toContain('B2');
    expect(texto).not.toContain('-23.55');
    expect(texto).not.toContain(clienteB.id);
    // Resposta enxuta: nada de telemetria, endereço ou vínculos.
    expect(Object.keys(corpo.itens[0]).sort()).toEqual(
      [
        'capacityKwp',
        'city',
        'client',
        'id',
        'latitude',
        'longitude',
        'monitoring',
        'name',
        'state',
        'status',
      ].sort(),
    );
  });

  it('CLIENT sem cadastro vinculado e outro CLIENT recebem respostas vazias', async () => {
    const semCliente = (await mapa(await sessao(Role.CLIENT, null)).expect(200)).body as Mapa;
    expect(semCliente).toMatchObject({ itens: [], total: 0, semLocalizacao: { total: 0, itens: [] } });
    const outro = await prisma.client.create({ data: { name: `${prefixo} Cliente vazio` } });
    const vazio = (await mapa(await sessao(Role.CLIENT, outro.id)).expect(200)).body as Mapa;
    expect(vazio.itens).toEqual([]);
    expect(vazio.semLocalizacao.total).toBe(0);
  });

  it('exige autenticação e a rota "map" não é confundida com um identificador', async () => {
    await mapa().expect(401);
    // A rota comum por id continua exigindo UUID.
    await request(app.getHttpServer())
      .get('/api/plants/nao-e-uuid')
      .set('Cookie', await sessao(Role.ADMIN))
      .expect(400);
  });
});

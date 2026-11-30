import { ConfigModule } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { PrismaClient, Role } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { preencherCoordenadasDemo } from '../prisma/backfill-demo-coordinates';
import { AlertsModule } from '../src/alerts/alerts.module';
import { AuthModule } from '../src/auth/auth.module';
import { PasswordMailer } from '../src/auth/password-mailer';
import { NOME_DO_COOKIE } from '../src/auth/sessao-cookie';
import { ClientsModule } from '../src/clients/clients.module';
import { configurarHttp } from '../src/config/http';
import { CredentialEncryption } from '../src/integrations/credential-encryption';
import { IntegrationsModule } from '../src/integrations/integrations.module';
import { InvertersModule } from '../src/inverters/inverters.module';
import { MeasurementsModule } from '../src/measurements/measurements.module';
import { PlantsModule } from '../src/plants/plants.module';
import { PrismaModule } from '../src/prisma/prisma.module';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  distanciaAoLimiteKm,
  municipioDaCoordenada,
  municipioDoValeDemo,
} from '../src/providers/demo/demo-geo';
import { UsersModule } from '../src/users/users.module';

const database = process.env.SOLARSYSTEM_PERMISSIONS_TEST_DATABASE_URL;
const suite = database ? describe : describe.skip;

interface Mapa {
  itens: { id: string; name: string; latitude: number; longitude: number; city: string | null }[];
}

suite('Coordenadas simuladas das usinas DEMO via HTTP e PostgreSQL', () => {
  let prisma: PrismaClient;
  let app: NestExpressApplication;
  let jwt: JwtService;
  const cifra = new CredentialEncryption(Buffer.alloc(32, 7).toString('base64'));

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
              JWT_SECRET: 'segredo-exclusivo-do-teste-de-coordenadas-demo',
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
  const csrf = { 'X-CSRF-Protection': '1' };
  const post = (caminho: string, cookie: string, corpo: object = {}) =>
    request(app.getHttpServer())
      .post('/api' + caminho)
      .set('Cookie', cookie)
      .set(csrf)
      .send(corpo);
  const mapa = async (cookie: string) =>
    (
      (await request(app.getHttpServer()).get('/api/plants/map').set('Cookie', cookie).expect(200))
        .body as Mapa
    ).itens;

  async function integracaoDemo(nome = 'Conta DEMO coordenadas') {
    const id = randomUUID();
    return prisma.integration.create({
      data: { id, name: nome, provider: 'DEMO', credentials: cifra.cifrar({ quantidade: '1' }, id, 'DEMO') },
    });
  }
  // Usina criada por importação (origin IMPORTED), com vínculo ativo DEMO2-NNN.
  async function importada(
    integrationId: string,
    externalId: string,
    dados: { city?: string | null; state?: string | null; latitude?: number; longitude?: number } = {},
  ) {
    return prisma.$transaction(async (tx) => {
      const id = randomUUID();
      const usina = await tx.plant.create({
        data: {
          id,
          name: `Importada ${externalId}`,
          origin: 'IMPORTED',
          integrationId,
          externalId,
          ...dados,
        },
      });
      await tx.plantExternalLink.create({
        data: { plantId: id, integrationId, externalId, remoteMetadata: {}, observedAt: new Date() },
      });
      return usina;
    });
  }

  describe('importação de descobertas pela API', () => {
    it('grava coordenadas simuladas dentro do município, distintas entre si, e o mapa as mostra', async () => {
      const admin = await sessao(Role.ADMIN);
      const cliente = await prisma.client.create({
        data: { name: `Cliente DEMO ${randomUUID().slice(0, 6)}` },
      });
      const outro = await prisma.client.create({ data: { name: `Outro ${randomUUID().slice(0, 6)}` } });
      const criada = await post('/integrations', admin, {
        provider: 'DEMO',
        name: 'Conta DEMO importação',
        credentials: { quantidade: '12', semente: `coord-${randomUUID().slice(0, 6)}` },
      }).expect(201);
      const integrationId = (criada.body as { id: string }).id;
      await post(`/integrations/${integrationId}/sync`, admin).expect(200);
      const descobertas = await prisma.plantDiscovery.findMany({ where: { integrationId } });
      expect(descobertas).toHaveLength(12);
      // A localização da fonte viaja no snapshot da descoberta.
      for (const d of descobertas)
        expect(d.snapshot).toMatchObject({
          latitude: expect.any(Number) as number,
          longitude: expect.any(Number) as number,
        });

      for (const d of descobertas)
        await post(`/integrations/${integrationId}/discoveries/${d.id}/import`, admin, {
          revision: d.revision,
          clientId: cliente.id,
        }).expect(201);

      const usinas = await prisma.plant.findMany({ where: { integrationId } });
      expect(usinas).toHaveLength(12);
      for (const usina of usinas) {
        expect(usina.origin).toBe('IMPORTED');
        expect(usina.latitude).not.toBeNull();
        expect(usina.longitude).not.toBeNull();
        const municipio = municipioDoValeDemo(usina.city!)!;
        expect(municipio).toBeDefined();
        expect(municipioDaCoordenada(usina.latitude!, usina.longitude!)?.nome).toBe(usina.city);
        expect(distanciaAoLimiteKm(municipio, usina.latitude!, usina.longitude!)).toBeGreaterThan(1);
      }
      expect(new Set(usinas.map((u) => `${u.latitude},${u.longitude}`)).size).toBe(12);

      // O mapa mostra essas usinas exatamente nas posições gravadas (ADMIN e o CLIENT dono).
      const no = (itens: Mapa['itens']) => new Map(itens.map((item) => [item.id, item]));
      const doAdmin = no(await mapa(admin));
      const doCliente = no(await mapa(await sessao(Role.CLIENT, cliente.id)));
      const doOutro = no(await mapa(await sessao(Role.CLIENT, outro.id)));
      for (const usina of usinas) {
        for (const visao of [doAdmin, doCliente]) {
          expect(visao.get(usina.id)).toMatchObject({
            latitude: usina.latitude,
            longitude: usina.longitude,
            city: usina.city,
          });
        }
        expect(doOutro.has(usina.id)).toBe(false); // outro cliente nunca vê
      }
    });

    it('as coordenadas persistidas não mudam em novas sincronizações', async () => {
      const admin = await sessao(Role.ADMIN);
      const cliente = await prisma.client.create({
        data: { name: `Cliente sync ${randomUUID().slice(0, 6)}` },
      });
      const criada = await post('/integrations', admin, {
        provider: 'DEMO',
        name: 'Conta DEMO estável',
        credentials: { quantidade: '4', semente: `estavel-${randomUUID().slice(0, 6)}` },
      }).expect(201);
      const integrationId = (criada.body as { id: string }).id;
      await post(`/integrations/${integrationId}/sync`, admin).expect(200);
      for (const d of await prisma.plantDiscovery.findMany({ where: { integrationId } }))
        await post(`/integrations/${integrationId}/discoveries/${d.id}/import`, admin, {
          revision: d.revision,
          clientId: cliente.id,
        }).expect(201);
      const antes = await prisma.plant.findMany({ where: { integrationId }, orderBy: { externalId: 'asc' } });
      await post(`/integrations/${integrationId}/sync`, admin).expect(200);
      await post(`/integrations/${integrationId}/sync`, admin).expect(200);
      const depois = await prisma.plant.findMany({
        where: { integrationId },
        orderBy: { externalId: 'asc' },
      });
      expect(depois.map((u) => [u.latitude, u.longitude])).toEqual(
        antes.map((u) => [u.latitude, u.longitude]),
      );
    });

    it('vincular uma usina real a uma descoberta DEMO não sobrescreve as coordenadas reais', async () => {
      const admin = await sessao(Role.ADMIN);
      const cliente = await prisma.client.create({
        data: { name: `Cliente real ${randomUUID().slice(0, 6)}` },
      });
      const real = await prisma.plant.create({
        data: {
          name: 'Usina real em São Paulo',
          origin: 'MANUAL',
          clientId: cliente.id,
          latitude: -23.5505,
          longitude: -46.6333,
        },
      });
      const criada = await post('/integrations', admin, {
        provider: 'DEMO',
        name: 'Conta DEMO vínculo',
        credentials: { quantidade: '1', semente: `vinculo-${randomUUID().slice(0, 6)}` },
      }).expect(201);
      const integrationId = (criada.body as { id: string }).id;
      await post(`/integrations/${integrationId}/sync`, admin).expect(200);
      const [descoberta] = await prisma.plantDiscovery.findMany({ where: { integrationId } });
      await post(`/plants/${real.id}/external-link`, admin, {
        integrationId,
        externalId: descoberta.externalId,
        revision: real.revision,
        discoveryRevision: descoberta.revision,
      }).expect(201);
      await post(`/integrations/${integrationId}/sync`, admin).expect(200); // a coleta também não mexe
      const depois = await prisma.plant.findUniqueOrThrow({ where: { id: real.id } });
      expect(depois.integrationId).toBe(integrationId);
      expect([depois.latitude, depois.longitude]).toEqual([-23.5505, -46.6333]);
    });
  });

  describe('preenchimento de usinas DEMO já existentes', () => {
    it('só atinge usinas importadas da DEMO sem coordenadas e com cidade do Vale; é um ensaio por padrão', async () => {
      const conta = await integracaoDemo();
      const elegivel = await importada(conta.id, 'DEMO2-001', { city: 'Almenara', state: 'MG' });
      const comReais = await importada(conta.id, 'DEMO2-002', {
        city: 'Almenara',
        state: 'MG',
        latitude: -23.5505,
        longitude: -46.6333,
      });
      const cidadeForaDaLista = await importada(conta.id, 'DEMO2-003', {
        city: 'Havai do Jacinto',
        state: 'MG',
      });
      const semCidade = await importada(conta.id, 'DEMO2-004', { city: null, state: null });
      // Usina de cadastro MANUAL com leituras simuladas: não é "usina simulada", é um cadastro real.
      const manual = await prisma.$transaction(async (tx) => {
        const id = randomUUID();
        const usina = await tx.plant.create({
          data: {
            id,
            name: 'Manual com demonstração',
            origin: 'MANUAL',
            integrationId: conta.id,
            externalId: `DEMO-MANUAL-${id}`,
            city: 'Almenara',
            state: 'MG',
          },
        });
        await tx.plantExternalLink.create({
          data: {
            plantId: id,
            integrationId: conta.id,
            externalId: `DEMO-MANUAL-${id}`,
            remoteMetadata: {},
            observedAt: new Date(),
          },
        });
        return usina;
      });
      const ids = [elegivel.id, comReais.id, cidadeForaDaLista.id, semCidade.id, manual.id];
      const estado = () => prisma.plant.findMany({ where: { id: { in: ids } }, orderBy: { id: 'asc' } });

      // Ensaio: relata, mas não grava nada.
      const antes = await estado();
      const ensaio = await preencherCoordenadasDemo(prisma, false);
      expect(ensaio.atualizadas.map((u) => u.id)).toContain(elegivel.id);
      expect(await estado()).toEqual(antes);

      // Gravação.
      const gravado = await preencherCoordenadasDemo(prisma, true);
      expect(gravado.atualizadas.filter((u) => ids.includes(u.id)).map((u) => u.id)).toEqual([elegivel.id]);
      const ignoradas = gravado.ignoradas
        .filter((u) => ids.includes(u.id))
        .map((u) => u.id)
        .sort();
      expect(ignoradas).toEqual([cidadeForaDaLista.id, semCidade.id].sort());

      const depois = new Map((await estado()).map((u) => [u.id, u]));
      const preenchida = depois.get(elegivel.id)!;
      expect(municipioDaCoordenada(preenchida.latitude!, preenchida.longitude!)?.nome).toBe('Almenara');
      expect(preenchida.revision).toBe(elegivel.revision + 1);
      expect(
        await prisma.plantAuditEvent.count({
          where: { plantId: elegivel.id, operation: 'DEMO_COORDINATES' },
        }),
      ).toBe(1);
      // Coordenadas reais, cidade fora da lista, sem cidade e cadastro manual ficam exatamente como estavam.
      for (const original of [comReais, cidadeForaDaLista, semCidade, manual])
        expect(depois.get(original.id)).toEqual(antes.find((u) => u.id === original.id));

      // Repetir não muda mais nada.
      const repetido = await preencherCoordenadasDemo(prisma, true);
      expect(repetido.atualizadas.filter((u) => ids.includes(u.id))).toEqual([]);
      expect((await estado()).find((u) => u.id === elegivel.id)).toEqual(preenchida);
    });
  });
});

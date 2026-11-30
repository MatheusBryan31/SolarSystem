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
import { CepError, normalizarCep, type EnderecoCep } from '../src/cep/cep.service';
import { CepService } from '../src/cep/cep.service';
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

// Base de CEPs do teste: o serviço externo nunca é chamado.
const BASE: Record<string, EnderecoCep> = {
  '39900000': { cep: '39900000', logradouro: null, bairro: null, cidade: 'Almenara', uf: 'MG' },
  '39600000': { cep: '39600000', logradouro: null, bairro: null, cidade: 'Araçuaí', uf: 'MG' },
  '01001000': { cep: '01001000', logradouro: 'Praça da Sé', bairro: 'Sé', cidade: 'São Paulo', uf: 'SP' },
};
const INDISPONIVEL = '30140071';

interface Erro {
  campo: string;
  mensagem: string;
}
interface Corpo {
  message?: string;
  erros?: Erro[];
  id?: string;
}

suite('Cadastro de usinas: campos obrigatórios e CEP via HTTP e PostgreSQL', () => {
  let prisma: PrismaClient;
  let app: NestExpressApplication;
  let jwt: JwtService;
  const consultar = jest.fn((cep: string): Promise<EnderecoCep> => {
    const digitos = normalizarCep(cep);
    if (!digitos)
      return Promise.reject(new CepError('FORMATO', 'Informe um CEP válido, no formato 00000-000.'));
    if (digitos === INDISPONIVEL)
      return Promise.reject(
        new CepError('INDISPONIVEL', 'Não foi possível verificar o CEP agora. Tente novamente em instantes.'),
      );
    return BASE[digitos]
      ? Promise.resolve(BASE[digitos])
      : Promise.reject(new CepError('NAO_ENCONTRADO', 'CEP não encontrado.'));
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
              JWT_SECRET: 'segredo-exclusivo-do-teste-de-cadastro-de-usinas',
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
      .overrideProvider(CepService)
      .useValue({ consultar })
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

  beforeEach(() => consultar.mockClear());

  async function sessao(role: Role) {
    const usuario = await prisma.user.create({
      data: { name: 'Conta de teste', email: `${randomUUID()}@example.test`, passwordHash: 'fixture', role },
    });
    return `${NOME_DO_COOKIE}=${jwt.sign({ sub: usuario.id, role, sv: 0 })}`;
  }
  const csrf = { 'X-CSRF-Protection': '1' };
  const prefixo = `Cad ${randomUUID().slice(0, 8)}`;
  let cliente: { id: string };
  let admin: string;
  let n = 0;
  const nome = () => `${prefixo} ${++n}`;
  const completo = (extra: Record<string, unknown> = {}) => ({
    name: nome(),
    capacityKwp: 25,
    installationType: 'ROOFTOP',
    postalCode: '39900-000',
    street: 'Rua Solar',
    city: 'Almenara',
    state: 'MG',
    latitude: -16.18,
    longitude: -40.69,
    clientId: cliente.id,
    ...extra,
  });
  const criar = (corpo: object, cookie = admin) =>
    request(app.getHttpServer()).post('/api/plants').set('Cookie', cookie).set(csrf).send(corpo);
  const editar = (id: string, corpo: object) =>
    request(app.getHttpServer()).patch(`/api/plants/${id}`).set('Cookie', admin).set(csrf).send(corpo);
  const total = () => prisma.plant.count({ where: { name: { startsWith: prefixo } } });

  beforeAll(async () => {
    cliente = await prisma.client.create({ data: { name: `${prefixo} Cliente` } });
    admin = await sessao(Role.ADMIN);
  });

  describe('criação', () => {
    it('grava o cadastro completo, normalizado, e registra a auditoria', async () => {
      const corpo = completo({
        city: ' ALMENARA ',
        state: 'mg',
        postalCode: '39900000',
        street: '  Rua Solar  ',
      });
      const resposta = await criar(corpo).expect(201);
      const id = (resposta.body as Corpo).id!;
      const usina = await prisma.plant.findUniqueOrThrow({ where: { id } });
      expect(usina).toMatchObject({
        origin: 'MANUAL',
        clientId: cliente.id,
        postalCode: '39900000',
        city: 'Almenara', // nome oficial do serviço de CEP
        state: 'MG',
        street: 'Rua Solar',
        capacityKwp: 25,
        installationType: 'ROOFTOP',
        latitude: -16.18,
        longitude: -40.69,
      });
      expect(await prisma.plantAuditEvent.count({ where: { plantId: id, operation: 'CREATE' } })).toBe(1);
      expect(consultar).toHaveBeenCalledTimes(1); // uma verificação, fora da transação
    });

    it('aceita o CEP com ou sem máscara e coordenadas negativas ou zero em um dos eixos', async () => {
      await criar(completo({ postalCode: '39900-000' })).expect(201);
      await criar(completo({ postalCode: '39900000', latitude: 0, longitude: -40.69 })).expect(201);
    });

    it('OPERATOR cadastra; CLIENT e anônimo não', async () => {
      await criar(completo(), await sessao(Role.OPERATOR)).expect(201);
      await criar(completo(), await sessao(Role.CLIENT)).expect(403);
      await request(app.getHttpServer()).post('/api/plants').set(csrf).send(completo()).expect(401);
    });

    describe('campos ausentes ou inválidos não gravam nada e apontam o campo', () => {
      const casos: [string, Record<string, unknown>, string][] = [
        ['sem nome', { name: undefined }, 'name'],
        ['nome em branco', { name: '   ' }, 'name'],
        ['potência vazia', { capacityKwp: undefined }, 'capacityKwp'],
        ['potência nula', { capacityKwp: null }, 'capacityKwp'],
        ['potência zero', { capacityKwp: 0 }, 'capacityKwp'],
        ['potência negativa', { capacityKwp: -5 }, 'capacityKwp'],
        ['sem tipo de instalação', { installationType: undefined }, 'installationType'],
        ['tipo inválido', { installationType: 'TELHADO' }, 'installationType'],
        ['tipo descontinuado: híbrida', { installationType: 'HYBRID' }, 'installationType'],
        ['tipo descontinuado: carport', { installationType: 'CARPORT' }, 'installationType'],
        ['tipo descontinuado: flutuante', { installationType: 'FLOATING' }, 'installationType'],
        ['tipo descontinuado: outro', { installationType: 'OTHER' }, 'installationType'],
        ['CEP vazio', { postalCode: '' }, 'postalCode'],
        ['CEP ausente', { postalCode: undefined }, 'postalCode'],
        ['CEP com menos de 8 dígitos', { postalCode: '3990-00' }, 'postalCode'],
        ['CEP artificial 00000-000', { postalCode: '00000-000' }, 'postalCode'],
        ['CEP artificial 11111-111', { postalCode: '11111-111' }, 'postalCode'],
        ['sem logradouro', { street: undefined }, 'street'],
        ['logradouro em branco', { street: '   ' }, 'street'],
        ['sem cidade', { city: undefined }, 'city'],
        ['UF inválida', { state: 'XX' }, 'state'],
        ['sem UF', { state: undefined }, 'state'],
        ['sem latitude', { latitude: undefined }, 'latitude'],
        ['sem longitude', { longitude: undefined }, 'longitude'],
        ['latitude fora do limite', { latitude: 91 }, 'latitude'],
        ['longitude fora do limite', { longitude: -181 }, 'longitude'],
        ['latitude em texto', { latitude: '-16.18' }, 'latitude'],
        ['coordenadas 0, 0', { latitude: 0, longitude: 0 }, 'latitude'],
        ['sem cliente', { clientId: undefined }, 'clientId'],
        ['cliente nulo', { clientId: null }, 'clientId'],
      ];
      it.each(casos)('%s', async (_nome, alteracao, campo) => {
        const antes = await total();
        const corpo = { ...completo(), ...alteracao };
        const resposta = await criar(corpo).expect(400);
        const erros = (resposta.body as Corpo).erros ?? [];
        expect(erros.map((e) => e.campo)).toContain(campo);
        expect(consultar).not.toHaveBeenCalled(); // a validação local vem antes da consulta externa
        expect(await total()).toBe(antes);
      });
    });

    it('cliente inexistente é recusado e nada é gravado', async () => {
      const antes = await total();
      await criar(completo({ clientId: randomUUID() })).expect(400);
      expect(await total()).toBe(antes);
    });

    it('CEP de formato válido, mas inexistente: 400 no campo postalCode, sem gravar', async () => {
      const antes = await total();
      const resposta = await criar(completo({ postalCode: '12345-678' })).expect(400);
      expect((resposta.body as Corpo).erros).toEqual([
        { campo: 'postalCode', mensagem: 'CEP não encontrado. Confira o número digitado.' },
      ]);
      expect(await total()).toBe(antes);
    });

    it('serviço de CEP indisponível: 503 com mensagem clara, sem confirmar o CEP e sem gravar', async () => {
      const antes = await total();
      const resposta = await criar(completo({ postalCode: INDISPONIVEL })).expect(503);
      expect((resposta.body as Corpo).message).toBe(
        'Não foi possível verificar o CEP agora. Tente novamente em instantes.',
      );
      expect(await total()).toBe(antes);
    });

    it('cidade e UF que contradizem o CEP são recusadas, cada uma no seu campo', async () => {
      const antes = await total();
      const resposta = await criar(completo({ postalCode: '01001-000' })).expect(400); // CEP de São Paulo/SP
      const erros = (resposta.body as Corpo).erros!;
      expect(erros.map((e) => e.campo).sort()).toEqual(['city', 'state']);
      expect(erros.find((e) => e.campo === 'city')!.mensagem).toContain('São Paulo/SP');
      expect(await total()).toBe(antes);
      await criar(completo({ postalCode: '01001-000', city: 'São Paulo', state: 'SP' })).expect(201);
    });

    it('a cidade é comparada sem acentos nem maiúsculas e gravada com o nome oficial', async () => {
      const resposta = await criar(completo({ postalCode: '39600-000', city: 'ARACUAI' })).expect(201);
      const usina = await prisma.plant.findUniqueOrThrow({ where: { id: (resposta.body as Corpo).id! } });
      expect(usina.city).toBe('Araçuaí');
    });
  });

  describe('edição e registros antigos', () => {
    // Registro antigo: criado antes das regras novas, sem CEP, endereço, tipo nem coordenadas.
    const legado = (extra: Record<string, unknown> = {}) =>
      prisma.plant.create({ data: { name: nome(), origin: 'MANUAL', clientId: cliente.id, ...extra } });

    it('um registro incompleto continua editável sem preencher tudo e sem consultar o CEP', async () => {
      const usina = await legado();
      const resposta = await editar(usina.id, {
        revision: usina.revision,
        name: `${prefixo} renomeada`,
      }).expect(200);
      expect((resposta.body as { name: string }).name).toBe(`${prefixo} renomeada`);
      await editar(usina.id, { revision: usina.revision + 1, technicalNotes: 'Observação' }).expect(200);
      expect(consultar).not.toHaveBeenCalled();
      const depois = await prisma.plant.findUniqueOrThrow({ where: { id: usina.id } });
      expect(depois.postalCode).toBeNull(); // nada foi inventado
    });

    it('regulariza um registro antigo informando CEP, endereço e localização', async () => {
      const usina = await legado();
      await editar(usina.id, {
        revision: usina.revision,
        postalCode: '39900-000',
        street: 'Rua Solar',
        city: 'almenara',
        state: 'MG',
        installationType: 'GROUND',
        capacityKwp: 40,
        latitude: -16.2,
        longitude: -40.7,
      }).expect(200);
      expect(await prisma.plant.findUniqueOrThrow({ where: { id: usina.id } })).toMatchObject({
        postalCode: '39900000',
        city: 'Almenara',
        state: 'MG',
        installationType: 'GROUND',
        latitude: -16.2,
      });
    });

    it('não permite esvaziar nem remover um campo obrigatório', async () => {
      const usina = await prisma.plant.create({
        data: {
          name: nome(),
          origin: 'MANUAL',
          clientId: cliente.id,
          capacityKwp: 25,
          installationType: 'ROOFTOP',
          postalCode: '39900000',
          street: 'Rua Solar',
          city: 'Almenara',
          state: 'MG',
          latitude: -16.18,
          longitude: -40.69,
        },
      });
      for (const alteracao of [
        { name: '   ' },
        { capacityKwp: 0 },
        { capacityKwp: null },
        { installationType: null },
        { postalCode: null },
        { street: '' },
        { city: null },
        { state: null },
        { latitude: null, longitude: null },
        { latitude: 0, longitude: 0 },
      ])
        await editar(usina.id, { revision: usina.revision, ...alteracao }).expect(400);
      expect(await prisma.plant.findUniqueOrThrow({ where: { id: usina.id } })).toMatchObject({
        revision: usina.revision,
        postalCode: '39900000',
        latitude: -16.18,
      });
    });

    it('trocar o CEP exige cidade e UF coerentes; CEP inexistente é recusado', async () => {
      const usina = await legado({ city: 'Almenara', state: 'MG', postalCode: '39900000' });
      // CEP de São Paulo com a cidade antiga: recusado.
      const divergente = await editar(usina.id, { revision: usina.revision, postalCode: '01001-000' }).expect(
        400,
      );
      expect((divergente.body as Corpo).erros!.map((e) => e.campo).sort()).toEqual(['city', 'state']);
      await editar(usina.id, { revision: usina.revision, postalCode: '12345-678' }).expect(400);
      // Com cidade e UF novas, passa.
      await editar(usina.id, {
        revision: usina.revision,
        postalCode: '01001-000',
        city: 'São Paulo',
        state: 'SP',
      }).expect(200);
    });

    it('alterar só a cidade de uma usina com CEP confere a coerência', async () => {
      const usina = await legado({ city: 'Almenara', state: 'MG', postalCode: '39900000' });
      await editar(usina.id, { revision: usina.revision, city: 'Araçuaí' }).expect(400);
      await editar(usina.id, { revision: usina.revision, city: 'ALMENARA' }).expect(200);
    });

    it('usina antiga com tipo descontinuado: continua editável, preserva o tipo e não aceita escolhê-lo de novo', async () => {
      const usina = await legado({ installationType: 'HYBRID' });
      // Editar outros campos não mexe no tipo antigo.
      await editar(usina.id, { revision: usina.revision, name: `${prefixo} híbrida renomeada` }).expect(200);
      expect((await prisma.plant.findUniqueOrThrow({ where: { id: usina.id } })).installationType).toBe(
        'HYBRID',
      );
      // Reenviar o mesmo valor antigo, sem mudança, é aceito (cliente que devolve o registro inteiro).
      await editar(usina.id, { revision: usina.revision + 1, installationType: 'HYBRID' }).expect(200);
      // Trocar por outro tipo descontinuado não é permitido.
      const resposta = await editar(usina.id, {
        revision: usina.revision + 2,
        installationType: 'OTHER',
      }).expect(400);
      expect((resposta.body as Corpo).erros).toEqual([
        { campo: 'installationType', mensagem: 'Tipo de instalação descontinuado. Escolha Telhado ou Solo.' },
      ]);
      // Numa usina de tipo atual, escolher um descontinuado também não.
      const atual = await legado({ installationType: 'GROUND' });
      await editar(atual.id, { revision: atual.revision, installationType: 'CARPORT' }).expect(400);
      // Migrar para um tipo atual é permitido.
      await editar(usina.id, { revision: usina.revision + 2, installationType: 'ROOFTOP' }).expect(200);
      expect((await prisma.plant.findUniqueOrThrow({ where: { id: usina.id } })).installationType).toBe(
        'ROOFTOP',
      );
    });

    it('CEP antigo que o serviço não reconhece não bloqueia a edição de outros dados', async () => {
      const usina = await legado({ postalCode: '12345678', city: 'Cidade antiga', state: 'MG' });
      await editar(usina.id, { revision: usina.revision, city: 'Outra cidade' }).expect(200);
    });

    it('serviço indisponível bloqueia só a edição do endereço e não altera nada', async () => {
      const usina = await legado({ city: 'Almenara', state: 'MG' });
      const resposta = await editar(usina.id, { revision: usina.revision, postalCode: INDISPONIVEL }).expect(
        503,
      );
      expect((resposta.body as Corpo).message).toContain('verificar o CEP');
      expect((await prisma.plant.findUniqueOrThrow({ where: { id: usina.id } })).revision).toBe(
        usina.revision,
      );
      await editar(usina.id, { revision: usina.revision, name: `${prefixo} outro nome` }).expect(200);
    });
  });

  describe('GET /plants — filtro por cliente', () => {
    it('ADMIN filtra por cliente; CLIENT continua restrito ao próprio cadastro; id inválido é recusado', async () => {
      const outro = await prisma.client.create({ data: { name: `${prefixo} Outro cliente` } });
      const minha = await prisma.plant.create({
        data: { name: `${prefixo} filtro A`, origin: 'MANUAL', clientId: cliente.id },
      });
      const alheia = await prisma.plant.create({
        data: { name: `${prefixo} filtro B`, origin: 'MANUAL', clientId: outro.id },
      });
      const nomes = (corpo: unknown) => (corpo as { itens: { id: string }[] }).itens.map((i) => i.id);
      const listar = (consulta: string, cookie = admin) =>
        request(app.getHttpServer()).get(`/api/plants?${consulta}`).set('Cookie', cookie);

      const doOutro = await listar(`clientId=${outro.id}&busca=${encodeURIComponent(prefixo)}`).expect(200);
      expect(nomes(doOutro.body)).toEqual([alheia.id]);
      const semFiltro = await listar(`busca=${encodeURIComponent(prefixo)}`).expect(200);
      expect(nomes(semFiltro.body)).toEqual(expect.arrayContaining([minha.id, alheia.id]));

      // CLIENT: o filtro nunca amplia o escopo (pedir o cliente alheio não devolve nada dele).
      const usuario = await prisma.user.create({
        data: {
          name: 'Cliente de teste',
          email: `${randomUUID()}@example.test`,
          passwordHash: 'fixture',
          role: Role.CLIENT,
          clientId: cliente.id,
        },
      });
      const cookieCliente = `${NOME_DO_COOKIE}=${jwt.sign({ sub: usuario.id, role: Role.CLIENT, sv: 0 })}`;
      const comoCliente = await listar(
        `clientId=${outro.id}&busca=${encodeURIComponent(prefixo)}`,
        cookieCliente,
      ).expect(200);
      expect(nomes(comoCliente.body)).toContain(minha.id);
      expect(nomes(comoCliente.body)).not.toContain(alheia.id);

      await listar('clientId=nao-e-uuid').expect(400);
    });
  });

  describe('logout com revogação', () => {
    it('um token copiado antes do logout deixa de valer imediatamente (PostgreSQL real)', async () => {
      const copiado = await sessao(Role.OPERATOR);
      await request(app.getHttpServer()).get('/api/auth/me').set('Cookie', copiado).expect(200);
      await request(app.getHttpServer())
        .post('/api/auth/logout')
        .set('Cookie', copiado)
        .set(csrf)
        .expect(204);
      // O mesmo token, reapresentado por quem o copiou, agora é recusado.
      await request(app.getHttpServer()).get('/api/auth/me').set('Cookie', copiado).expect(401);
      // Logout repetido com o token já revogado continua idempotente.
      await request(app.getHttpServer())
        .post('/api/auth/logout')
        .set('Cookie', copiado)
        .set(csrf)
        .expect(204);
    });
  });

  describe('GET /cep/:cep', () => {
    const consultarCep = (cep: string, cookie = admin) =>
      request(app.getHttpServer()).get(`/api/cep/${cep}`).set('Cookie', cookie);

    it('devolve o endereço de um CEP existente, para o formulário preencher', async () => {
      const resposta = await consultarCep('01001-000').expect(200);
      expect(resposta.body).toEqual(BASE['01001000']);
      const mascarado = await consultarCep('39900000').expect(200);
      expect(mascarado.body).toEqual(BASE['39900000']);
    });

    it('400 para formato inválido, 404 para inexistente, 503 quando não dá para verificar', async () => {
      for (const cep of ['1234', '00000-000', '11111111', 'abcde-fgh']) await consultarCep(cep).expect(400);
      expect((await consultarCep('12345-678').expect(404)).body).toMatchObject({
        message: 'CEP não encontrado.',
      });
      expect((await consultarCep(INDISPONIVEL).expect(503)).body).toMatchObject({
        message: 'Não foi possível verificar o CEP agora. Tente novamente em instantes.',
      });
    });

    it('só a equipe consulta, e há limite de consultas por usuário', async () => {
      await consultarCep('01001-000', await sessao(Role.CLIENT)).expect(403);
      await request(app.getHttpServer()).get('/api/cep/01001000').expect(401);
      const operador = await sessao(Role.OPERATOR);
      for (let i = 0; i < 30; i++) await consultarCep('01001-000', operador).expect(200);
      await consultarCep('01001-000', operador).expect(429);
      await consultarCep('01001-000', await sessao(Role.OPERATOR)).expect(200); // outro usuário não é afetado
    });
  });
});

import { Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PlantCatalogService } from './plant-catalog.service';
import { PlantsService } from './plants.service';

describe('PlantsService.mapa: dados do mapa da Visão Geral', () => {
  const db = {
    $transaction: jest.fn(),
    plant: { count: jest.fn(), findMany: jest.fn() },
  };
  const service = new PlantsService(db as unknown as PrismaService, new PlantCatalogService());
  const admin = { id: 'a', nome: 'Admin', email: 'a@example.test', role: Role.ADMIN, clientId: null };
  const cliente = { id: 'c', nome: 'Cliente', email: 'c@example.test', role: Role.CLIENT, clientId: 'cli-1' };

  const base = {
    city: 'Almenara',
    state: 'MG',
    capacityKwp: 20,
    status: 'ONLINE',
    currentPowerKw: 5,
    todayEnergyKwh: 30,
    integrationId: 'i',
    integration: { enabled: true, archivedAt: null },
    client: { id: 'cli-1', name: 'Cliente 1' },
  };
  const recente = () => new Date(Date.now() - 5 * 60_000);
  const antiga = () => new Date(Date.now() - 3 * 3_600_000);

  beforeEach(() => {
    jest.resetAllMocks();
    db.plant.count.mockReturnValue('count');
    db.plant.findMany.mockReturnValue('findMany');
  });

  function respostas(
    localizadas: number,
    semCoordenadas: number,
    usinas: unknown[],
    pendentes: unknown[] = [],
  ) {
    db.$transaction.mockResolvedValue([localizadas, semCoordenadas, usinas, pendentes]);
  }

  it('ADMIN: consulta sem filtro de cliente e devolve só campos do mapa', async () => {
    respostas(1, 0, [
      { ...base, id: 'p1', name: 'Usina 1', latitude: -16.1, longitude: -40.6, lastDataAt: recente() },
    ]);
    const resposta = await service.mapa(admin);
    const [contarLocalizadas] = db.plant.count.mock.calls[0] as [{ where: object }];
    expect(contarLocalizadas.where).toEqual({ latitude: { not: null }, longitude: { not: null } });
    expect(resposta.itens).toEqual([
      {
        id: 'p1',
        name: 'Usina 1',
        latitude: -16.1,
        longitude: -40.6,
        city: 'Almenara',
        state: 'MG',
        capacityKwp: 20,
        status: 'ONLINE', // leitura recente e fonte ativa
        monitoring: 'ACTIVE',
        client: { id: 'cli-1', name: 'Cliente 1' },
      },
    ]);
    expect(resposta).toMatchObject({ total: 1, truncado: false, semLocalizacao: { total: 0, itens: [] } });
  });

  it('leitura antiga ou fonte pausada não exibe o status gravado', async () => {
    respostas(2, 0, [
      { ...base, id: 'antiga', name: 'Antiga', latitude: 1, longitude: 1, lastDataAt: antiga() },
      {
        ...base,
        id: 'pausada',
        name: 'Pausada',
        latitude: 2,
        longitude: 2,
        lastDataAt: recente(),
        integration: { enabled: false, archivedAt: null },
      },
    ]);
    const { itens } = await service.mapa(admin);
    expect(itens.map((item) => [item.id, item.status, item.monitoring])).toEqual([
      ['antiga', 'UNKNOWN', 'STALE'],
      ['pausada', 'UNKNOWN', 'PAUSED'],
    ]);
  });

  it('CLIENT: filtra pelo próprio cliente nas quatro consultas e não recebe o nome do cliente', async () => {
    respostas(
      1,
      1,
      [{ ...base, id: 'p1', name: 'Minha', latitude: -16, longitude: -40, lastDataAt: recente() }],
      [{ id: 'p2', name: 'Sem local' }],
    );
    const resposta = await service.mapa(cliente);
    type Chamada = [{ where: { clientId: string } }];
    const contagens = db.plant.count.mock.calls as Chamada[];
    const consultas = db.plant.findMany.mock.calls as Chamada[];
    expect(contagens).toHaveLength(2);
    expect(consultas).toHaveLength(2);
    for (const chamada of [...contagens, ...consultas]) expect(chamada[0].where.clientId).toBe('cli-1');
    expect(resposta.itens[0].client).toBeNull();
    expect(resposta.semLocalizacao).toEqual({ total: 1, itens: [{ id: 'p2', name: 'Sem local' }] });
  });

  it('CLIENT sem cadastro vinculado não consulta o banco', async () => {
    const resposta = await service.mapa({ ...cliente, clientId: null });
    expect(resposta).toEqual({
      itens: [],
      total: 0,
      truncado: false,
      semLocalizacao: { total: 0, itens: [] },
    });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('coordenadas inválidas nunca viram marcador e passam a contar como sem localização', async () => {
    respostas(
      4,
      0,
      [
        { ...base, id: 'ok', name: 'Ok', latitude: -16, longitude: -40, lastDataAt: recente() },
        { ...base, id: 'lat', name: 'Latitude 91', latitude: 91, longitude: 0, lastDataAt: recente() },
        { ...base, id: 'lng', name: 'Longitude 181', latitude: 0, longitude: 181, lastDataAt: recente() },
        { ...base, id: 'nan', name: 'NaN', latitude: Number.NaN, longitude: 0, lastDataAt: recente() },
      ],
      [{ id: 'sem', name: 'Sem coordenadas' }],
    );
    const resposta = await service.mapa(admin);
    expect(resposta.itens.map((item) => item.id)).toEqual(['ok']);
    expect(resposta.total).toBe(1);
    expect(resposta.semLocalizacao.total).toBe(3);
    expect(resposta.semLocalizacao.itens.map((item) => item.id)).toEqual(['sem', 'lat', 'lng', 'nan']);
  });

  it('indica quando o limite de usinas do mapa foi atingido', async () => {
    respostas(5001, 0, [{ ...base, id: 'p', name: 'P', latitude: 1, longitude: 1, lastDataAt: recente() }]);
    expect((await service.mapa(admin)).truncado).toBe(true);
  });
});

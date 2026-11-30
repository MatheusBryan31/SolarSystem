import { DemoAdapter } from './demo.adapter';
import {
  MARGEM_MINIMA_KM,
  distanciaAoLimiteKm,
  municipioDaCoordenada,
  municipioDoValeDemo,
  pontoNoMunicipio,
} from './demo-geo';
import { MUNICIPIOS_JEQUITINHONHA } from './demo-geo-dados';
import { snapshot } from '../../plants/plant-domain';

const MEIO_DIA = new Date('2026-11-20T15:00:00Z');
const OUTRA_HORA = new Date('2026-11-27T21:30:00Z');

describe('Localização das usinas da integração DEMO', () => {
  const adaptador = new DemoAdapter();

  it('toda usina simulada tem latitude e longitude no município em que diz estar', async () => {
    const usinas = await adaptador.listarUsinas({ quantidade: '30', semente: 'localizacao' }, MEIO_DIA);
    expect(usinas).toHaveLength(30);
    for (const usina of usinas) {
      expect(usina.latitude).toEqual(expect.any(Number));
      expect(usina.longitude).toEqual(expect.any(Number));
      const municipio = municipioDoValeDemo(usina.city!)!;
      expect(municipio).toBeDefined();
      expect(usina.state).toBe('MG');
      expect(pontoNoMunicipio(municipio, usina.latitude!, usina.longitude!)).toBe(true);
      expect(distanciaAoLimiteKm(municipio, usina.latitude!, usina.longitude!)).toBeGreaterThanOrEqual(
        MARGEM_MINIMA_KM,
      );
      expect(municipioDaCoordenada(usina.latitude!, usina.longitude!)?.nome).toBe(usina.city);
    }
  });

  it('distribui as usinas por vários municípios e não repete a mesma coordenada', async () => {
    const usinas = await adaptador.listarUsinas({ quantidade: '30', semente: 'distribuicao' }, MEIO_DIA);
    const cidades = new Set(usinas.map((usina) => usina.city));
    expect(cidades.size).toBeGreaterThanOrEqual(5);
    expect(new Set(usinas.map((usina) => `${usina.latitude},${usina.longitude}`)).size).toBe(30);
    for (const cidade of cidades) expect(MUNICIPIOS_JEQUITINHONHA.map((m) => m.nome)).toContain(cidade);
  });

  it('as coordenadas são estáveis: não mudam com o horário, com a chamada nem com a quantidade pedida', async () => {
    const a = await adaptador.listarUsinas({ quantidade: '8', semente: 'estavel' }, MEIO_DIA);
    const b = await adaptador.listarUsinas({ quantidade: '8', semente: 'estavel' }, OUTRA_HORA);
    const maior = await adaptador.listarUsinas({ quantidade: '12', semente: 'estavel' }, MEIO_DIA);
    const posicao = (lista: typeof a) =>
      lista.map(({ externalId, city, latitude, longitude }) => ({ externalId, city, latitude, longitude }));
    expect(posicao(b)).toEqual(posicao(a));
    expect(posicao(maior).slice(0, 8)).toEqual(posicao(a));
  });

  it('sementes diferentes variam as posições', async () => {
    const [a] = await adaptador.listarUsinas({ quantidade: '1', semente: 'um' }, MEIO_DIA);
    const [b] = await adaptador.listarUsinas({ quantidade: '1', semente: 'dois' }, MEIO_DIA);
    expect([a.latitude, a.longitude]).not.toEqual([b.latitude, b.longitude]);
  });

  it('o snapshot validado pelo catálogo preserva a localização (descobertas antigas, sem ela, continuam válidas)', async () => {
    const [usina] = await adaptador.listarUsinas({ quantidade: '1' }, MEIO_DIA);
    const validado = snapshot(usina, MEIO_DIA);
    expect(validado.latitude).toBe(usina.latitude);
    expect(validado.longitude).toBe(usina.longitude);
    const semLocalizacao = { ...usina, latitude: undefined, longitude: undefined };
    expect(snapshot(semLocalizacao, MEIO_DIA).latitude).toBeUndefined();
  });
});

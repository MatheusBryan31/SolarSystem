import { MUNICIPIOS_JEQUITINHONHA } from './demo-geo-dados';
import {
  MARGEM_MINIMA_KM,
  coordenadasDemo,
  distanciaAoLimiteKm,
  municipioDaCoordenada,
  municipioDoValeDemo,
  pontoNoMunicipio,
  semAcento,
} from './demo-geo';

// Centros aproximados dos municípios (referência independente do sorteio) e cidades de fora do Vale.
const CENTROS: Record<string, [number, number]> = {
  Araçuaí: [-16.8528, -42.0653],
  Almenara: [-16.1794, -40.6944],
  Jequitinhonha: [-16.4381, -41.005],
  Itaobim: [-16.5564, -41.5083],
  Medina: [-16.2206, -41.4739],
  Capelinha: [-17.6914, -42.5156],
  'Minas Novas': [-17.215, -42.5889],
  Turmalina: [-17.2864, -42.7292],
  'Pedra Azul': [-16.005, -41.2761],
  Rubim: [-16.3736, -40.5381],
  Jacinto: [-16.1383, -40.2967],
};
const FORA_DO_VALE: Record<string, [number, number]> = {
  'São Paulo': [-23.5505, -46.6333],
  'Belo Horizonte': [-19.9167, -43.9345],
  Salvador: [-12.9714, -38.5014],
  'Teófilo Otoni': [-17.8594, -41.5057], // vizinha ao Vale, mas fora dos municípios usados
  Brasília: [-15.7939, -47.8828],
};

describe('Coordenadas simuladas no Vale do Jequitinhonha', () => {
  it('usa os onze municípios da mesorregião Jequitinhonha, com contornos fechados', () => {
    expect(MUNICIPIOS_JEQUITINHONHA.map((m) => m.nome)).toEqual(Object.keys(CENTROS));
    for (const municipio of MUNICIPIOS_JEQUITINHONHA) {
      const p = municipio.poligono;
      expect(municipio.uf).toBe('MG');
      expect(municipio.codigoIbge).toMatch(/^31\d{5}$/);
      expect(p.length).toBeGreaterThanOrEqual(8 * 2);
      expect(p.length % 2).toBe(0);
      expect([p[0], p[1]]).toEqual([p.at(-2), p.at(-1)]); // anel fechado
      expect(p.every((valor) => Number.isFinite(valor))).toBe(true);
    }
  });

  it.each(Object.entries(CENTROS))(
    'o contorno de %s contém o centro conhecido da cidade',
    (nome, [lat, lng]) => {
      const municipio = municipioDoValeDemo(nome)!;
      expect(pontoNoMunicipio(municipio, lat, lng)).toBe(true);
      expect(municipioDaCoordenada(lat, lng)?.nome).toBe(nome);
    },
  );

  it.each(Object.entries(FORA_DO_VALE))('%s fica fora dos municípios usados', (_nome, [lat, lng]) => {
    expect(municipioDaCoordenada(lat, lng)).toBeUndefined();
  });

  it('não usa uma caixa retangular: um ponto na caixa do município, mas fora do contorno, é rejeitado', () => {
    // Procura, na caixa de cada município, um ponto que a caixa aceitaria e o contorno recusa.
    let encontrados = 0;
    for (const municipio of MUNICIPIOS_JEQUITINHONHA) {
      const lngs = municipio.poligono.filter((_, i) => i % 2 === 0);
      const lats = municipio.poligono.filter((_, i) => i % 2 === 1);
      const [minLng, maxLng, minLat, maxLat] = [
        Math.min(...lngs),
        Math.max(...lngs),
        Math.min(...lats),
        Math.max(...lats),
      ];
      for (const [lat, lng] of [
        [minLat + 0.0001, minLng + 0.0001],
        [minLat + 0.0001, maxLng - 0.0001],
        [maxLat - 0.0001, minLng + 0.0001],
        [maxLat - 0.0001, maxLng - 0.0001],
      ])
        if (!pontoNoMunicipio(municipio, lat, lng)) encontrados++;
    }
    expect(encontrados).toBeGreaterThan(0);
  });

  describe('sorteio por usina', () => {
    it('é determinístico: a mesma chave dá sempre o mesmo ponto', () => {
      const almenara = municipioDoValeDemo('Almenara')!;
      expect(coordenadasDemo('semente:3', almenara)).toEqual(coordenadasDemo('semente:3', almenara));
      expect(coordenadasDemo('semente:3', almenara)).not.toEqual(coordenadasDemo('semente:4', almenara));
    });

    it('todos os pontos ficam dentro do município certo, com folga da divisa, e quase nunca se repetem', () => {
      const vistos = new Set<string>();
      for (const municipio of MUNICIPIOS_JEQUITINHONHA)
        for (let i = 0; i < 150; i++) {
          const ponto = coordenadasDemo(`teste:${municipio.nome}:${i}`, municipio);
          expect(pontoNoMunicipio(municipio, ponto.latitude, ponto.longitude)).toBe(true);
          expect(distanciaAoLimiteKm(municipio, ponto.latitude, ponto.longitude)).toBeGreaterThanOrEqual(
            MARGEM_MINIMA_KM,
          );
          expect(municipioDaCoordenada(ponto.latitude, ponto.longitude)?.nome).toBe(municipio.nome);
          // Latitude e longitude do Vale, em decimais com 5 casas.
          expect(ponto.latitude).toBeLessThan(-15.5);
          expect(ponto.latitude).toBeGreaterThan(-18);
          expect(ponto.longitude).toBeLessThan(-40);
          expect(ponto.longitude).toBeGreaterThan(-43);
          expect(Number(ponto.latitude.toFixed(5))).toBe(ponto.latitude);
          vistos.add(`${ponto.latitude},${ponto.longitude}`);
        }
      expect(vistos.size).toBe(MUNICIPIOS_JEQUITINHONHA.length * 150);
    });
  });

  it('semAcento normaliza nomes para comparar municípios', () => {
    expect(semAcento(' ARAÇUAÍ ')).toBe('aracuai');
    expect(municipioDoValeDemo('aracuai')?.nome).toBe('Araçuaí');
    expect(municipioDoValeDemo('Havai do Jacinto')).toBeUndefined();
  });
});

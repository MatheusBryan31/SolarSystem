import { semAcento } from '../../common/texto';
import { MUNICIPIOS_JEQUITINHONHA, type MunicipioDemo } from './demo-geo-dados';
import { arredondar, numeroDaChave } from './demo-solar';

/*
 * COORDENADAS SIMULADAS das usinas de demonstração, no Vale do Jequitinhonha (MG).
 *
 * São posições FICTÍCIAS, mas plausíveis: o ponto é sempre sorteado DENTRO do limite oficial
 * do município (IBGE), com folga em relação à divisa, e nunca numa caixa retangular aproximada.
 * O sorteio é determinístico: a mesma chave gera sempre o mesmo ponto, em qualquer reinício.
 * Nenhuma dessas coordenadas representa a localização real de uma instalação.
 */

// Reexportado: já era importado daqui.
export { semAcento };

export interface PontoGeografico {
  latitude: number;
  longitude: number;
}

// Distância mínima, em km, entre o ponto sorteado e a divisa do município.
export const MARGEM_MINIMA_KM = 1.5;
const KM_POR_GRAU = 111.32;
const TENTATIVAS = 2000;

export const municipioDoValeDemo = (nome: string) =>
  MUNICIPIOS_JEQUITINHONHA.find((municipio) => semAcento(municipio.nome) === semAcento(nome));

interface Caixa {
  minLng: number;
  maxLng: number;
  minLat: number;
  maxLat: number;
}
const caixas = new WeakMap<MunicipioDemo, Caixa>();
function caixaDe(municipio: MunicipioDemo): Caixa {
  let caixa = caixas.get(municipio);
  if (!caixa) {
    caixa = { minLng: Infinity, maxLng: -Infinity, minLat: Infinity, maxLat: -Infinity };
    for (let i = 0; i < municipio.poligono.length; i += 2) {
      caixa.minLng = Math.min(caixa.minLng, municipio.poligono[i]);
      caixa.maxLng = Math.max(caixa.maxLng, municipio.poligono[i]);
      caixa.minLat = Math.min(caixa.minLat, municipio.poligono[i + 1]);
      caixa.maxLat = Math.max(caixa.maxLat, municipio.poligono[i + 1]);
    }
    caixas.set(municipio, caixa);
  }
  return caixa;
}

// Teste do raio (par-ímpar): o ponto está dentro do contorno oficial do município?
export function pontoNoMunicipio(municipio: MunicipioDemo, latitude: number, longitude: number): boolean {
  const p = municipio.poligono;
  let dentro = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const xi = p[i],
      yi = p[i + 1],
      xj = p[j],
      yj = p[j + 1];
    if (yi > latitude !== yj > latitude && longitude < ((xj - xi) * (latitude - yi)) / (yj - yi) + xi)
      dentro = !dentro;
  }
  return dentro;
}

// Menor distância (km) do ponto até a divisa. Plano local: suficiente para dezenas de km.
export function distanciaAoLimiteKm(municipio: MunicipioDemo, latitude: number, longitude: number): number {
  const p = municipio.poligono;
  const escalaLng = Math.cos((latitude * Math.PI) / 180) * KM_POR_GRAU;
  let menor = Infinity;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const ax = (p[j] - longitude) * escalaLng,
      ay = (p[j + 1] - latitude) * KM_POR_GRAU;
    const bx = (p[i] - longitude) * escalaLng,
      by = (p[i + 1] - latitude) * KM_POR_GRAU;
    const dx = bx - ax,
      dy = by - ay;
    const comprimento = dx * dx + dy * dy;
    const t = comprimento === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / comprimento));
    menor = Math.min(menor, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return menor;
}

const arredondarPonto = (latitude: number, longitude: number): PontoGeografico => ({
  latitude: arredondar(latitude, 5),
  longitude: arredondar(longitude, 5),
});

// Ponto sorteado (de forma determinística) dentro do município, longe da divisa.
export function coordenadasDemo(chave: string, municipio: MunicipioDemo): PontoGeografico {
  const caixa = caixaDe(municipio);
  const valido = (ponto: PontoGeografico) =>
    pontoNoMunicipio(municipio, ponto.latitude, ponto.longitude) &&
    distanciaAoLimiteKm(municipio, ponto.latitude, ponto.longitude) >= MARGEM_MINIMA_KM;
  for (let tentativa = 0; tentativa < TENTATIVAS; tentativa++) {
    const ponto = arredondarPonto(
      caixa.minLat + numeroDaChave(`${chave}:geo:${tentativa}:lat`) * (caixa.maxLat - caixa.minLat),
      caixa.minLng + numeroDaChave(`${chave}:geo:${tentativa}:lng`) * (caixa.maxLng - caixa.minLng),
    );
    if (valido(ponto)) return ponto;
  }
  // Muito improvável: varre uma grade e fica com o ponto mais afastado da divisa.
  let melhor: PontoGeografico | null = null;
  let folga = -Infinity;
  for (let y = 1; y < 60; y++)
    for (let x = 1; x < 60; x++) {
      const ponto = arredondarPonto(
        caixa.minLat + ((caixa.maxLat - caixa.minLat) * y) / 60,
        caixa.minLng + ((caixa.maxLng - caixa.minLng) * x) / 60,
      );
      if (!pontoNoMunicipio(municipio, ponto.latitude, ponto.longitude)) continue;
      const distancia = distanciaAoLimiteKm(municipio, ponto.latitude, ponto.longitude);
      if (distancia > folga) {
        folga = distancia;
        melhor = ponto;
      }
    }
  if (!melhor) throw new Error(`Não foi possível sortear um ponto dentro de ${municipio.nome}`);
  return melhor;
}

// A coordenada está dentro de algum dos municípios do Vale usados na demonstração?
export function municipioDaCoordenada(latitude: number, longitude: number): MunicipioDemo | undefined {
  return MUNICIPIOS_JEQUITINHONHA.find((municipio) => {
    const caixa = caixaDe(municipio);
    return (
      latitude >= caixa.minLat &&
      latitude <= caixa.maxLat &&
      longitude >= caixa.minLng &&
      longitude <= caixa.maxLng &&
      pontoNoMunicipio(municipio, latitude, longitude)
    );
  });
}

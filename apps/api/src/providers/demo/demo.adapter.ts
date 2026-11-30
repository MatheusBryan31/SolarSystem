import type { HealthStatus } from '@prisma/client';
import {
  ErroDaPlataforma,
  type Credenciais,
  type DefinicaoPlataforma,
  type ProviderAdapter,
  type UsinaLida,
} from '../provider.types';
import { coordenadasDemo } from './demo-geo';
import { MUNICIPIOS_JEQUITINHONHA } from './demo-geo-dados';
import { FUSO, MODO_USINAS_MANUAIS, NASCER, POR, arredondar, horaLocal, numeroDaChave } from './demo-solar';

// Mantido para quem já importava daqui.
export { horaLocal };

/*
 * UM ADAPTADOR: a plataforma de DEMONSTRAÇÃO.
 * Gera usinas simuladas com uma curva solar realista. Serve para desenvolver e apresentar
 * o sistema sem depender de credenciais reais de nenhum fabricante.
 *
 * As usinas simuladas ficam em municípios do Vale do Jequitinhonha (MG), com latitude e
 * longitude FICTÍCIAS sorteadas dentro do contorno oficial do município (ver demo-geo.ts).
 * Os pontos são determinísticos: a mesma semente gera sempre as mesmas posições.
 */

const NOMES = [
  'Residência Almeida',
  'Padaria Pão Dourado',
  'Fazenda Boa Esperança',
  'Supermercado Bom Preço',
  'Clínica Vida',
  'Sítio Três Irmãos',
];

export class DemoAdapter implements ProviderAdapter {
  readonly definicao: DefinicaoPlataforma = {
    tipo: 'DEMO',
    nome: 'Demonstração',
    descricao: 'Usinas simuladas com curva solar realista, sem precisar de credenciais reais.',
    campos: [
      {
        chave: 'quantidade',
        rotulo: 'Quantidade de usinas',
        tipo: 'number',
        obrigatorio: true,
        ajuda: '1 a 30',
      },
      {
        chave: 'semente',
        rotulo: 'Semente',
        tipo: 'text',
        obrigatorio: false,
        ajuda: 'Mude para variar as características da simulação',
      },
    ],
  };

  // Os métodos são async porque adaptadores REAIS fazem chamadas HTTP (demoram).
  // O de demonstração não espera nada (não tem await), mas mantém o contrato: um erro aqui
  // vira uma Promise REJEITADA, igual aconteceria num adaptador real.
  // eslint-disable-next-line @typescript-eslint/require-await
  async testarConexao(credenciais: Credenciais) {
    return { usinasEncontradas: this.quantidade(credenciais) };
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async listarUsinas(credenciais: Credenciais, agora: Date): Promise<UsinaLida[]> {
    // A integração das usinas cadastradas à mão não inventa usinas: quem lê as usinas
    // vinculadas é o serviço de demonstração (ver DemoPlantsService).
    if (credenciais.modo === MODO_USINAS_MANUAIS) return [];
    const semente = credenciais.semente?.trim() || 'solarsystem';
    const hora = horaLocal(agora, FUSO);
    // Ângulo do sol no céu: 0 no nascer, PI no pôr (fora desse intervalo, travado nas pontas)
    const angulo = (Math.PI * (Math.min(Math.max(hora, NASCER), POR) - NASCER)) / (POR - NASCER);
    const temSol = hora > NASCER && hora < POR;

    return Array.from({ length: this.quantidade(credenciais) }, (_, i): UsinaLida => {
      const chave = `${semente}:${i}`;
      const municipio =
        MUNICIPIOS_JEQUITINHONHA[
          Math.floor(numeroDaChave(`${chave}:cidade`) * MUNICIPIOS_JEQUITINHONHA.length)
        ];
      const { nome: cidade, uf: estado } = municipio;
      const { latitude, longitude } = coordenadasDemo(chave, municipio);
      const capacidadeKwp = arredondar(5 + numeroDaChave(`${chave}:kwp`) * 145, 2); // 5 a 150 kWp
      const picoKw = capacidadeKwp * 0.8; // perdas reais: calor, sujeira, cabos, inversor

      // Alguns cenários fixos, para termos o que mostrar nos alertas (aula 14)
      const status: HealthStatus = i === 2 ? 'OFFLINE' : i === 4 ? 'FAULT' : 'ONLINE';

      // Potência agora: um "morro" (seno) entre o nascer e o pôr do sol
      const potenciaKw = status === 'ONLINE' && temSol ? picoKw * Math.sin(angulo) : 0;
      // Energia hoje = área sob a curva até agora (integral do seno)
      const energiaHojeKwh =
        status === 'OFFLINE' ? 0 : ((picoKw * (POR - NASCER)) / Math.PI) * (1 - Math.cos(angulo));
      const diasDeUso = 200 + Math.floor(numeroDaChave(`${chave}:idade`) * 1000);

      return {
        externalId: `DEMO2-${String(i + 1).padStart(3, '0')}`,
        name: `${NOMES[i % NOMES.length]} (${cidade})`,
        capacityKwp: capacidadeKwp,
        city: cidade,
        state: estado,
        latitude,
        longitude,
        status,
        currentPowerKw: arredondar(potenciaKw, 3),
        todayEnergyKwh: arredondar(energiaHojeKwh, 2),
        totalEnergyKwh: arredondar(picoKw * 4.5 * diasDeUso + energiaHojeKwh, 1),
        // A usina offline "parou de falar" há 3 horas
        lastDataAt: status === 'OFFLINE' ? new Date(agora.getTime() - 3 * 3_600_000) : agora,
      };
    });
  }

  private quantidade(credenciais: Credenciais): number {
    const n = Number(credenciais.quantidade ?? 6);
    if (!Number.isInteger(n) || n < 1 || n > 30) {
      throw new ErroDaPlataforma('A quantidade de usinas deve ser um número inteiro de 1 a 30');
    }
    return n;
  }
}

import { DIAS_DE_HISTORICO, intervalosDemo, leituraDemo, horaLocal } from './demo-solar';

// 15h UTC = 12h em Brasília (sol a pino); 03h UTC = 00h em Brasília (noite)
const MEIO_DIA = new Date('2026-11-20T15:00:00Z');
const MEIA_NOITE = new Date('2026-11-20T03:00:00Z');
const AGORA = new Date('2026-11-29T21:07:13.123Z'); // 18h07 em Brasília, já sem sol

describe('Gerador solar da demonstração', () => {
  it('é determinístico: mesma semente, capacidade e instante, mesma leitura', () => {
    expect(leituraDemo('s', 20, MEIO_DIA)).toEqual(leituraDemo('s', 20, MEIO_DIA));
    expect(leituraDemo('s', 20, MEIO_DIA)).not.toEqual(leituraDemo('outra', 20, MEIO_DIA));
  });

  it('gera potência ao meio-dia proporcional à capacidade e nada à noite', () => {
    const dia = leituraDemo('s', 20, MEIO_DIA);
    expect(dia.potenciaKw).toBeGreaterThan(0);
    expect(dia.potenciaKw).toBeLessThanOrEqual(20 * 0.8);
    expect(leituraDemo('s', 40, MEIO_DIA).potenciaKw).toBeCloseTo(dia.potenciaKw * 2, 2);
    expect(leituraDemo('s', 20, MEIA_NOITE).potenciaKw).toBe(0);
  });

  it('a energia total nunca diminui ao longo dos dias', () => {
    let anterior = -1;
    for (let dia = 0; dia < 40; dia++) {
      const instante = new Date(MEIO_DIA.getTime() + dia * 86_400_000);
      const total = leituraDemo('s', 20, instante).energiaTotalKwh;
      expect(total).toBeGreaterThan(anterior);
      anterior = total;
    }
  });

  describe('intervalos de 15 minutos', () => {
    const desde = new Date(AGORA.getTime() - DIAS_DE_HISTORICO * 86_400_000);
    const intervalos = intervalosDemo('s', 20, desde, AGORA);

    it('cobrem os 30 dias, só com sol, sem passar de agora', () => {
      expect(intervalos.length).toBeGreaterThan(DIAS_DE_HISTORICO * 40);
      expect(intervalos.length).toBeLessThanOrEqual((DIAS_DE_HISTORICO + 1) * 48);
      for (const item of intervalos) {
        expect(item.measuredAt.getTime()).toBeLessThan(AGORA.getTime());
        expect(item.measuredAt.getTime()).toBeGreaterThan(desde.getTime());
        expect(item.measuredAt.getTime() - item.periodStartAt.getTime()).toBe(15 * 60_000);
        expect(horaLocal(item.measuredAt)).toBeGreaterThan(6);
        expect(horaLocal(item.periodStartAt)).toBeLessThan(18);
        expect(item.periodEnergyKwh).toBeGreaterThanOrEqual(0);
      }
    });

    it('nunca se sobrepõem e têm instantes únicos', () => {
      const fins = intervalos.map((item) => item.measuredAt.getTime());
      expect(new Set(fins).size).toBe(fins.length);
      for (let i = 1; i < intervalos.length; i++)
        expect(intervalos[i].periodStartAt.getTime()).toBeGreaterThanOrEqual(
          intervalos[i - 1].measuredAt.getTime(),
        );
    });

    it('a soma dos intervalos de um dia completo é a energia do dia', () => {
      // Dia 25/11 (Brasília): 09h UTC a 21h UTC cobre 06h–18h.
      const dia = intervalos.filter(
        (item) =>
          item.measuredAt >= new Date('2026-11-25T09:00:01Z') &&
          item.measuredAt <= new Date('2026-11-25T21:00:00Z'),
      );
      expect(dia).toHaveLength(48);
      const soma = dia.reduce((total, item) => total + item.periodEnergyKwh, 0);
      const energiaDoDia = leituraDemo('s', 20, new Date('2026-11-25T21:00:00Z')).energiaHojeKwh;
      expect(soma).toBeCloseTo(energiaDoDia, 1);
    });

    it('é idempotente e encaixa com a leitura ao vivo', () => {
      expect(intervalosDemo('s', 20, desde, AGORA)).toEqual(intervalos);
      // Gerar em duas etapas dá exatamente os mesmos intervalos que gerar de uma vez.
      const meio = new Date(AGORA.getTime() - 10 * 86_400_000);
      const emDuasEtapas = [...intervalosDemo('s', 20, desde, meio), ...intervalosDemo('s', 20, meio, AGORA)];
      expect(emDuasEtapas.map((item) => item.measuredAt.getTime())).toEqual(
        intervalos.map((item) => item.measuredAt.getTime()),
      );
    });
  });
});

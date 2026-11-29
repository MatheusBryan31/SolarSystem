/*
 * O GERADOR SOLAR da plataforma de DEMONSTRAÇÃO.
 * Funções puras e determinísticas: o mesmo (semente, capacidade, instante) sempre produz a
 * mesma leitura. Por isso o histórico gerado no passado e as leituras "ao vivo" de hoje se
 * encaixam, sem guardar nenhum estado no banco.
 *
 * Modelo: potência = pico × fator do dia × seno entre o nascer e o pôr do sol. O fator do
 * dia (0,55 a 1,00) imita dias nublados. A energia é a integral exata dessa curva, então a
 * soma dos intervalos de 15 minutos é igual à energia do dia.
 */

export const FUSO = 'America/Sao_Paulo';
export const NASCER = 6; // hora em que a geração começa
export const POR = 18; // hora em que termina
// Marca, nas credenciais, a integração de demonstração que alimenta usinas cadastradas à mão.
export const MODO_USINAS_MANUAIS = 'usinas-manuais';
export const PASSO_MINUTOS = 15;
export const DIAS_DE_HISTORICO = 30;

const PERDAS = 0.8; // perdas reais: calor, sujeira, cabos, inversor
const MS_PASSO = PASSO_MINUTOS * 60_000;
const MS_DIA = 86_400_000;
const INICIO_ACUMULADO = Date.UTC(2025, 0, 1); // o acumulado total começa a somar neste dia

export const arredondar = (n: number, casas: number) => Math.round(n * 10 ** casas) / 10 ** casas;

// Número "aleatório" entre 0 e 1, mas DETERMINÍSTICO: a mesma chave sempre gera o mesmo número.
export function numeroDaChave(chave: string): number {
  let h = 2166136261; // algoritmo de hash FNV-1a
  for (const letra of chave) {
    h ^= letra.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

const formatadoresDeHora = new Map<string, Intl.DateTimeFormat>();
// Hora local (ex.: 13.5 = 13h30) no fuso informado, independente do fuso do servidor
export function horaLocal(data: Date, fuso: string = FUSO): number {
  let formatador = formatadoresDeHora.get(fuso);
  if (!formatador) {
    formatador = new Intl.DateTimeFormat('en-GB', {
      timeZone: fuso,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    formatadoresDeHora.set(fuso, formatador);
  }
  const partes = formatador.formatToParts(data);
  const valor = (tipo: string) => Number(partes.find((p) => p.type === tipo)?.value ?? 0);
  return valor('hour') + valor('minute') / 60;
}

const formatadorDeDia = new Intl.DateTimeFormat('en-CA', {
  timeZone: FUSO,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
// Número do dia (local) desde o início do acumulado
function indiceDoDia(data: Date): number {
  const [ano, mes, dia] = formatadorDeDia.format(data).split('-').map(Number);
  return Math.max(0, Math.round((Date.UTC(ano, mes - 1, dia) - INICIO_ACUMULADO) / MS_DIA));
}

const fatorDoDia = (semente: string, indice: number) =>
  0.55 + 0.45 * numeroDaChave(`${semente}:dia:${indice}`);
const energiaDoDiaCompleto = (pico: number, fator: number) => (pico * fator * (POR - NASCER) * 2) / Math.PI;

// Energia produzida no dia até a hora local `hora` (integral do seno)
function energiaDoDiaAte(pico: number, fator: number, hora: number): number {
  const h = Math.min(Math.max(hora, NASCER), POR);
  const angulo = (Math.PI * (h - NASCER)) / (POR - NASCER);
  return pico * fator * ((POR - NASCER) / Math.PI) * (1 - Math.cos(angulo));
}

// acumulado[i] = energia produzida em todos os dias anteriores ao dia i. Cresce sob demanda.
const acumulados = new Map<string, number[]>();
function acumuladoAntesDoDia(semente: string, pico: number, indice: number): number {
  const chave = `${semente}|${pico}`;
  let lista = acumulados.get(chave);
  if (!lista) {
    lista = [0];
    acumulados.set(chave, lista);
  }
  while (lista.length <= indice) {
    const dia = lista.length - 1;
    lista.push(lista[dia] + energiaDoDiaCompleto(pico, fatorDoDia(semente, dia)));
  }
  return lista[indice];
}

export interface LeituraDemo {
  potenciaKw: number;
  energiaHojeKwh: number;
  energiaTotalKwh: number;
}

// A leitura da usina num instante. `capacidadeKwp` é a potência instalada da usina.
export function leituraDemo(semente: string, capacidadeKwp: number, instante: Date): LeituraDemo {
  const pico = capacidadeKwp * PERDAS;
  const indice = indiceDoDia(instante);
  const fator = fatorDoDia(semente, indice);
  const hora = horaLocal(instante);
  const temSol = hora > NASCER && hora < POR;
  const angulo = (Math.PI * (Math.min(Math.max(hora, NASCER), POR) - NASCER)) / (POR - NASCER);
  const energiaHoje = energiaDoDiaAte(pico, fator, hora);
  const diasDeUso = 200 + Math.floor(numeroDaChave(`${semente}:idade`) * 1000);
  return {
    potenciaKw: arredondar(temSol ? pico * fator * Math.sin(angulo) : 0, 3),
    energiaHojeKwh: arredondar(energiaHoje, 2),
    energiaTotalKwh: arredondar(
      pico * 4.5 * diasDeUso + acumuladoAntesDoDia(semente, pico, indice) + energiaHoje,
      3,
    ),
  };
}

export interface IntervaloDemo {
  measuredAt: Date;
  periodStartAt: Date;
  powerKw: number;
  totalEnergyKwh: number;
  periodEnergyKwh: number;
}

/*
 * Intervalos de 15 minutos, alinhados ao relógio, que terminam depois de `desde` e antes de
 * `ate` (os dois extremos excluídos). Só existem intervalos com sol: à noite não há leitura.
 * Os intervalos nunca se sobrepõem, como exige a soma de energia dos relatórios.
 */
export function intervalosDemo(
  semente: string,
  capacidadeKwp: number,
  desde: Date,
  ate: Date,
): IntervaloDemo[] {
  const resultado: IntervaloDemo[] = [];
  for (
    let fim = Math.floor(desde.getTime() / MS_PASSO) * MS_PASSO + MS_PASSO;
    fim < ate.getTime();
    fim += MS_PASSO
  ) {
    const measuredAt = new Date(fim);
    const periodStartAt = new Date(fim - MS_PASSO);
    if (!(horaLocal(measuredAt) > NASCER && horaLocal(periodStartAt) < POR)) continue;
    // Um intervalo que termina à meia-noite (hora 0) não tem sol: já descartado acima.
    const depois = leituraDemo(semente, capacidadeKwp, measuredAt);
    const antes = leituraDemo(semente, capacidadeKwp, periodStartAt);
    resultado.push({
      measuredAt,
      periodStartAt,
      powerKw: depois.potenciaKw,
      totalEnergyKwh: depois.energiaTotalKwh,
      periodEnergyKwh: arredondar(Math.max(0, depois.energiaTotalKwh - antes.energiaTotalKwh), 4),
    });
  }
  return resultado;
}

import { z } from 'zod';
import { semAcento } from '../common/texto';

/*
 * CONSULTA DE CEP. Serviço: ViaCEP (https://viacep.com.br), base de endereços brasileiros.
 *
 * Por que o back-end consulta: o navegador nunca é a fonte da verdade. A API valida o CEP de
 * novo ao criar ou alterar uma usina e o formulário usa a rota GET /cep/:cep desta API,
 * então nenhum dado do navegador é aceito como "CEP verificado".
 *
 * Três resultados possíveis, nunca misturados:
 *  - encontrado;
 *  - NAO_ENCONTRADO: o serviço respondeu e o CEP não existe;
 *  - INDISPONIVEL: não foi possível verificar (rede, tempo limite, 4xx/5xx, resposta fora do formato).
 *    Nesse caso o CEP NÃO é tratado como válido.
 */

export type CodigoErroCep = 'FORMATO' | 'NAO_ENCONTRADO' | 'INDISPONIVEL';

export class CepError extends Error {
  constructor(
    readonly codigo: CodigoErroCep,
    mensagem: string,
  ) {
    super(mensagem);
  }
}

export interface EnderecoCep {
  cep: string; // 8 dígitos
  logradouro: string | null; // CEPs únicos por cidade não têm logradouro
  bairro: string | null;
  cidade: string;
  uf: string;
}

/**
 * Só os 8 dígitos, ou null se o valor não puder ser um CEP. Sequências artificiais
 * (00000-000, 11111-111...) são rejeitadas antes de qualquer consulta.
 */
export function normalizarCep(valor: unknown): string | null {
  if (typeof valor !== 'string' || !/^\d{5}-?\d{3}$/.test(valor.trim())) return null;
  const digitos = valor.trim().replace('-', '');
  return /^(\d)\1{7}$/.test(digitos) ? null : digitos;
}

const respostaViaCep = z.object({
  cep: z.string(),
  logradouro: z.string().optional().default(''),
  bairro: z.string().optional().default(''),
  localidade: z.string().trim().min(1),
  uf: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/),
});

interface Opcoes {
  baseUrl?: string;
  fetch?: typeof fetch;
  tempoLimiteMs?: number;
  agora?: () => number;
  maximoNoCache?: number;
}

const DIA_MS = 24 * 3_600_000;
const NEGATIVO_MS = 10 * 60_000;

export class CepService {
  private readonly baseUrl: string;
  private readonly http: typeof fetch;
  private readonly tempoLimiteMs: number;
  private readonly agora: () => number;
  private readonly maximoNoCache: number;
  private readonly cache = new Map<string, { expiraEm: number; valor: EnderecoCep | null }>();
  // Consultas simultâneas do mesmo CEP compartilham uma única chamada externa.
  private readonly emAndamento = new Map<string, Promise<EnderecoCep>>();

  constructor(opcoes: Opcoes = {}) {
    this.baseUrl = (opcoes.baseUrl ?? 'https://viacep.com.br/ws').replace(/\/$/, '');
    this.http = opcoes.fetch ?? ((entrada, init) => fetch(entrada, init));
    this.tempoLimiteMs = opcoes.tempoLimiteMs ?? 3500;
    this.agora = opcoes.agora ?? Date.now;
    this.maximoNoCache = opcoes.maximoNoCache ?? 1000;
  }

  async consultar(cepInformado: unknown): Promise<EnderecoCep> {
    const cep = normalizarCep(cepInformado);
    if (!cep) throw new CepError('FORMATO', 'Informe um CEP válido, no formato 00000-000.');

    const guardado = this.cache.get(cep);
    if (guardado && guardado.expiraEm > this.agora()) {
      if (guardado.valor) return guardado.valor;
      throw new CepError('NAO_ENCONTRADO', 'CEP não encontrado.');
    }
    const pendente = this.emAndamento.get(cep);
    if (pendente) return pendente;

    const consulta = this.buscar(cep).finally(() => this.emAndamento.delete(cep));
    this.emAndamento.set(cep, consulta);
    return consulta;
  }

  private async buscar(cep: string): Promise<EnderecoCep> {
    let resposta: Response;
    try {
      resposta = await this.http(`${this.baseUrl}/${cep}/json/`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(this.tempoLimiteMs),
      });
    } catch {
      throw indisponivel(); // rede fora do ar ou tempo limite
    }
    if (!resposta.ok) throw indisponivel();
    let dados: unknown;
    try {
      dados = await resposta.json();
    } catch {
      throw indisponivel();
    }
    if (typeof dados !== 'object' || dados === null) throw indisponivel();
    const { erro } = dados as { erro?: unknown };
    if (erro === true || erro === 'true') {
      this.guardar(cep, null, NEGATIVO_MS);
      throw new CepError('NAO_ENCONTRADO', 'CEP não encontrado.');
    }
    const lido = respostaViaCep.safeParse(dados);
    // O CEP devolvido precisa ser o consultado; qualquer divergência é tratada como não verificado.
    if (!lido.success || lido.data.cep.replace(/\D/g, '') !== cep) throw indisponivel();
    const endereco: EnderecoCep = {
      cep,
      logradouro: lido.data.logradouro.trim() || null,
      bairro: lido.data.bairro.trim() || null,
      cidade: lido.data.localidade,
      uf: lido.data.uf,
    };
    this.guardar(cep, endereco, DIA_MS);
    return endereco;
  }

  private guardar(cep: string, valor: EnderecoCep | null, ttlMs: number) {
    if (this.cache.size >= this.maximoNoCache) {
      const maisAntigo = this.cache.keys().next();
      if (!maisAntigo.done) this.cache.delete(maisAntigo.value);
    }
    this.cache.delete(cep);
    this.cache.set(cep, { expiraEm: this.agora() + ttlMs, valor });
  }
}

const indisponivel = () =>
  new CepError('INDISPONIVEL', 'Não foi possível verificar o CEP agora. Tente novamente em instantes.');

/**
 * Cidade e UF informadas precisam concordar com o CEP (ignorando acentos e maiúsculas).
 * Devolve os nomes oficiais devolvidos pelo serviço, para gravar normalizado.
 */
export function conciliarComCep(
  endereco: EnderecoCep,
  informado: { city?: string | null; state?: string | null },
): { campo: 'city' | 'state'; mensagem: string }[] {
  const divergencias: { campo: 'city' | 'state'; mensagem: string }[] = [];
  if (informado.state != null && informado.state.trim().toUpperCase() !== endereco.uf)
    divergencias.push({
      campo: 'state',
      mensagem: `A UF informada não corresponde ao CEP (${endereco.cidade}/${endereco.uf}).`,
    });
  if (informado.city != null && semAcento(informado.city) !== semAcento(endereco.cidade))
    divergencias.push({
      campo: 'city',
      mensagem: `A cidade informada não corresponde ao CEP (${endereco.cidade}/${endereco.uf}).`,
    });
  return divergencias;
}

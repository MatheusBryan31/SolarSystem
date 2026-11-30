/*
 * CATÁLOGO CENTRAL DE MODELOS DE INVERSOR.
 *
 * Decisão da equipe: o gerenciamento de inversores foi simplificado. Eles são equipamentos da
 * usina (cadastrados e consultados dentro dos detalhes dela) e só podem ser de UM DOS TRÊS
 * modelos deste catálogo. A regra vale no servidor (create e edição) e o painel apenas lista
 * estas opções (GET /api/inverter-catalog), então não há lista duplicada no front-end.
 *
 * PENDÊNCIA REGISTRADA: os três modelos definitivos ainda NÃO foram informados pelos
 * desenvolvedores e não existem em nenhum arquivo ou documento do projeto. Os valores abaixo são
 * DEMONSTRATIVOS (identificados como tal) apenas para o sistema e os testes funcionarem.
 * Para oficializar: substitua as três entradas e ajuste `CATALOGO_DEFINITIVO` para true.
 * Registros antigos com outros modelos continuam existindo (o banco não os rejeita) e podem ser
 * editados sem trocar fabricante/modelo.
 */
export interface ModeloDeInversor {
  manufacturer: string;
  model: string;
}

export const CATALOGO_DEFINITIVO = false;

export const CATALOGO_DE_INVERSORES: readonly ModeloDeInversor[] = [
  { manufacturer: 'Demonstrativo', model: 'DEMO-5K' },
  { manufacturer: 'Demonstrativo', model: 'DEMO-10K' },
  { manufacturer: 'Demonstrativo', model: 'DEMO-25K' },
];

const normalizar = (valor: string) => valor.trim().toLocaleUpperCase('pt-BR');

/** Devolve a entrada do catálogo (com a grafia oficial) ou undefined se o par não pertencer a ele. */
export function modeloDoCatalogo(manufacturer: string, model: string): ModeloDeInversor | undefined {
  return CATALOGO_DE_INVERSORES.find(
    (item) =>
      normalizar(item.manufacturer) === normalizar(manufacturer) &&
      normalizar(item.model) === normalizar(model),
  );
}

export const MENSAGEM_FORA_DO_CATALOGO = 'Escolha um dos modelos de inversor do catálogo.';

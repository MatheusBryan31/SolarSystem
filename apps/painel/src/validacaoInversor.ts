// Validação de inversores no navegador. É um ESPELHO das regras do servidor (inverters.schemas.ts e
// inverter-catalog.ts), só para dar feedback imediato: quem decide é sempre a API.
export interface ModeloDoCatalogo {
  manufacturer: string;
  model: string;
}

export const chaveDoModelo = (m: ModeloDoCatalogo) => `${m.manufacturer}|${m.model}`;
export const rotuloDoModelo = (m: ModeloDoCatalogo) => `${m.manufacturer} · ${m.model}`;

export function modeloValido(chave: string, catalogo: ModeloDoCatalogo[]): boolean {
  return catalogo.some((m) => chaveDoModelo(m) === chave);
}

// Série: ASCII imprimível, de 1 a 160 caracteres (mesma regra do servidor).
export function validarSerie(serie: string): string | null {
  const texto = serie.trim();
  if (!texto) return 'Informe o número de série.';
  if (texto.length > 160) return 'O número de série aceita no máximo 160 caracteres.';
  if (!/^[\x20-\x7E]+$/.test(texto))
    return 'Use apenas letras, números e pontuação comum no número de série.';
  return null;
}

/**
 * Valida um inversor a cadastrar. `permitirForaDoCatalogo` serve só para editar um registro antigo cujo
 * modelo já existia (o servidor também aceita, desde que fabricante/modelo não mudem).
 */
export function validarInversor(
  modelo: string,
  serie: string,
  catalogo: ModeloDoCatalogo[],
  permitirForaDoCatalogo = false,
): { modelo?: string; serie?: string } {
  const erros: { modelo?: string; serie?: string } = {};
  if (!modelo) erros.modelo = 'Escolha um dos modelos do catálogo.';
  else if (!permitirForaDoCatalogo && !modeloValido(modelo, catalogo))
    erros.modelo = 'Escolha um dos modelos do catálogo.';
  const erroDaSerie = validarSerie(serie);
  if (erroDaSerie) erros.serie = erroDaSerie;
  return erros;
}

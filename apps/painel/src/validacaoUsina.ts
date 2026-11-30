/*
 * VALIDAÇÃO DO CADASTRO DE USINA (lado do navegador).
 *
 * Funções puras, sem React: espelham as regras da API para o formulário apontar o campo exato
 * ANTES de enviar. A API repete todas elas (e consulta o CEP de novo): o navegador nunca é a
 * fonte da verdade. As mensagens são as mesmas da API.
 */

export const UFS_VALIDAS = [
  ...'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '),
];

export interface EnderecoCep {
  cep: string; // 8 dígitos
  logradouro: string | null;
  bairro: string | null;
  cidade: string;
  uf: string;
}

export type FaseCep = 'ocioso' | 'consultando' | 'ok' | 'inexistente' | 'indisponivel' | 'invalido';
export interface ConsultaCep {
  cep: string; // os 8 dígitos a que esta consulta se refere
  fase: FaseCep;
  endereco?: EnderecoCep;
  mensagem?: string;
}
export const SEM_CONSULTA: ConsultaCep = { cep: '', fase: 'ocioso' };

// ===== Tipo de instalação =====
// Novos cadastros: só Telhado e Solo. Os demais valores continuam existindo em registros antigos.
export const TIPOS_DE_INSTALACAO: { valor: string; rotulo: string }[] = [
  { valor: 'ROOFTOP', rotulo: 'Telhado' },
  { valor: 'GROUND', rotulo: 'Solo' },
];
export const TIPOS_DESCONTINUADOS: Record<string, string> = {
  HYBRID: 'Híbrida',
  CARPORT: 'Carport',
  FLOATING: 'Flutuante',
  OTHER: 'Outro',
};

// ===== CEP =====
export const cepSomenteDigitos = (texto: string) => texto.replace(/\D/g, '').slice(0, 8);

// 39900000 -> 39900-000. Digitar só números, o hífen aparece sozinho, e apagar funciona normalmente.
export function mascararCep(texto: string) {
  const digitos = cepSomenteDigitos(texto);
  return digitos.length > 5 ? `${digitos.slice(0, 5)}-${digitos.slice(5)}` : digitos;
}

// Sequências artificiais (00000-000, 11111-111...) nem chegam a ser consultadas.
export const cepRepetido = (digitos: string) => /^(\d)\1{7}$/.test(digitos);

export const semAcento = (texto: string) =>
  texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .trim()
    .toLowerCase();

// ===== Campos =====
export const CAMPOS_OBRIGATORIOS = [
  'name',
  'capacityKwp',
  'installationType',
  'postalCode',
  'street',
  'city',
  'state',
  'latitude',
  'longitude',
] as const;
export const ROTULO_DO_CAMPO: Record<(typeof CAMPOS_OBRIGATORIOS)[number], string> = {
  name: 'nome da usina',
  capacityKwp: 'potência instalada',
  installationType: 'tipo de instalação',
  postalCode: 'CEP',
  street: 'logradouro',
  city: 'cidade',
  state: 'UF',
  latitude: 'latitude',
  longitude: 'longitude',
};

// Número digitado, ou null se vazio ou inválido (NaN, Infinity...). Aceita vírgula decimal.
export function numeroDoCampo(texto: string | undefined): number | null {
  const limpo = (texto ?? '').trim().replace(',', '.');
  if (limpo === '') return null;
  const numero = Number(limpo);
  return Number.isFinite(numero) ? numero : null;
}

const vazio = (valor: string | undefined) => (valor ?? '').trim() === '';

interface Entrada {
  valores: Record<string, string>;
  original: Record<string, string>; // valores ao abrir o formulário (vazio na criação)
  nova: boolean;
  cliente: string;
  consulta: ConsultaCep;
}

/*
 * Erros por campo (chave = nome do campo na API).
 *  - Criação: todos os obrigatórios.
 *  - Edição: só os campos que MUDARAM, e nenhum campo obrigatório pode ser esvaziado. Registros
 *    antigos e incompletos continuam editáveis sem preencher tudo de uma vez.
 */
export function validarCampos({ valores, original, nova, cliente, consulta }: Entrada) {
  const erros: Record<string, string> = {};
  const mudou = (campo: string) => nova || (valores[campo] ?? '') !== (original[campo] ?? '');
  const obrigatorio = (campo: string, mensagem: string) => {
    if (mudou(campo) && vazio(valores[campo])) erros[campo] = mensagem;
    return mudou(campo) && !vazio(valores[campo]);
  };

  if (nova && !cliente) erros.clientId = 'Selecione um cliente responsável';

  if (obrigatorio('name', 'Informe o nome da usina') && valores.name.trim().length < 2)
    erros.name = 'Informe o nome da usina (mínimo de 2 caracteres)';

  if (obrigatorio('capacityKwp', 'Informe a potência instalada (kWp)')) {
    const potencia = numeroDoCampo(valores.capacityKwp);
    if (potencia === null) erros.capacityKwp = 'Informe uma potência instalada válida';
    else if (potencia <= 0) erros.capacityKwp = 'A potência instalada deve ser maior que zero';
  }

  obrigatorio('installationType', 'Selecione o tipo de instalação');
  // Um tipo descontinuado só é aceito se for o que a usina já tem (não mudou).
  if (mudou('installationType') && valores.installationType in TIPOS_DESCONTINUADOS)
    erros.installationType = 'Tipo de instalação descontinuado. Escolha Telhado ou Solo.';
  obrigatorio('street', 'Informe o logradouro');
  obrigatorio('city', 'Informe a cidade');

  if (obrigatorio('state', 'Informe a UF') && !UFS_VALIDAS.includes(valores.state.trim().toUpperCase()))
    erros.state = 'UF inválida';

  // CEP: formato, existência (consulta) e coerência com cidade e UF.
  const digitos = cepSomenteDigitos(valores.postalCode ?? '');
  if (mudou('postalCode')) {
    if (vazio(valores.postalCode)) erros.postalCode = 'Informe o CEP';
    else if (digitos.length !== 8 || cepRepetido(digitos))
      erros.postalCode = 'CEP inválido. Use o formato 00000-000.';
    else if (consulta.cep !== digitos || consulta.fase === 'ocioso' || consulta.fase === 'consultando')
      erros.postalCode = 'Aguarde a verificação do CEP';
    else if (consulta.fase === 'inexistente')
      erros.postalCode = 'CEP não encontrado. Confira o número digitado.';
    else if (consulta.fase === 'invalido') erros.postalCode = 'CEP inválido. Use o formato 00000-000.';
    else if (consulta.fase === 'indisponivel')
      erros.postalCode = 'Não foi possível verificar o CEP agora. Tente novamente em instantes.';
  }
  const verificado =
    consulta.fase === 'ok' && consulta.endereco && consulta.cep === digitos ? consulta.endereco : null;
  if (verificado && (nova || mudou('postalCode') || mudou('city') || mudou('state'))) {
    if (!erros.state && !vazio(valores.state) && valores.state.trim().toUpperCase() !== verificado.uf)
      erros.state = `A UF informada não corresponde ao CEP (${verificado.cidade}/${verificado.uf}).`;
    if (!erros.city && !vazio(valores.city) && semAcento(valores.city) !== semAcento(verificado.cidade))
      erros.city = `A cidade informada não corresponde ao CEP (${verificado.cidade}/${verificado.uf}).`;
  }

  // Coordenadas: o par completo, em graus decimais, e nunca 0, 0.
  const mexeuNasCoordenadas = mudou('latitude') || mudou('longitude');
  if (mexeuNasCoordenadas) {
    const latitude = numeroDoCampo(valores.latitude);
    const longitude = numeroDoCampo(valores.longitude);
    if (vazio(valores.latitude)) erros.latitude = 'Informe a latitude';
    else if (latitude === null) erros.latitude = 'Informe uma latitude válida';
    else if (latitude < -90 || latitude > 90) erros.latitude = 'A latitude deve estar entre -90 e 90';
    if (vazio(valores.longitude)) erros.longitude = 'Informe a longitude';
    else if (longitude === null) erros.longitude = 'Informe uma longitude válida';
    else if (longitude < -180 || longitude > 180) erros.longitude = 'A longitude deve estar entre -180 e 180';
    if (!erros.latitude && !erros.longitude && latitude === 0 && longitude === 0)
      erros.latitude = 'As coordenadas 0, 0 não são aceitas como localização da usina';
  }
  return erros;
}

// Campos obrigatórios que um cadastro existente ainda não tem (registros antigos incompletos).
export function camposFaltantes(registro: Record<string, unknown> | null | undefined) {
  if (!registro) return [];
  return CAMPOS_OBRIGATORIOS.filter((campo) => {
    const valor = registro[campo];
    return valor === null || valor === undefined || String(valor).trim() === '';
  }).map((campo) => ROTULO_DO_CAMPO[campo]);
}

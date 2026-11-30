const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// Funções puras do navegador (sem React). O Node executa o .ts removendo os tipos.
let v;
before(async () => {
  v = await import(pathToFileURL(path.resolve(__dirname, '../src/validacaoUsina.ts')).href);
});

const almenara = { cep: '39900000', logradouro: null, bairro: null, cidade: 'Almenara', uf: 'MG' };
const consultaOk = { cep: '39900000', fase: 'ok', endereco: almenara };
const valido = {
  name: 'Usina Solar',
  capacityKwp: '25',
  installationType: 'ROOFTOP',
  postalCode: '39900-000',
  street: 'Rua Solar',
  city: 'Almenara',
  state: 'MG',
  latitude: '-16.18',
  longitude: '-40.69',
};
const criar = (valores = {}, consulta = consultaOk, cliente = 'c1') =>
  v.validarCampos({ valores: { ...valido, ...valores }, original: {}, nova: true, cliente, consulta });

test('máscara do CEP: só dígitos, hífen automático e no máximo 8 dígitos', () => {
  assert.equal(v.mascararCep(''), '');
  assert.equal(v.mascararCep('3'), '3');
  assert.equal(v.mascararCep('39900'), '39900'); // sem hífen até o sexto dígito
  assert.equal(v.mascararCep('399000'), '39900-0');
  assert.equal(v.mascararCep('39900000'), '39900-000');
  assert.equal(v.mascararCep('39900-000'), '39900-000');
  assert.equal(v.mascararCep('abc39900x000999'), '39900-000'); // letras ignoradas, limite de 8
  assert.equal(v.mascararCep(' 01.001-000 '), '01001-000');
  // Apagar e corrigir: a máscara de um valor parcial continua coerente.
  assert.equal(v.mascararCep('39900-00'), '39900-00');
  assert.equal(v.mascararCep('39900-'), '39900');
});

test('CEPs artificiais são reconhecidos', () => {
  for (const cep of ['00000000', '11111111', '99999999']) assert.equal(v.cepRepetido(cep), true);
  for (const cep of ['39900000', '12345678', '01001000']) assert.equal(v.cepRepetido(cep), false);
});

test('numeroDoCampo aceita vírgula decimal e rejeita vazio e valores não finitos', () => {
  assert.equal(v.numeroDoCampo('-16.18'), -16.18);
  assert.equal(v.numeroDoCampo('-16,18'), -16.18);
  assert.equal(v.numeroDoCampo(' 25 '), 25);
  for (const t of ['', '  ', 'abc', 'Infinity', 'NaN', undefined]) assert.equal(v.numeroDoCampo(t), null);
});

test('cadastro completo e coerente não tem erros', () => {
  assert.deepEqual(criar(), {});
  assert.deepEqual(criar({ latitude: '0', longitude: '-40.69' }), {}); // no equador
  assert.deepEqual(criar({ latitude: '-16,18' }), {}); // vírgula decimal
});

test('cadastro vazio aponta todos os obrigatórios e o cliente, cada um com a sua mensagem', () => {
  const erros = v.validarCampos({
    valores: {},
    original: {},
    nova: true,
    cliente: '',
    consulta: v.SEM_CONSULTA,
  });
  assert.deepEqual(erros, {
    clientId: 'Selecione um cliente responsável',
    name: 'Informe o nome da usina',
    capacityKwp: 'Informe a potência instalada (kWp)',
    installationType: 'Selecione o tipo de instalação',
    street: 'Informe o logradouro',
    city: 'Informe a cidade',
    state: 'Informe a UF',
    postalCode: 'Informe o CEP',
    latitude: 'Informe a latitude',
    longitude: 'Informe a longitude',
  });
});

test('nome, logradouro e cidade em branco ou só com espaços', () => {
  assert.equal(criar({ name: '   ' }).name, 'Informe o nome da usina');
  assert.equal(criar({ name: 'A' }).name, 'Informe o nome da usina (mínimo de 2 caracteres)');
  assert.equal(criar({ street: '  ' }).street, 'Informe o logradouro');
  assert.equal(criar({ city: '  ' }).city, 'Informe a cidade');
});

test('potência instalada: vazia, zero, negativa e inválida', () => {
  assert.equal(criar({ capacityKwp: '' }).capacityKwp, 'Informe a potência instalada (kWp)');
  assert.equal(criar({ capacityKwp: '0' }).capacityKwp, 'A potência instalada deve ser maior que zero');
  assert.equal(criar({ capacityKwp: '-5' }).capacityKwp, 'A potência instalada deve ser maior que zero');
  assert.equal(criar({ capacityKwp: 'abc' }).capacityKwp, 'Informe uma potência instalada válida');
  assert.equal(criar({ capacityKwp: '0.5' }).capacityKwp, undefined);
});

test('tipo de instalação e UF', () => {
  assert.equal(criar({ installationType: '' }).installationType, 'Selecione o tipo de instalação');
  assert.equal(criar({ state: '' }).state, 'Informe a UF');
  assert.equal(criar({ state: 'XX' }, v.SEM_CONSULTA).state, 'UF inválida');
});

test('CEP: formato, sequências artificiais e a situação da consulta', () => {
  const sem = v.SEM_CONSULTA;
  assert.equal(criar({ postalCode: '' }, sem).postalCode, 'Informe o CEP');
  assert.equal(criar({ postalCode: '3990-0' }, sem).postalCode, 'CEP inválido. Use o formato 00000-000.');
  assert.equal(criar({ postalCode: '00000-000' }, sem).postalCode, 'CEP inválido. Use o formato 00000-000.');
  assert.equal(criar({ postalCode: '11111-111' }, sem).postalCode, 'CEP inválido. Use o formato 00000-000.');
  // Formato válido, mas ainda sem resultado de consulta: não pode salvar.
  assert.equal(criar({}, sem).postalCode, 'Aguarde a verificação do CEP');
  assert.equal(
    criar({}, { cep: '39900000', fase: 'consultando' }).postalCode,
    'Aguarde a verificação do CEP',
  );
  // A consulta é de outro CEP (o campo mudou): também não vale.
  assert.equal(criar({}, { ...consultaOk, cep: '01001000' }).postalCode, 'Aguarde a verificação do CEP');
  assert.equal(
    criar({}, { cep: '39900000', fase: 'inexistente' }).postalCode,
    'CEP não encontrado. Confira o número digitado.',
  );
  assert.equal(
    criar({}, { cep: '39900000', fase: 'indisponivel' }).postalCode,
    'Não foi possível verificar o CEP agora. Tente novamente em instantes.',
  );
  assert.equal(criar({}).postalCode, undefined);
});

test('cidade e UF não podem contradizer o CEP verificado (sem acento nem caixa)', () => {
  assert.deepEqual(criar({ city: 'ALMENARA', state: 'mg' }), {});
  const erros = criar({ city: 'São Paulo', state: 'SP' });
  assert.equal(erros.city, 'A cidade informada não corresponde ao CEP (Almenara/MG).');
  assert.equal(erros.state, 'A UF informada não corresponde ao CEP (Almenara/MG).');
  assert.deepEqual(
    criar({ city: 'Araçuaí' }, { ...consultaOk, endereco: { ...almenara, cidade: 'Araçuaí' } }),
    {},
  );
  assert.deepEqual(
    criar({ city: 'aracuai' }, { ...consultaOk, endereco: { ...almenara, cidade: 'Araçuaí' } }),
    {},
  );
});

test('coordenadas: par completo, limites, valores inválidos e 0, 0', () => {
  assert.equal(criar({ latitude: '' }).latitude, 'Informe a latitude');
  assert.equal(criar({ longitude: '' }).longitude, 'Informe a longitude');
  assert.equal(criar({ latitude: '91' }).latitude, 'A latitude deve estar entre -90 e 90');
  assert.equal(criar({ latitude: '-90.1' }).latitude, 'A latitude deve estar entre -90 e 90');
  assert.equal(criar({ longitude: '181' }).longitude, 'A longitude deve estar entre -180 e 180');
  assert.equal(criar({ longitude: '-181' }).longitude, 'A longitude deve estar entre -180 e 180');
  assert.equal(criar({ latitude: 'abc' }).latitude, 'Informe uma latitude válida');
  assert.equal(criar({ longitude: 'Infinity' }).longitude, 'Informe uma longitude válida');
  assert.equal(
    criar({ latitude: '0', longitude: '0' }).latitude,
    'As coordenadas 0, 0 não são aceitas como localização da usina',
  );
  assert.deepEqual(criar({ latitude: '90', longitude: '180' }), {});
  assert.deepEqual(criar({ latitude: '-90', longitude: '-180' }), {});
});

test('cliente é obrigatório na criação', () => {
  assert.equal(criar({}, consultaOk, '').clientId, 'Selecione um cliente responsável');
  assert.equal(criar({}, consultaOk, 'c1').clientId, undefined);
});

test('edição: só valida o que mudou e nunca deixa esvaziar um campo obrigatório', () => {
  const original = { ...valido, postalCode: '39900-000' };
  const editar = (alteracao, consulta = v.SEM_CONSULTA) =>
    v.validarCampos({
      valores: { ...original, ...alteracao },
      original,
      nova: false,
      cliente: 'c1',
      consulta,
    });
  assert.deepEqual(editar({}), {});
  assert.deepEqual(editar({ name: 'Novo nome' }), {});
  assert.equal(editar({ name: '' }).name, 'Informe o nome da usina');
  assert.equal(editar({ capacityKwp: '' }).capacityKwp, 'Informe a potência instalada (kWp)');
  assert.equal(editar({ street: '' }).street, 'Informe o logradouro');
  assert.equal(editar({ latitude: '', longitude: '' }).latitude, 'Informe a latitude');
  // CEP alterado precisa de consulta; CEP igual ao salvo não é reconsultado.
  assert.equal(editar({ postalCode: '01001-000' }).postalCode, 'Aguarde a verificação do CEP');
  assert.equal(editar({ postalCode: '39900-000' }).postalCode, undefined);
});

test('edição de registro antigo e incompleto: campos vazios que não mudaram não bloqueiam', () => {
  const antigo = { name: 'Usina antiga', capacityKwp: '', installationType: '', postalCode: '', street: '' };
  const erros = v.validarCampos({
    valores: { ...antigo, name: 'Usina antiga renomeada' },
    original: antigo,
    nova: false,
    cliente: '',
    consulta: v.SEM_CONSULTA,
  });
  assert.deepEqual(erros, {});
});

test('camposFaltantes lista o que um cadastro antigo ainda não tem', () => {
  assert.deepEqual(v.camposFaltantes(null), []);
  assert.deepEqual(
    v.camposFaltantes({
      name: 'Usina',
      capacityKwp: 10,
      installationType: null,
      postalCode: '39900000',
      street: '',
      city: 'Almenara',
      state: 'MG',
      latitude: -16,
      longitude: null,
    }),
    ['tipo de instalação', 'logradouro', 'longitude'],
  );
  assert.deepEqual(
    v.camposFaltantes({
      name: 'a',
      capacityKwp: 1,
      installationType: 'GROUND',
      postalCode: '1',
      street: 'a',
      city: 'a',
      state: 'MG',
      latitude: 0,
      longitude: 0,
    }),
    [],
  );
});

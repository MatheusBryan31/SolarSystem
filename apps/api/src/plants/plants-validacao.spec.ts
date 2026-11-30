import { criarUsinaSchema, editarUsinaSchema } from './plants.schemas';

const cliente = '3f0d3c9e-8d2a-4a40-9f4a-0c1b6c2d7a11';
const valido = {
  name: 'Usina Solar Almenara',
  capacityKwp: 25,
  installationType: 'ROOFTOP',
  postalCode: '39900-000',
  street: 'Rua Solar',
  city: 'Almenara',
  state: 'MG',
  latitude: -16.18,
  longitude: -40.69,
  clientId: cliente,
};

const erros = (resultado: {
  success: boolean;
  error?: { issues: { path: PropertyKey[]; message: string }[] };
}) => (resultado.success ? [] : resultado.error!.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
const criar = (corpo: Record<string, unknown>) => erros(criarUsinaSchema.safeParse(corpo));
const sem = (...campos: string[]) =>
  Object.fromEntries(Object.entries(valido).filter(([chave]) => !campos.includes(chave)));

describe('Cadastro de usina: campos obrigatórios (criação)', () => {
  it('aceita o cadastro completo e normaliza os valores', () => {
    const resultado = criarUsinaSchema.safeParse({
      ...valido,
      name: '  Usina Solar  ',
      state: 'mg',
      street: '  Rua Solar ',
    });
    expect(resultado.success).toBe(true);
    expect(resultado.data).toMatchObject({
      name: 'Usina Solar',
      state: 'MG',
      street: 'Rua Solar',
      postalCode: '39900000', // só dígitos
      latitude: -16.18,
      longitude: -40.69,
    });
  });

  it('aceita coordenadas negativas, no equador e no meridiano', () => {
    expect(criar({ ...valido, latitude: -16.18, longitude: -40.69 })).toEqual([]);
    expect(criar({ ...valido, latitude: 0, longitude: -40.69 })).toEqual([]);
    expect(criar({ ...valido, latitude: -16.18, longitude: 0 })).toEqual([]);
  });

  describe.each([
    ['name', 'Informe o nome da usina'],
    ['capacityKwp', 'Informe a potência instalada (kWp)'],
    ['installationType', 'Selecione o tipo de instalação'],
    ['postalCode', 'Informe o CEP'],
    ['street', 'Informe o logradouro'],
    ['city', 'Informe a cidade'],
    ['state', 'Informe a UF'],
    ['latitude', 'Informe a latitude'],
    ['longitude', 'Informe a longitude'],
    ['clientId', 'Selecione um cliente responsável'],
  ])('campo %s', (campo, mensagem) => {
    it('ausente é recusado com a mensagem do campo', () => {
      expect(criar(sem(campo))).toContain(`${campo}: ${mensagem}`);
    });
    it('nulo é recusado', () => {
      expect(criar({ ...valido, [campo]: null }).some((erro) => erro.startsWith(`${campo}:`))).toBe(true);
    });
  });

  it('nome vazio, só com espaços ou com um caractere', () => {
    for (const name of ['', '   ', 'A'])
      expect(criar({ ...valido, name }).some((e) => e.startsWith('name:'))).toBe(true);
  });

  describe('potência instalada', () => {
    it.each([0, -1, -0.5, Infinity, -Infinity, Number.NaN])('%p é recusada', (capacityKwp) => {
      expect(criar({ ...valido, capacityKwp }).some((e) => e.startsWith('capacityKwp:'))).toBe(true);
    });
    it('texto não é número', () => {
      expect(criar({ ...valido, capacityKwp: '25' }).some((e) => e.startsWith('capacityKwp:'))).toBe(true);
    });
    it('zero tem mensagem própria', () => {
      expect(criar({ ...valido, capacityKwp: 0 })).toContain(
        'capacityKwp: A potência instalada deve ser maior que zero',
      );
    });
    it('aceita decimais positivos', () => expect(criar({ ...valido, capacityKwp: 0.5 })).toEqual([]));
  });

  it('tipo de instalação: só Telhado e Solo em novos cadastros', () => {
    for (const installationType of ['', 'XYZ', 'telhado', 7])
      expect(criar({ ...valido, installationType }).some((e) => e.startsWith('installationType:'))).toBe(
        true,
      );
    for (const installationType of ['ROOFTOP', 'GROUND'])
      expect(criar({ ...valido, installationType })).toEqual([]);
    // Descontinuados (Híbrida, Carport, Flutuante, Outro) não podem mais ser usados na criação.
    for (const installationType of ['HYBRID', 'CARPORT', 'FLOATING', 'OTHER'])
      expect(criar({ ...valido, installationType })).toContain(
        'installationType: Tipo de instalação inválido. Escolha Telhado ou Solo.',
      );
  });

  describe('CEP', () => {
    it.each([
      '',
      '   ',
      '1234',
      '3990-0000',
      '39900-00',
      '399000000',
      'abcde-fgh',
      '39900 000',
      '00000-000',
      '11111-111',
      '99999999',
    ])('%p é inválido', (postalCode) => {
      expect(criar({ ...valido, postalCode })).toContain(
        'postalCode: CEP inválido. Use o formato 00000-000.',
      );
    });
    it('aceita com e sem máscara, gravando só os dígitos', () => {
      for (const postalCode of ['39900-000', '39900000', ' 39900-000 ']) {
        const resultado = criarUsinaSchema.safeParse({ ...valido, postalCode });
        expect(resultado.success).toBe(true);
        expect(resultado.data?.postalCode).toBe('39900000');
      }
    });
  });

  it('logradouro e cidade não aceitam só espaços', () => {
    expect(criar({ ...valido, street: '   ' })).toContain('street: Informe o logradouro');
    expect(criar({ ...valido, city: '   ' })).toContain('city: Informe a cidade');
    expect(criar({ ...valido, street: 'x'.repeat(201) }).some((e) => e.startsWith('street:'))).toBe(true);
  });

  describe('UF', () => {
    it.each(['XX', 'M', 'MGG', 'Minas Gerais', '1A'])('%p é recusada', (state) => {
      expect(criar({ ...valido, state })).toContain('state: UF inválida');
    });
    it('aceita todas as UFs, em maiúsculas ou minúsculas', () => {
      for (const uf of ['AC', 'sp', 'Mg', 'DF', 'TO']) expect(criar({ ...valido, state: uf })).toEqual([]);
    });
  });

  describe('latitude e longitude', () => {
    it.each([
      ['latitude', 91, 'A latitude deve estar entre -90 e 90'],
      ['latitude', -90.0001, 'A latitude deve estar entre -90 e 90'],
      ['longitude', 181, 'A longitude deve estar entre -180 e 180'],
      ['longitude', -180.5, 'A longitude deve estar entre -180 e 180'],
    ])('%s fora do limite (%p)', (campo, valor, mensagem) => {
      expect(criar({ ...valido, [campo]: valor })).toContain(`${campo}: ${mensagem}`);
    });
    it.each([Infinity, -Infinity, Number.NaN])('valor não finito %p é recusado', (valor) => {
      expect(criar({ ...valido, latitude: valor }).some((e) => e.startsWith('latitude:'))).toBe(true);
      expect(criar({ ...valido, longitude: valor }).some((e) => e.startsWith('longitude:'))).toBe(true);
    });
    it('texto não é coordenada', () => {
      expect(criar({ ...valido, latitude: '-16.18' }).some((e) => e.startsWith('latitude:'))).toBe(true);
    });
    it('0, 0 nunca é aceito como localização', () => {
      expect(criar({ ...valido, latitude: 0, longitude: 0 })).toContain(
        'latitude: As coordenadas 0, 0 não são aceitas como localização da usina',
      );
    });
    it('aceita os limites exatos', () => {
      expect(criar({ ...valido, latitude: 90, longitude: 180 })).toEqual([]);
      expect(criar({ ...valido, latitude: -90, longitude: -180 })).toEqual([]);
    });
  });

  it('o cliente precisa ser um UUID', () => {
    expect(criar({ ...valido, clientId: 'abc' })).toContain(
      'clientId: Selecione um cliente responsável válido',
    );
  });

  it('recusa campos desconhecidos e mantém opcionais os demais', () => {
    expect(criar({ ...valido, origin: 'IMPORTED' }).length).toBeGreaterThan(0);
    expect(
      criar({
        ...valido,
        nominalPowerKw: 20,
        moduleTiltDegrees: 15,
        operationStartDate: '2024-02-29',
        addressNumber: '100',
        addressComplement: 'Sala 2',
        technicalNotes: 'Observação',
      }),
    ).toEqual([]);
  });

  it('um corpo vazio aponta todos os campos obrigatórios de uma vez', () => {
    const campos = new Set(criar({}).map((e) => e.split(':')[0]));
    expect([...campos].sort()).toEqual(
      [
        'capacityKwp',
        'city',
        'clientId',
        'installationType',
        'latitude',
        'longitude',
        'name',
        'postalCode',
        'state',
        'street',
      ].sort(),
    );
  });
});

describe('Edição de usina: só valida o que for enviado e nunca esvazia um campo obrigatório', () => {
  const editar = (corpo: Record<string, unknown>) =>
    erros(editarUsinaSchema.safeParse({ revision: 1, ...corpo }));

  it('não exige os campos que não foram enviados (registros antigos incompletos continuam editáveis)', () => {
    expect(editar({ name: 'Novo nome' })).toEqual([]);
    expect(editar({ technicalNotes: 'Só observação' })).toEqual([]);
    expect(editar({ addressNumber: '10', addressComplement: null, technicalNotes: null })).toEqual([]);
    expect(editar({ operationStartDate: null, nominalPowerKw: null })).toEqual([]);
  });

  it.each([
    ['name', null],
    ['name', '   '],
    ['capacityKwp', null],
    ['capacityKwp', 0],
    ['capacityKwp', -3],
    ['installationType', null],
    ['installationType', 'XYZ'],
    ['postalCode', null],
    ['postalCode', '123'],
    ['postalCode', '00000-000'],
    ['street', null],
    ['street', '  '],
    ['city', null],
    ['city', ''],
    ['state', null],
    ['state', 'XX'],
    ['latitude', null],
    ['latitude', 95],
    ['longitude', null],
    ['longitude', -200],
  ])('%s = %p é recusado', (campo, valor) => {
    expect(editar({ [campo]: valor }).some((e) => e.startsWith(`${campo}:`))).toBe(true);
  });

  it('o esquema de edição reconhece todos os valores do enum (a regra dos descontinuados é do serviço)', () => {
    for (const installationType of ['ROOFTOP', 'GROUND', 'HYBRID', 'CARPORT', 'FLOATING', 'OTHER'])
      expect(editar({ installationType })).toEqual([]);
    expect(editar({ installationType: 'XYZ' }).some((e) => e.startsWith('installationType:'))).toBe(true);
  });

  it('aceita alterar os campos obrigatórios para valores válidos, normalizando', () => {
    const resultado = editarUsinaSchema.safeParse({
      revision: 1,
      postalCode: '01001-000',
      city: 'São Paulo',
      state: 'sp',
      latitude: -23.55,
      longitude: -46.63,
    });
    expect(resultado.success).toBe(true);
    expect(resultado.data).toMatchObject({ postalCode: '01001000', state: 'SP' });
  });

  it('0, 0 também é recusado na edição', () => {
    expect(editar({ latitude: 0, longitude: 0 })).toContain(
      'latitude: As coordenadas 0, 0 não são aceitas como localização da usina',
    );
  });

  it('continua exigindo ao menos um campo para alterar', () => {
    expect(editar({})).toContain(': Informe os campos a alterar');
    expect(editar({ useRemote: ['city'] })).toEqual([]);
  });
});

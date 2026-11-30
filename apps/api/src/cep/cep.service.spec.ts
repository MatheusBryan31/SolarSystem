import { CepError, CepService, conciliarComCep, normalizarCep } from './cep.service';

const resposta = (corpo: unknown, status = 200) =>
  Promise.resolve(new Response(typeof corpo === 'string' ? corpo : JSON.stringify(corpo), { status }));

const almenara = {
  cep: '39900-000',
  logradouro: '',
  complemento: '',
  bairro: '',
  localidade: 'Almenara',
  uf: 'MG',
  estado: 'Minas Gerais',
  ibge: '3101706',
};
const sePaulo = {
  cep: '01001-000',
  logradouro: 'Praça da Sé',
  complemento: 'lado ímpar',
  bairro: 'Sé',
  localidade: 'São Paulo',
  uf: 'SP',
};

describe('normalizarCep', () => {
  it.each([
    ['39900-000', '39900000'],
    ['39900000', '39900000'],
    [' 01001-000 ', '01001000'],
  ])('aceita %s', (entrada, esperado) => expect(normalizarCep(entrada)).toBe(esperado));

  it.each([
    '',
    '   ',
    '1234',
    '3990-0000',
    '399000000',
    '39900_000',
    'abcde-fgh',
    '00000-000',
    '11111-111',
    '99999999',
    '39900 000',
    null,
    undefined,
    39900000,
  ])('rejeita %p', (entrada) => expect(normalizarCep(entrada)).toBeNull());
});

describe('CepService', () => {
  const novo = (http: jest.Mock, extras: ConstructorParameters<typeof CepService>[0] = {}) =>
    new CepService({
      fetch: http as unknown as typeof fetch,
      baseUrl: 'https://cep.example.test/ws',
      ...extras,
    });

  it('devolve o endereço normalizado para um CEP existente (sem logradouro nos CEPs únicos de cidade)', async () => {
    const http = jest.fn(() => resposta(almenara));
    expect(await novo(http).consultar('39900-000')).toEqual({
      cep: '39900000',
      logradouro: null,
      bairro: null,
      cidade: 'Almenara',
      uf: 'MG',
    });
    expect(http).toHaveBeenCalledWith('https://cep.example.test/ws/39900000/json/', expect.anything());
  });

  it('traz logradouro e bairro quando o serviço os informa', async () => {
    const http = jest.fn(() => resposta(sePaulo));
    expect(await novo(http).consultar('01001000')).toEqual({
      cep: '01001000',
      logradouro: 'Praça da Sé',
      bairro: 'Sé',
      cidade: 'São Paulo',
      uf: 'SP',
    });
  });

  it('formato inválido nunca chega ao serviço externo', async () => {
    const http = jest.fn();
    for (const cep of ['1234', '00000-000', '11111111', 'abc'])
      await expect(novo(http).consultar(cep)).rejects.toMatchObject({ codigo: 'FORMATO' });
    expect(http).not.toHaveBeenCalled();
  });

  it.each([{ erro: true }, { erro: 'true' }])('CEP inexistente (%j) vira NAO_ENCONTRADO', async (corpo) => {
    await expect(novo(jest.fn(() => resposta(corpo))).consultar('12345-678')).rejects.toMatchObject({
      codigo: 'NAO_ENCONTRADO',
    });
  });

  describe('quando não é possível verificar, o CEP nunca é aceito', () => {
    it.each([
      ['erro de rede', () => Promise.reject(new TypeError('fetch failed'))],
      ['tempo limite', () => Promise.reject(new DOMException('limite', 'TimeoutError'))],
      ['HTTP 500', () => resposta('falha', 500)],
      ['HTTP 429', () => resposta('muitas', 429)],
      ['HTTP 400', () => resposta('<html>400</html>', 400)],
      ['resposta que não é JSON', () => resposta('<html>não sou json</html>')],
      ['JSON que não é objeto', () => resposta('null')],
      ['objeto sem cidade', () => resposta({ cep: '39900-000', uf: 'MG' })],
      ['UF inválida', () => resposta({ ...almenara, uf: 'Minas' })],
      ['CEP diferente do consultado', () => resposta({ ...almenara, cep: '39910-000' })],
    ])('%s => INDISPONIVEL', async (_nome, saida) => {
      const erro = await novo(jest.fn(saida))
        .consultar('39900-000')
        .catch((e: unknown) => e);
      expect(erro).toBeInstanceOf(CepError);
      expect(erro).toMatchObject({ codigo: 'INDISPONIVEL' });
    });

    it('não guarda falhas no cache: a consulta seguinte tenta de novo', async () => {
      const http = jest
        .fn()
        .mockImplementationOnce(() => resposta('falha', 503))
        .mockImplementation(() => resposta(almenara));
      const servico = novo(http);
      await expect(servico.consultar('39900000')).rejects.toMatchObject({ codigo: 'INDISPONIVEL' });
      await expect(servico.consultar('39900000')).resolves.toMatchObject({ cidade: 'Almenara' });
      expect(http).toHaveBeenCalledTimes(2);
    });
  });

  describe('cache e consultas simultâneas', () => {
    it('reaproveita um CEP encontrado e um inexistente, sem repetir a chamada', async () => {
      const http = jest.fn((url: string) => resposta(url.includes('12345678') ? { erro: 'true' } : almenara));
      const servico = novo(http);
      await servico.consultar('39900000');
      await servico.consultar('39900-000');
      await expect(servico.consultar('12345-678')).rejects.toMatchObject({ codigo: 'NAO_ENCONTRADO' });
      await expect(servico.consultar('12345678')).rejects.toMatchObject({ codigo: 'NAO_ENCONTRADO' });
      expect(http).toHaveBeenCalledTimes(2);
    });

    it('o cache expira (um dia para encontrados, dez minutos para inexistentes)', async () => {
      let agora = 1_000_000;
      const http = jest.fn((url: string) => resposta(url.includes('12345678') ? { erro: true } : almenara));
      const servico = novo(http, { agora: () => agora });
      await servico.consultar('39900000');
      await servico.consultar('12345678').catch(() => null);
      agora += 11 * 60_000; // passou o cache negativo, não o positivo
      await servico.consultar('39900000');
      await servico.consultar('12345678').catch(() => null);
      expect(http).toHaveBeenCalledTimes(3);
      agora += 25 * 3_600_000; // passou o cache positivo
      await servico.consultar('39900000');
      expect(http).toHaveBeenCalledTimes(4);
    });

    it('consultas simultâneas do mesmo CEP compartilham uma única chamada externa', async () => {
      let liberar!: () => void;
      const http = jest.fn(
        () =>
          new Promise<Response>((resolver) => {
            liberar = () => resolver(new Response(JSON.stringify(almenara)));
          }),
      );
      const servico = novo(http);
      const todas = Promise.all([
        servico.consultar('39900000'),
        servico.consultar('39900-000'),
        servico.consultar('39900000'),
      ]);
      await Promise.resolve();
      liberar();
      const resultados = await todas;
      expect(http).toHaveBeenCalledTimes(1);
      expect(new Set(resultados.map((r) => r.cidade)).size).toBe(1);
    });

    it('limita o tamanho do cache', async () => {
      const http = jest.fn((url: string) =>
        resposta({
          ...almenara,
          cep: `${url.match(/(\d{8})/)![1].slice(0, 5)}-${url.match(/(\d{8})/)![1].slice(5)}`,
        }),
      );
      const servico = novo(http, { maximoNoCache: 2 });
      for (const cep of ['39900000', '39910000', '39920000']) await servico.consultar(cep);
      await servico.consultar('39920000'); // ainda no cache
      expect(http).toHaveBeenCalledTimes(3);
      await servico.consultar('39900000'); // o mais antigo foi descartado
      expect(http).toHaveBeenCalledTimes(4);
    });
  });
});

describe('conciliarComCep', () => {
  const endereco = { cep: '39900000', logradouro: null, bairro: null, cidade: 'Almenara', uf: 'MG' };

  it('aceita cidade e UF coerentes, ignorando acentos, maiúsculas e espaços', () => {
    expect(conciliarComCep(endereco, { city: ' ALMENARA ', state: 'mg' })).toEqual([]);
    expect(
      conciliarComCep({ ...endereco, cidade: 'São Paulo', uf: 'SP' }, { city: 'sao paulo', state: 'SP' }),
    ).toEqual([]);
  });

  it('não exige o que não foi informado', () => {
    expect(conciliarComCep(endereco, {})).toEqual([]);
    expect(conciliarComCep(endereco, { city: null, state: null })).toEqual([]);
  });

  it('aponta a UF e a cidade que contradizem o CEP', () => {
    const erros = conciliarComCep(endereco, { city: 'Araçuaí', state: 'SP' });
    expect(erros.map((e) => e.campo).sort()).toEqual(['city', 'state']);
    expect(erros.find((e) => e.campo === 'state')!.mensagem).toContain('Almenara/MG');
    expect(conciliarComCep(endereco, { city: 'Almenara', state: 'BA' }).map((e) => e.campo)).toEqual([
      'state',
    ]);
  });
});

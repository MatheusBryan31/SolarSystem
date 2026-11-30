import { Carregamento, useOperacao } from '../componentes/Carregamento';
import { useConfirmacao } from '../componentes/Confirmacao';
import { Feedback, Estado, mensagem, rotulo, Titulo, UFS, useDados } from '../componentes/Dados';

import { useEffect, useMemo, useRef, useState, type FormEvent, type InputHTMLAttributes } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { api, ErroDaApi, listarTudo } from '../api';
import { useAuth } from '../auth';

import type { Usina } from '../tipos';
import { CadastroCliente } from '../componentes/CadastroCliente';
import { InversoresDaUsina } from '../componentes/InversoresDaUsina';
import { InversoresNovos, type InversorNovo } from '../componentes/InversoresNovos';
import { validarInversor, type ModeloDoCatalogo } from '../validacaoInversor';
import { useConsultaCep } from '../componentes/useConsultaCep';
import {
  CAMPOS_OBRIGATORIOS,
  camposFaltantes,
  cepSomenteDigitos,
  mascararCep,
  numeroDoCampo,
  TIPOS_DE_INSTALACAO,
  TIPOS_DESCONTINUADOS,
  validarCampos,
} from '../validacaoUsina';

// Ordem do formulário: o primeiro campo com erro recebe o foco ao tentar salvar.
const ORDEM_DOS_CAMPOS = [
  'name',
  'capacityKwp',
  'installationType',
  'postalCode',
  'street',
  'city',
  'state',
  'latitude',
  'longitude',
  'clientId',
];
const OBRIGATORIOS: readonly string[] = CAMPOS_OBRIGATORIOS;

const fields = [
  ['name', 'Nome Usina', 'text'],
  ['capacityKwp', 'Potência instalada (kWp)', 'number'],
  ['nominalPowerKw', 'Potência nominal (kW)', 'number'],
  ['moduleTiltDegrees', 'Inclinação (graus)', 'number'],
  ['operationStartDate', 'Início da operação', 'date'],
  ['postalCode', 'CEP', 'text'],
  ['street', 'Logradouro', 'text'],
  ['addressNumber', 'Número', 'text'],
  ['addressComplement', 'Complemento', 'text'],
  ['city', 'Cidade', 'text'],
  ['latitude', 'Latitude', 'number'],
  ['longitude', 'Longitude', 'number'],
] as const;
export function UsinaDetalhes({ nova = false }: { nova?: boolean }) {
  const { ocupado: busy, mensagem: processando, iniciar, finalizar } = useOperacao();
  const { id } = useParams();
  const navigate = useNavigate();
  const local = useLocation();
  const { usuario } = useAuth();
  const result = useDados<Usina>(nova ? null : `/plants/${id}`);
  const confirmacao = useRef<HTMLDialogElement>(null);
  const novoCliente = useRef<HTMLDialogElement>(null);
  const [buscaCliente, setBuscaCliente] = useState('');
  const [clienteOcupado, setClienteOcupado] = useState(false);
  const [mostrarNovoCliente, setMostrarNovoCliente] = useState(false);
  useEffect(() => {
    if (mostrarNovoCliente) novoCliente.current?.showModal();
  }, [mostrarNovoCliente]);
  const [erroExclusao, setErroExclusao] = useState('');
  const podeExcluir =
    !nova && (usuario?.role === 'ADMIN' || usuario?.role === 'OPERATOR') && !!id && result.data?.id === id;
  const [values, setValues] = useState<Record<string, string>>({}),
    [original, setOriginal] = useState<Record<string, string>>({}),
    [cliente, setCliente] = useState(''),
    [clientes, setClientes] = useState<
      { id: string; name: string; email?: string | null; document?: string | null }[]
    >([]),
    [erro, setErro] = useState(''),
    [aviso, setAviso] = useState(
      local.state?.usinaCriada ? 'Usina cadastrada. Você pode revisar os dados abaixo.' : '',
    );
  const inversoresNaoSalvos: string[] = Array.isArray(local.state?.inversoresNaoSalvos)
    ? (local.state.inversoresNaoSalvos as string[])
    : [];
  const staff = usuario?.role !== 'CLIENT';
  const admin = usuario?.role === 'ADMIN';
  // Inversores informados no cadastro: enviados depois que a usina existe.
  const [inversoresNovos, setInversoresNovos] = useState<InversorNovo[]>([]);
  const catalogoDeInversores = useDados<{ definitivo: boolean; itens: ModeloDoCatalogo[] }>(
    nova && staff ? '/inverter-catalog' : null,
  );
  const { pedir, dialogo } = useConfirmacao();
  const alterado = Object.keys(values).some((key) => values[key] !== original[key]);
  const [tocados, setTocados] = useState<Record<string, boolean>>({});
  const [tentouEnviar, setTentouEnviar] = useState(false);
  const [errosApi, setErrosApi] = useState<Record<string, string>>({});
  // O CEP é consultado (pela API) quando muda; ao abrir um cadastro existente, o CEP salvo não é reconsultado.
  const cepDigitos = cepSomenteDigitos(values.postalCode ?? '');
  const { consulta, tentarDeNovo } = useConsultaCep(
    values.postalCode ?? '',
    staff && (nova || cepDigitos !== cepSomenteDigitos(original.postalCode ?? '')),
  );
  const cepVerificado = consulta.fase === 'ok' && consulta.cep === cepDigitos;
  const erros = useMemo(
    () => validarCampos({ valores: values, original, nova, cliente, consulta }),
    [values, original, nova, cliente, consulta],
  );
  // Verdadeiro depois que a pessoa edita o logradouro nesta tela: a partir daí a sugestão do CEP não o sobrescreve.
  const ruaEditadaPelaPessoa = useRef(false);
  const [focoPendente, setFocoPendente] = useState<string | null>(null);
  // Com o CEP verificado, cidade e UF vêm dele e o logradouro é sugerido (sem sobrescrever o que a pessoa digitou).
  useEffect(() => {
    if (consulta.fase !== 'ok' || !consulta.endereco) return;
    const endereco = consulta.endereco;
    const ruaAtual = (values.street ?? '').trim();
    const sugerirRua = !!endereco.logradouro && (ruaAtual === '' || !ruaEditadaPelaPessoa.current);
    if (sugerirRua) ruaEditadaPelaPessoa.current = false;
    setValues((atual) => ({
      ...atual,
      city: endereco.cidade,
      state: endereco.uf,
      ...(sugerirRua ? { street: endereco.logradouro ?? '' } : {}),
    }));
  }, [consulta]);
  const tocar = (key: string) => setTocados((atual) => ({ ...atual, [key]: true }));
  const mostrar = (key: string) =>
    tentouEnviar || tocados[key] ? (erros[key] ?? errosApi[key]) : errosApi[key];
  function alterar(key: string, valor: string) {
    if (key === 'street') ruaEditadaPelaPessoa.current = true;
    setValues((atual) => ({ ...atual, [key]: valor }));
    if (errosApi[key])
      setErrosApi((atual) => {
        const { [key]: _removido, ...resto } = atual;
        return resto;
      });
  }
  function focarPrimeiroErro(lista: Record<string, string>) {
    const primeiro = ORDEM_DOS_CAMPOS.find((key) => lista[key]);
    if (primeiro) setFocoPendente(primeiro);
  }
  // Durante o envio o formulário fica desabilitado; o foco vai para o campo com erro quando ele reabilita.
  useEffect(() => {
    if (!focoPendente || busy) return;
    document.getElementById(`campo-${focoPendente}`)?.focus();
    setFocoPendente(null);
  }, [focoPendente, busy]);
  const faltantes = !nova && staff ? camposFaltantes(result.data as unknown as Record<string, unknown>) : [];
  const limites: Record<string, InputHTMLAttributes<HTMLInputElement>> = {
    name: { minLength: 2, maxLength: 160 },
    city: { maxLength: 120 },
    capacityKwp: { min: 0 },
    nominalPowerKw: { min: 0 },
    moduleTiltDegrees: { min: 0, max: 90 },
    latitude: { min: -90, max: 90 },
    longitude: { min: -180, max: 180 },
    operationStartDate: { min: '0001-01-01', max: new Date().toISOString().slice(0, 10) },
    postalCode: { maxLength: 9 },
    street: { maxLength: 200 },
    addressNumber: { maxLength: 30 },
    addressComplement: { maxLength: 200 },
  };
  useEffect(() => {
    if (nova || result.data) {
      const record = result.data as unknown as Record<string, unknown> | null;
      const initial = Object.fromEntries(
        [...fields.map(([key]) => key), 'technicalNotes', 'installationType', 'state'].map((key) => [
          key,
          key === 'operationStartDate'
            ? String(record?.[key] ?? '').slice(0, 10)
            : key === 'postalCode'
              ? mascararCep(String(record?.[key] ?? ''))
              : String(record?.[key] ?? ''),
        ]),
      );
      setValues(initial);
      setOriginal(initial);
      setCliente(result.data?.clientId ?? '');
    }
  }, [result.data, nova]);
  useEffect(() => {
    let active = true;
    if (staff)
      void listarTudo<{ id: string; name: string; email?: string | null; document?: string | null }>(
        '/clients',
      )
        .then((data) => {
          if (active) setClientes(data);
        })
        .catch((e: unknown) => {
          if (active) setErro(mensagem(e));
        });
    return () => {
      active = false;
    };
  }, [staff]);
  // Vincula a usina a uma fonte simulada e gera 30 dias de histórico + leituras atuais.
  async function gerarDemonstracao() {
    if (!result.data || !iniciar('Gerando dados de demonstração...')) return;
    setErro('');
    setAviso('');
    try {
      await api(`/plants/${result.data.id}/demo`, {
        metodo: 'POST',
        corpo: { revision: result.data.revision },
      });
      setAviso('Dados de demonstração gerados: 30 dias de histórico e leituras atuais.');
      result.reload();
    } catch (e) {
      setErro(mensagem(e));
    } finally {
      finalizar();
    }
  }
  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (busy || !staff) return;
    setTentouEnviar(true);
    setErro('');
    setAviso('');
    setErrosApi({});
    if (Object.keys(erros).length) {
      setErro('Corrija os campos destacados antes de salvar.');
      focarPrimeiroErro(erros);
      return;
    }
    const itensDoCatalogo = catalogoDeInversores.data?.itens ?? [];
    if (
      nova &&
      inversoresNovos.some((i) => Object.keys(validarInversor(i.modelo, i.serie, itensDoCatalogo)).length)
    ) {
      setErro('Corrija os inversores destacados antes de salvar.');
      return;
    }
    if (!iniciar('Salvando usina...')) return;
    try {
      const body: Record<string, unknown> = nova ? {} : { revision: result.data!.revision };
      for (const [key, type] of [
        ...fields.map(([key, , type]) => [key, type]),
        ['state', 'text'],
        ['installationType', 'text'],
        ['technicalNotes', 'text'],
      ]) {
        const raw = values[key] ?? '';
        if (!nova && raw === original[key]) continue;
        const value = raw.trim();
        if (!nova || value !== '')
          body[key] = value === '' ? null : type === 'number' ? numeroDoCampo(value) : value;
      }
      if (nova) body.clientId = cliente;
      if (!nova && Object.keys(body).length === 1) throw new Error('Nenhuma informação alterada.');
      const saved = await api<Usina>(nova ? '/plants' : `/plants/${id}`, {
        metodo: nova ? 'POST' : 'PATCH',
        corpo: body,
      });
      setAviso('Usina salva.');
      if (nova) {
        // A usina já existe. Cada inversor é enviado à API (que valida de novo o catálogo); se algum
        // falhar, a usina continua cadastrada e o aviso diz quais ficaram de fora.
        const falhas: string[] = [];
        for (const item of inversoresNovos) {
          const [manufacturer, ...resto] = item.modelo.split('|');
          try {
            await api(`/plants/${saved.id}/inverters`, {
              metodo: 'POST',
              corpo: { manufacturer, model: resto.join('|'), serialNumber: item.serie.trim() },
            });
          } catch (falha) {
            falhas.push(`${item.serie.trim()}: ${mensagem(falha)}`);
          }
        }
        navigate(`/usinas/${saved.id}`, {
          replace: true,
          state: { usinaCriada: true, inversoresNaoSalvos: falhas },
        });
      } else result.reload();
    } catch (error) {
      if (error instanceof ErroDaApi && error.campos?.length) {
        // A API apontou campos específicos: mostra cada mensagem junto do campo.
        const porCampo: Record<string, string> = {};
        for (const item of error.campos) porCampo[item.campo] ??= item.mensagem;
        setErrosApi(porCampo);
        setErro('Corrija os campos destacados antes de salvar.');
        focarPrimeiroErro(porCampo);
      } else setErro(mensagem(error));
    } finally {
      finalizar();
    }
  }
  function campo([key, label, type]: (typeof fields)[number]) {
    const obrigatorio = nova && OBRIGATORIOS.includes(key);
    const erroDoCampo = mostrar(key);
    const ehCep = key === 'postalCode';
    const travado = key === 'city' && cepVerificado;
    const descricao = [erroDoCampo ? `erro-${key}` : '', ehCep ? 'cep-status' : ''].filter(Boolean).join(' ');
    return (
      <div key={key} className="campo-form">
        <label className={obrigatorio ? 'obrigatorio' : undefined}>
          {label}
          <input
            id={`campo-${key}`}
            type={type}
            step={type === 'number' ? 'any' : undefined}
            {...(nova || values[key] !== original[key] ? limites[key] : {})}
            required={obrigatorio}
            aria-invalid={erroDoCampo ? true : undefined}
            aria-describedby={descricao || undefined}
            placeholder={ehCep ? '00000-000' : undefined}
            inputMode={ehCep ? 'numeric' : undefined}
            autoComplete={ehCep ? 'postal-code' : undefined}
            readOnly={travado}
            value={values[key] ?? ''}
            onBlur={() => tocar(key)}
            onChange={(e) => alterar(key, ehCep ? mascararCep(e.target.value) : e.target.value)}
          />
        </label>
        {ehCep && textoDoCep()}
        {travado && <small className="sutil">Definida pelo CEP</small>}
        {erroDoCampo && (
          <small id={`erro-${key}`} className="erro-campo" role="alert">
            {erroDoCampo}
          </small>
        )}
      </div>
    );
  }
  // Situação da consulta do CEP, logo abaixo do campo (região "status": lida por leitores de tela).
  function textoDoCep() {
    const base = { id: 'cep-status', role: 'status', 'aria-live': 'polite' } as const;
    if (consulta.cep !== cepDigitos || consulta.fase === 'ocioso')
      return <p {...base} className="cep-status" />;
    if (consulta.fase === 'consultando')
      return (
        <p {...base} className="cep-status">
          Consultando CEP...
        </p>
      );
    if (consulta.fase === 'ok' && consulta.endereco) {
      const { logradouro, cidade, uf } = consulta.endereco;
      return (
        <p {...base} className="cep-status ok-cep">
          CEP encontrado: {logradouro ? `${logradouro} · ` : ''}
          {cidade}/{uf}
          {!logradouro && ' — informe o logradouro'}
        </p>
      );
    }
    return (
      <p {...base} className="cep-status erro-campo">
        {consulta.fase === 'inexistente'
          ? 'CEP não encontrado. Confira o número digitado.'
          : (consulta.mensagem ?? 'Não foi possível verificar o CEP agora.')}
        {consulta.fase === 'indisponivel' && (
          <>
            {' '}
            <button type="button" className="link-botao" onClick={tentarDeNovo}>
              Tentar novamente
            </button>
          </>
        )}
      </p>
    );
  }
  async function vincularCliente() {
    if (busy || !staff || cliente === (result.data?.clientId ?? '')) return;
    if (!iniciar('Atualizando cliente da usina...')) return;
    setErro('');
    try {
      await api(`/plants/${id}/client`, { metodo: 'PATCH', corpo: { clientId: cliente || null } });
      setAviso('Cliente atualizado.');
      result.reload();
    } catch (e) {
      setErro(mensagem(e));
    } finally {
      finalizar();
    }
  }
  async function excluir() {
    if (!podeExcluir || !confirmacao.current?.open || !iniciar('Excluindo usina...')) return;
    setErroExclusao('');
    try {
      await api(`/plants/${id}`, { metodo: 'DELETE' });
      navigate('/usinas', { replace: true, state: { usinaExcluida: true } });
    } catch (error) {
      setErroExclusao(mensagem(error));
    } finally {
      finalizar();
    }
  }
  if (nova && !staff) return <p role="alert">Cadastro permitido somente à equipe.</p>;
  return (
    <div className="catalogo-usinas">
      <Titulo titulo={nova ? 'Cadastro de usina' : (result.data?.name ?? 'Detalhes da usina')}>
        <Link to="/usinas">Voltar às usinas</Link>
        {!nova && (
          <>
            <Link to={`/relatorios?usina=${id}`}>Relatórios</Link>
          </>
        )}
      </Titulo>
      <Estado {...result} />
      {busy && <Carregamento mensagem={processando} />}
      <Feedback erro={erro} />
      <Feedback aviso={aviso} />
      {inversoresNaoSalvos.length > 0 && (
        <div className="erro" role="alert">
          <p>
            A usina foi cadastrada, mas estes inversores <strong>não foram salvos</strong>. Adicione-os na
            seção &quot;Inversores&quot; abaixo:
          </p>
          <ul>
            {inversoresNaoSalvos.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      )}
      {(nova || result.data) && (
        <section className="cartao">
          <h2>Informações cadastrais e técnicas</h2>
          {result.data?.integration?.provider === 'DEMO' && (
            <p className="aviso-simulacao">Fonte DEMO: leituras simuladas.</p>
          )}
          {staff && (
            <p className="sutil ajuda-form">
              {nova
                ? 'Os campos marcados com * são obrigatórios. Informe o CEP para preencher o endereço.'
                : 'Altere somente o que for necessário. Ao mudar um campo obrigatório, ele não pode ficar vazio.'}
            </p>
          )}
          {faltantes.length > 0 && (
            <p className="aviso-cadastro" role="note">
              Cadastro incompleto: faltam {faltantes.join(', ')}. Preencha para regularizar; nenhum dado
              existente foi alterado.
            </p>
          )}
          <form className="form-usina" onSubmit={salvar} aria-busy={busy} noValidate>
            <fieldset className="form-secao" disabled={!staff || busy}>
              <legend>Identificação e operação</legend>
              {fields
                .filter(([key]) =>
                  [
                    'name',
                    'capacityKwp',
                    'nominalPowerKw',
                    'moduleTiltDegrees',
                    'operationStartDate',
                  ].includes(key),
                )
                .map(campo)}
              <div className="campo-form">
                <label className={nova ? 'obrigatorio' : undefined}>
                  Tipo de instalação
                  <select
                    id="campo-installationType"
                    required={nova}
                    aria-invalid={mostrar('installationType') ? true : undefined}
                    aria-describedby={mostrar('installationType') ? 'erro-installationType' : undefined}
                    value={values.installationType ?? ''}
                    onBlur={() => tocar('installationType')}
                    onChange={(e) => alterar('installationType', e.target.value)}
                  >
                    <option value="">{nova ? 'Selecione' : 'Não informado'}</option>
                    {TIPOS_DE_INSTALACAO.map(({ valor, rotulo }) => (
                      <option key={valor} value={valor}>
                        {rotulo}
                      </option>
                    ))}
                    {/* Registro antigo com tipo descontinuado: continua visível, mas não pode ser escolhido de novo. */}
                    {values.installationType && values.installationType in TIPOS_DESCONTINUADOS && (
                      <option value={values.installationType}>
                        {TIPOS_DESCONTINUADOS[values.installationType]} (descontinuado)
                      </option>
                    )}
                  </select>
                </label>
                {mostrar('installationType') && (
                  <small id="erro-installationType" className="erro-campo" role="alert">
                    {mostrar('installationType')}
                  </small>
                )}
              </div>
            </fieldset>
            <fieldset className="form-secao" disabled={!staff || busy}>
              <legend>Endereço</legend>
              {fields
                .filter(([key]) =>
                  ['postalCode', 'street', 'addressNumber', 'addressComplement', 'city'].includes(key),
                )
                .map(campo)}
              <div className="campo-form">
                <label className={nova ? 'obrigatorio' : undefined}>
                  UF
                  <select
                    id="campo-state"
                    required={nova}
                    disabled={cepVerificado}
                    aria-invalid={mostrar('state') ? true : undefined}
                    aria-describedby={mostrar('state') ? 'erro-state' : undefined}
                    value={values.state ?? ''}
                    onBlur={() => tocar('state')}
                    onChange={(e) => alterar('state', e.target.value)}
                  >
                    <option value="">{nova ? 'Selecione' : 'Não informado'}</option>
                    {values.state && !UFS.includes(values.state) && <option>{values.state}</option>}
                    {UFS.map((uf) => (
                      <option key={uf}>{uf}</option>
                    ))}
                  </select>
                </label>
                {cepVerificado && <small className="sutil">Definida pelo CEP</small>}
                {mostrar('state') && (
                  <small id="erro-state" className="erro-campo" role="alert">
                    {mostrar('state')}
                  </small>
                )}
              </div>
            </fieldset>
            <fieldset className="form-secao" disabled={!staff || busy}>
              <legend>Coordenadas</legend>
              <p className="sutil form-linha">Informe latitude e longitude juntas, em graus decimais.</p>
              {fields.filter(([key]) => ['latitude', 'longitude'].includes(key)).map(campo)}
            </fieldset>
            <fieldset className="form-secao" disabled={!staff || busy}>
              <legend>Observações</legend>
              <label>
                Observações técnicas
                <textarea
                  maxLength={5000}
                  value={values.technicalNotes ?? ''}
                  onChange={(e) => setValues({ ...values, technicalNotes: e.target.value })}
                />
              </label>
            </fieldset>
            {nova && staff && (
              <InversoresNovos
                itens={inversoresNovos}
                catalogo={catalogoDeInversores.data?.itens ?? []}
                definitivo={catalogoDeInversores.data?.definitivo ?? true}
                mostrarErros={tentouEnviar}
                desabilitado={!staff || busy}
                aoMudar={setInversoresNovos}
              />
            )}
            {nova && (
              <div className="form-linha">
                <label>
                  Pesquisar cliente
                  <input
                    disabled={busy}
                    type="search"
                    value={buscaCliente}
                    onChange={(e) => setBuscaCliente(e.target.value)}
                    placeholder="Nome, e-mail ou CPF/CNPJ"
                  />
                </label>
                <label>
                  Cliente
                  <select
                    id="campo-clientId"
                    aria-label="Cliente responsável"
                    required
                    aria-invalid={mostrar('clientId') ? true : undefined}
                    aria-describedby={mostrar('clientId') ? 'erro-clientId' : undefined}
                    disabled={busy}
                    value={cliente}
                    onBlur={() => tocar('clientId')}
                    onChange={(e) => setCliente(e.target.value)}
                  >
                    <option value="">Selecione um cliente responsável</option>
                    {clientes
                      .filter(
                        (c) =>
                          c.id === cliente ||
                          [c.name, c.email, c.document].some((value) =>
                            value
                              ?.toLocaleLowerCase('pt-BR')
                              .includes(buscaCliente.toLocaleLowerCase('pt-BR')),
                          ),
                      )
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                  </select>
                </label>
                {mostrar('clientId') && (
                  <small id="erro-clientId" className="erro-campo" role="alert">
                    {mostrar('clientId')}
                  </small>
                )}
                <button type="button" disabled={busy} onClick={() => setMostrarNovoCliente(true)}>
                  Cadastrar novo cliente
                </button>
              </div>
            )}
            {staff && (
              <div className="acoes-form">
                <button
                  className={nova ? 'botao' : 'botao salvar-usina'}
                  disabled={busy || (!nova && !alterado)}
                >
                  {processando === 'Salvando usina...' ? 'Salvando…' : 'Salvar usina'}
                </button>
                {nova ? (
                  <Link className="botao-secundario" to="/usinas">
                    Cancelar
                  </Link>
                ) : (
                  <button
                    type="button"
                    disabled={busy || !alterado}
                    onClick={() => {
                      setValues({ ...original });
                      setErro('');
                    }}
                  >
                    Desfazer alterações
                  </button>
                )}
                {!nova && (
                  <span className="sutil">
                    {alterado ? 'Alterações ainda não salvas.' : 'Dados atualizados.'}
                  </span>
                )}
              </div>
            )}
          </form>
        </section>
      )}
      {!nova && result.data && (
        <section className="cartao">
          <h2>Vínculo comercial</h2>
          <p>{result.data.client?.name ?? 'Sem cliente vinculado'}</p>
          {staff && (
            <div className="filtros">
              <label>
                Cliente responsável
                <select disabled={busy} value={cliente} onChange={(e) => setCliente(e.target.value)}>
                  <option value="" disabled>
                    Selecione um cliente responsável
                  </option>
                  {clientes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                disabled={busy || !cliente || cliente === (result.data.clientId ?? '')}
                onClick={() => void vincularCliente()}
              >
                Atualizar cliente
              </button>
            </div>
          )}
          <p className="sutil">
            Origem: {rotulo(result.data.origin)} · Monitoramento: {rotulo(result.data.monitoring)} · Última
            leitura:{' '}
            {result.data.lastDataAt ? new Date(result.data.lastDataAt).toLocaleString('pt-BR') : 'Sem dados'}
          </p>
        </section>
      )}
      {!nova && admin && result.data && !result.data.integrationId && (
        <section className="cartao">
          <h2>Dados de demonstração</h2>
          <p>
            Gera leituras simuladas para esta usina, sem depender de uma plataforma de fabricante: os últimos
            30 dias de histórico e novas leituras a cada sincronização, usando a potência instalada da usina.
          </p>
          <p className="aviso-simulacao">Todos os dados ficam marcados como simulados.</p>
          {!result.data.capacityKwp && (
            <p className="sutil">
              Informe e salve a potência instalada (kWp) da usina para gerar dados de demonstração.
            </p>
          )}
          {alterado && <p className="sutil">Salve ou desfaça as alterações pendentes antes de continuar.</p>}
          <button
            type="button"
            disabled={busy || alterado || !result.data.capacityKwp}
            onClick={() =>
              pedir({
                titulo: 'Gerar dados de demonstração?',
                mensagem: (
                  <>
                    <p>
                      Gerar dados simulados para <strong>{result.data?.name}</strong> com{' '}
                      {result.data?.capacityKwp} kWp de potência instalada?
                    </p>
                    <p>
                      Serão criadas leituras dos últimos 30 dias e a usina passará a receber novas leituras a
                      cada sincronização. Para parar, use Desvincular na lista de usinas.
                    </p>
                  </>
                ),
                rotulo: 'Confirmar geração',
                acao: () => void gerarDemonstracao(),
              })
            }
          >
            Gerar dados de demonstração
          </button>
        </section>
      )}
      {nova && staff && mostrarNovoCliente && (
        <dialog
          ref={novoCliente}
          className="cartao confirmar-exclusao"
          aria-labelledby="novo-cliente-titulo"
          onClose={() => setMostrarNovoCliente(false)}
          onCancel={(event) => {
            if (clienteOcupado) event.preventDefault();
          }}
        >
          <h2 id="novo-cliente-titulo">Cadastrar novo cliente</h2>
          <CadastroCliente
            onOcupado={setClienteOcupado}
            onCancelar={() => novoCliente.current?.close()}
            onCriado={(created) => {
              setClientes((current) => [...current.filter((c) => c.id !== created.id), created]);
              setCliente(created.id);
              setErro('');
              setBuscaCliente('');
              novoCliente.current?.close();
              setAviso(
                `Cliente e conta cadastrados. ${created.firstAccess ?? 'O cliente pode definir a senha por Recuperar senha.'}`,
              );
            }}
          />
        </dialog>
      )}
      {podeExcluir && (
        <section className="cartao">
          <button
            type="button"
            className="botao excluir-usina"
            disabled={busy}
            onClick={() => {
              setErroExclusao('');
              confirmacao.current?.showModal();
            }}
          >
            Excluir usina
          </button>
          <dialog
            ref={confirmacao}
            className="cartao confirmar-exclusao"
            aria-labelledby="exclusao-titulo"
            aria-describedby="exclusao-descricao"
            onCancel={(e) => {
              if (busy) e.preventDefault();
            }}
          >
            <h2 id="exclusao-titulo">Excluir usina permanentemente?</h2>
            <div id="exclusao-descricao">
              <p>
                Você está prestes a excluir a usina <strong>{result.data?.name}</strong>.
              </p>
              <p>
                Esta operação removerá permanentemente a usina e todos os seus dados relacionados, incluindo
                inversores, medições, alarmes, configurações e históricos.
              </p>
              <p>Essa ação não poderá ser desfeita.</p>
              {(alterado || cliente !== (result.data?.clientId ?? '')) && (
                <p role="alert">Existem alterações não salvas que serão descartadas ao excluir.</p>
              )}
            </div>
            <Feedback erro={erroExclusao} />
            {busy && <Carregamento mensagem={processando} />}
            <div className="acoes-form">
              <button type="button" autoFocus disabled={busy} onClick={() => confirmacao.current?.close()}>
                Cancelar
              </button>
              <button
                type="button"
                className="botao excluir-usina"
                disabled={busy}
                onClick={() => void excluir()}
              >
                {busy ? 'Excluindo…' : 'Excluir definitivamente'}
              </button>
            </div>
          </dialog>
        </section>
      )}
      {!nova && result.data && id && <InversoresDaUsina plantId={id} />}
      {dialogo}
    </div>
  );
}

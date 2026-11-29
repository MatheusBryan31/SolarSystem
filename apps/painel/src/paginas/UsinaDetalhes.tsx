import { Carregamento, useOperacao } from '../componentes/Carregamento';
import { useConfirmacao } from '../componentes/Confirmacao';
import { Feedback, Estado, mensagem, rotulo, Titulo, UFS, useDados } from '../componentes/Dados';

import { useEffect, useRef, useState, type FormEvent, type InputHTMLAttributes } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { api, listarTudo } from '../api';
import { useAuth } from '../auth';

import type { Usina } from '../tipos';
import { CadastroCliente } from '../componentes/CadastroCliente';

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
  const staff = usuario?.role !== 'CLIENT';
  const admin = usuario?.role === 'ADMIN';
  const { pedir, dialogo } = useConfirmacao();
  const alterado = Object.keys(values).some((key) => values[key] !== original[key]);
  const limites: Record<string, InputHTMLAttributes<HTMLInputElement>> = {
    name: { minLength: 2, maxLength: 160 },
    city: { maxLength: 120 },
    capacityKwp: { min: 0 },
    nominalPowerKw: { min: 0 },
    moduleTiltDegrees: { min: 0, max: 90 },
    latitude: { min: -90, max: 90 },
    longitude: { min: -180, max: 180 },
    operationStartDate: { min: '0001-01-01', max: new Date().toISOString().slice(0, 10) },
    postalCode: { pattern: '[0-9]{5}-?[0-9]{3}' },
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
    if (!iniciar('Salvando usina...')) return;
    setErro('');
    setAviso('');
    try {
      if (nova && !cliente) throw new Error('Selecione um cliente responsável.');
      if ((nova || values.name !== original.name) && (values.name ?? '').trim().length < 2)
        throw new Error('Informe um nome com pelo menos 2 caracteres.');
      if (!!values.latitude !== !!values.longitude)
        throw new Error('Informe latitude e longitude juntas, ou remova ambas.');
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
          body[key] = value === '' ? null : type === 'number' ? Number(value) : value;
      }
      if (nova) body.clientId = cliente;
      if (!nova && Object.keys(body).length === 1) throw new Error('Nenhuma informação alterada.');
      const saved = await api<Usina>(nova ? '/plants' : `/plants/${id}`, {
        metodo: nova ? 'POST' : 'PATCH',
        corpo: body,
      });
      setAviso('Usina salva.');
      if (nova) navigate(`/usinas/${saved.id}`, { replace: true, state: { usinaCriada: true } });
      else result.reload();
    } catch (error) {
      setErro(mensagem(error));
    } finally {
      finalizar();
    }
  }
  function campo([key, label, type]: (typeof fields)[number]) {
    return (
      <label key={key}>
        {label}
        <input
          type={type}
          step={type === 'number' ? 'any' : undefined}
          {...(nova || values[key] !== original[key] ? limites[key] : {})}
          required={key === 'name'}
          placeholder={key === 'postalCode' ? '00000-000' : undefined}
          inputMode={key === 'postalCode' ? 'numeric' : undefined}
          value={values[key] ?? ''}
          onChange={(e) => setValues({ ...values, [key]: e.target.value })}
        />
      </label>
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
            <Link to={`/inversores?usina=${id}`}>Inversores</Link>
            <Link to={`/relatorios?usina=${id}`}>Relatórios</Link>
          </>
        )}
      </Titulo>
      <Estado {...result} />
      {busy && <Carregamento mensagem={processando} />}
      <Feedback erro={erro} />
      <Feedback aviso={aviso} />
      {(nova || result.data) && (
        <section className="cartao">
          <h2>Informações cadastrais e técnicas</h2>
          {result.data?.integration?.provider === 'DEMO' && (
            <p className="aviso-simulacao">Fonte DEMO: leituras simuladas.</p>
          )}
          {staff && (
            <p className="sutil ajuda-form">O nome da usina é obrigatório. Os demais campos são opcionais.</p>
          )}
          <form className="form-usina" onSubmit={salvar} aria-busy={busy}>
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
              <label>
                Tipo de instalação
                <select
                  value={values.installationType ?? ''}
                  onChange={(e) => setValues({ ...values, installationType: e.target.value })}
                >
                  <option value="">Não informado</option>
                  {[
                    ['GROUND', 'Solo'],
                    ['ROOFTOP', 'Telhado'],
                    ['HYBRID', 'Híbrida'],
                    ['CARPORT', 'Carport'],
                    ['FLOATING', 'Flutuante'],
                    ['OTHER', 'Outro'],
                  ].map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </fieldset>
            <fieldset className="form-secao" disabled={!staff || busy}>
              <legend>Endereço</legend>
              {fields
                .filter(([key]) =>
                  ['postalCode', 'street', 'addressNumber', 'addressComplement', 'city'].includes(key),
                )
                .map(campo)}
              <label>
                UF
                <select
                  value={values.state ?? ''}
                  onChange={(e) => setValues({ ...values, state: e.target.value })}
                >
                  <option value="">Não informado</option>
                  {values.state && !UFS.includes(values.state) && <option>{values.state}</option>}
                  {UFS.map((uf) => (
                    <option key={uf}>{uf}</option>
                  ))}
                </select>
              </label>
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
                    aria-label="Cliente responsável"
                    required
                    disabled={busy}
                    value={cliente}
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
      {dialogo}
    </div>
  );
}

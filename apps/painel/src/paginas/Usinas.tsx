import { Carregamento, useOperacao } from '../componentes/Carregamento';
import { useConfirmacao } from '../componentes/Confirmacao';
import { PainelEdicao, Feedback, Estado, Paginacao, rotulo, useDados, mensagem } from '../componentes/Dados';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';

import { api, listarTudo } from '../api';
import { useAuth } from '../auth';
import type { Descoberta, Integracao, Pagina, Usina } from '../tipos';
import { statusDaUsina } from '../componentes/statusUsina';
import * as fmt from '../formatos';

const campos = ['name', 'city', 'state', 'capacityKwp'] as const;
type Campo = (typeof campos)[number];
const rotulos: Record<Campo, string> = {
  name: 'Nome',
  city: 'Cidade',
  state: 'UF',
  capacityKwp: 'Capacidade (kWp)',
};
const monitoramento: Record<Usina['monitoring'], string> = {
  ACTIVE: 'Leitura atual',
  UNLINKED: 'Sem vínculo',
  PAUSED: 'Pausado',
  WAITING: 'Aguardando leitura',
  STALE: 'Leitura antiga',
};
interface Editor {
  plant: Usina;
  values: Record<Campo, string>;
  useRemote: Campo[];
}

interface VinculoHistorico {
  id: string;
  integrationId: string;
  externalId: string;
  state: 'ACTIVE' | 'DETACHED';
  integration: { name: string; enabled: boolean; archivedAt: string | null };
}

export function Usinas() {
  const { ocupado: busy, mensagem: processando, iniciar, finalizar } = useOperacao();
  const { usuario } = useAuth();
  const staff = usuario?.role !== 'CLIENT';
  const admin = usuario?.role === 'ADMIN';
  const [usinas, setUsinas] = useState<Usina[]>([]);
  const [pagina, setPagina] = useState(1),
    [busca, setBusca] = useState(''),
    [status, setStatus] = useState(''),
    [filtroCliente, setFiltroCliente] = useState(''),
    [total, setTotal] = useState(0),
    [loading, setLoading] = useState(true);
  const generation = useRef(0);
  const dadosIntegracoes = useDados<Integracao[]>(staff ? '/integrations' : null);
  const integracoes = dadosIntegracoes.data ?? [];
  const [integrationId, setIntegrationId] = useState('');
  const [descobertas, setDescobertas] = useState<Descoberta[]>([]);
  const [carregandoDescobertas, setCarregandoDescobertas] = useState(false);
  const [destinos, setDestinos] = useState<Record<string, string>>({});
  const [clientes, setClientes] = useState<{ id: string; name: string }[]>([]);
  const [clientesNovas, setClientesNovas] = useState<Record<string, string>>({});
  const [buscaCliente, setBuscaCliente] = useState('');
  const [editor, setEditor] = useState<Editor | null>(null);
  const [historico, setHistorico] = useState<{ plant: Usina; itens: VinculoHistorico[] } | null>(null);
  const [erro, setErro] = useState('');
  const { pedir, dialogo } = useConfirmacao();
  const [selecionadas, setSelecionadas] = useState<Set<string>>(new Set());
  const [clienteLote, setClienteLote] = useState('');
  const [buscaLote, setBuscaLote] = useState('');
  const local = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    let active = true;
    if (staff)
      void listarTudo<{ id: string; name: string }>('/clients')
        .then((items) => {
          if (active) setClientes(items);
        })
        .catch((error: unknown) => {
          if (active) setErro(mensagem(error));
        });
    return () => {
      active = false;
    };
  }, [staff]);
  const [aviso, setAviso] = useState(local.state?.usinaExcluida ? 'Usina excluída com sucesso.' : '');
  useEffect(() => {
    if (local.state?.usinaExcluida) navigate(local.pathname + local.search, { replace: true, state: null });
  }, [local, navigate]);

  async function carregar() {
    const current = ++generation.current;
    setLoading(true);
    try {
      const plants = await api<Pagina<Usina>>(
        `/plants?pagina=${pagina}&porPagina=20&busca=${encodeURIComponent(busca)}${status ? `&status=${status}` : ''}${staff && filtroCliente ? `&clientId=${filtroCliente}` : ''}`,
      );
      if (current !== generation.current) return;
      setUsinas(plants.itens);
      setTotal(plants.total);
      setErro('');
    } catch (error) {
      if (current === generation.current) throw error;
    } finally {
      if (current === generation.current) setLoading(false);
    }
  }
  useEffect(() => {
    void carregar().catch((e: unknown) => setErro(e instanceof Error ? e.message : 'Falha ao carregar'));
    return () => {
      generation.current++;
    };
  }, [usuario?.id, pagina, busca, status, filtroCliente]);
  useEffect(() => {
    let active = true;
    setDescobertas([]);
    setSelecionadas(new Set());
    setCarregandoDescobertas(!!integrationId);
    if (integrationId)
      void listarTudo<Descoberta>(`/integrations/${integrationId}/discoveries`)
        .then((items) => {
          if (active) setDescobertas(items);
        })
        .catch((e: unknown) => {
          if (active) setErro(e instanceof Error ? e.message : 'Falha ao carregar descobertas');
        })
        .finally(() => {
          if (active) setCarregandoDescobertas(false);
        });
    return () => {
      active = false;
    };
  }, [integrationId]);

  async function executar(work: () => Promise<unknown>, sucesso: string, texto = 'Atualizando usinas...') {
    if (!iniciar(texto)) return;
    setErro('');
    setAviso('');
    try {
      await work();
      setEditor(null);
      setHistorico(null);
      await carregar();
      dadosIntegracoes.reload();
      if (integrationId)
        setDescobertas(await listarTudo<Descoberta>(`/integrations/${integrationId}/discoveries`));
      setAviso(sucesso);
    } catch (e) {
      setErro(
        e instanceof Error ? e.message : 'Não foi possível concluir. Recarregue antes de tentar novamente.',
      );
    } finally {
      finalizar();
    }
  }
  function editar(plant: Usina) {
    setEditor({
      plant,
      values: {
        name: plant.name,
        city: plant.city ?? '',
        state: plant.state ?? '',
        capacityKwp: plant.capacityKwp?.toString() ?? '',
      },
      useRemote: [],
    });
  }
  function salvar(event: FormEvent) {
    event.preventDefault();
    if (!editor) return;
    const values: Record<string, unknown> = {};
    for (const key of campos) {
      if (editor.useRemote.includes(key)) continue;
      if (editor.values[key] === (editor.plant[key]?.toString() ?? '')) continue;
      values[key] =
        key === 'capacityKwp'
          ? editor.values[key] === ''
            ? null
            : Number(editor.values[key])
          : editor.values[key].trim() || null;
    }
    const plant = editor.plant;
    if (!Object.keys(values).length && !editor.useRemote.length) {
      setAviso('Nenhuma alteração para salvar.');
      return;
    }
    void executar(
      () =>
        api(`/plants/${plant.id}`, {
          metodo: 'PATCH',
          corpo: { ...values, revision: plant.revision, useRemote: editor.useRemote },
        }),
      'Cadastro salvo.',
      'Salvando usina...',
    );
  }
  // Importa várias descobertas para o mesmo cliente. Cada importação é uma transação própria
  // na API: se uma falhar, as demais continuam e o resumo final lista o que não entrou.
  async function importarLote(itens: Descoberta[], clientId: string) {
    let importadas = 0;
    const falhas: string[] = [];
    await executar(
      async () => {
        for (const item of itens) {
          try {
            await api(`/integrations/${integrationId}/discoveries/${item.id}/import`, {
              metodo: 'POST',
              corpo: { revision: item.revision, clientId },
            });
            importadas++;
          } catch (e) {
            falhas.push(`${item.snapshot.name} (${mensagem(e)})`);
          }
        }
      },
      'Importação em lote concluída.',
      'Importando usinas...',
    );
    setSelecionadas(new Set());
    if (falhas.length) {
      setAviso('');
      setErro(`${importadas} importada(s); ${falhas.length} não importada(s): ${falhas.join('; ')}`);
    } else if (importadas > 0) {
      setAviso(`${importadas} usina(s) importada(s).`);
    }
  }
  const integration = integracoes.find((item) => item.id === integrationId);
  const lote = descobertas.filter((item) => selecionadas.has(item.id));
  const clientesDoLote = clientes.filter(
    (cliente) =>
      cliente.id === clienteLote ||
      cliente.name.toLocaleLowerCase('pt-BR').includes(buscaLote.toLocaleLowerCase('pt-BR')),
  );
  function confirmarLote() {
    const cliente = clientes.find((item) => item.id === clienteLote);
    if (!lote.length || !cliente) return;
    const itens = lote;
    pedir({
      titulo: `Importar ${itens.length} usina(s) como novas?`,
      mensagem: (
        <>
          <p>
            As usinas abaixo serão importadas para <strong>{cliente.name}</strong>. Confirme que nenhuma
            corresponde a um cadastro existente.
          </p>
          <ul>
            {itens.slice(0, 5).map((item) => (
              <li key={item.id}>{item.snapshot.name}</li>
            ))}
          </ul>
          {itens.length > 5 && <p>e mais {itens.length - 5}.</p>}
        </>
      ),
      rotulo: `Confirmar importação de ${itens.length}`,
      acao: () => void importarLote(itens, cliente.id),
    });
  }
  return (
    <div className="catalogo-usinas">
      <header className="catalogo-heading">
        <div>
          <h1>Usinas</h1>
          <p className="sutil">Cadastro único, com dados manuais preservados.</p>
        </div>
        {staff && (
          <Link className="botao" to="/usinas/cadastro">
            Cadastrar usina
          </Link>
        )}
      </header>
      {erro && (
        <p className="erro" role="alert">
          {erro}{' '}
          <button
            type="button"
            disabled={busy}
            onClick={() => void executar(carregar, 'Dados recarregados.')}
          >
            Recarregar
          </button>
        </p>
      )}
      {busy && <Carregamento mensagem={processando} />}
      <Feedback aviso={aviso} />
      {editor && (
        <PainelEdicao titulo={`Editar dados principais de ${editor.plant.name}`}>
          <p className="ajuda-form">
            <Link to={`/usinas/${editor.plant.id}`}>
              Editar cadastro completo, endereço e informações técnicas
            </Link>
          </p>
          <form className="catalogo-form" onSubmit={salvar}>
            {campos.map((key) => (
              <div key={key} role="group" aria-label={`Campo ${rotulos[key]}`}>
                <label>
                  {rotulos[key]}
                  <input
                    required={key === 'name' && !editor.useRemote.includes(key)}
                    disabled={busy || editor.useRemote.includes(key)}
                    type={key === 'capacityKwp' ? 'number' : 'text'}
                    min={key === 'capacityKwp' ? 0 : undefined}
                    step={key === 'capacityKwp' ? 'any' : undefined}
                    maxLength={key === 'state' ? 2 : key === 'city' ? 120 : 160}
                    value={editor.values[key]}
                    onChange={(e) =>
                      setEditor({
                        ...editor,
                        values: {
                          ...editor.values,
                          [key]: key === 'state' ? e.target.value.toUpperCase() : e.target.value,
                        },
                      })
                    }
                  />
                </label>
                <small>
                  Origem atual:{' '}
                  {editor.plant.metadataSources[key] === 'MANUAL' ? 'manual' : 'plataforma/não informado'}
                </small>
                {editor.plant.integrationId && (
                  <label className="catalogo-check">
                    <input
                      type="checkbox"
                      checked={editor.useRemote.includes(key)}
                      disabled={busy}
                      onChange={(e) =>
                        setEditor({
                          ...editor,
                          useRemote: e.target.checked
                            ? [...editor.useRemote, key]
                            : editor.useRemote.filter((value) => value !== key),
                        })
                      }
                    />{' '}
                    Usar valor da plataforma
                  </label>
                )}
              </div>
            ))}
            <div className="catalogo-actions">
              <button className="botao" disabled={busy}>
                {busy ? 'Salvando…' : 'Salvar'}
              </button>
              <button type="button" disabled={busy} onClick={() => setEditor(null)}>
                Cancelar
              </button>
            </div>
          </form>
        </PainelEdicao>
      )}
      <section className="cartao lista-usinas">
        <header className="lista-cabeca">
          <h2>Cadastros ({total})</h2>
        </header>
        <form
          className="lista-filtros"
          role="search"
          aria-label="Filtrar usinas"
          onSubmit={(e) => e.preventDefault()}
        >
          <label className="lista-busca">
            Buscar usina
            <input
              type="search"
              placeholder="Nome ou cidade"
              value={busca}
              onChange={(e) => {
                setBusca(e.target.value);
                setPagina(1);
              }}
            />
          </label>
          <label>
            Status
            <select
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPagina(1);
              }}
            >
              <option value="">Todos</option>
              {['ONLINE', 'WARNING', 'FAULT', 'OFFLINE', 'UNKNOWN'].map((s) => (
                <option key={s} value={s}>
                  {rotulo(s)}
                </option>
              ))}
            </select>
          </label>
          {staff && (
            <label>
              Cliente
              <select
                value={filtroCliente}
                onChange={(e) => {
                  setFiltroCliente(e.target.value);
                  setPagina(1);
                }}
              >
                <option value="">Todos os clientes</option>
                {clientes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {(busca || status || filtroCliente) && (
            <button
              type="button"
              className="lista-limpar"
              onClick={() => {
                setBusca('');
                setStatus('');
                setFiltroCliente('');
                setPagina(1);
              }}
            >
              Limpar filtros
            </button>
          )}
        </form>
        {loading && !busy && <Carregamento mensagem="Carregando usinas..." />}
        {!loading && !erro && !usinas.length && (
          <p className="estado-vazio">
            {busca || status || filtroCliente
              ? 'Nenhuma usina encontrada com estes filtros.'
              : 'Nenhuma usina cadastrada.'}
          </p>
        )}
        {usinas.length > 0 && (
          <div className="tabela-rolagem tabela-usinas" aria-busy={loading}>
            <table>
              <caption className="so-leitor">Lista de usinas cadastradas</caption>
              <thead>
                <tr>
                  <th scope="col">Usina</th>
                  {staff && <th scope="col">Cliente</th>}
                  <th scope="col">Cidade / UF</th>
                  <th scope="col" className="num">
                    Potência
                  </th>
                  <th scope="col">Status</th>
                  <th scope="col" className="num">
                    Geração hoje
                  </th>
                  <th scope="col">Ações</th>
                </tr>
              </thead>
              <tbody>
                {usinas.map((plant) => {
                  const st = statusDaUsina(plant.status);
                  const lugar = [plant.city, plant.state].filter(Boolean).join(' / ');
                  return (
                    <tr key={plant.id}>
                      <td data-rotulo="Usina" className="usina-nome">
                        <Link to={`/usinas/${plant.id}`} title={plant.name}>
                          {plant.name}
                        </Link>
                        {plant.integration?.provider === 'DEMO' && (
                          <span className="selo-demo">Leituras simuladas · DEMO</span>
                        )}
                        <small>
                          {plant.origin === 'MANUAL' ? 'Cadastro manual' : 'Importada'} ·{' '}
                          {monitoramento[plant.monitoring]}
                        </small>
                      </td>
                      {staff && (
                        <td data-rotulo="Cliente" title={plant.client?.name}>
                          {plant.client?.name ?? 'Não vinculado'}
                        </td>
                      )}
                      <td data-rotulo="Cidade / UF">{lugar || 'Não informada'}</td>
                      <td data-rotulo="Potência" className="num">
                        {plant.capacityKwp == null ? '—' : fmt.capacidade(plant.capacityKwp)}
                      </td>
                      <td data-rotulo="Status">
                        <span className={`selo-status ${st.classe}`}>{st.rotulo}</span>
                      </td>
                      <td data-rotulo="Geração hoje" className="num">
                        {plant.todayEnergyKwh == null ? '—' : fmt.energia(plant.todayEnergyKwh)}
                      </td>
                      <td data-rotulo="Ações" className="acoes-linha">
                        <Link className="link-acao" to={`/usinas/${plant.id}`}>
                          Detalhes
                          <span className="so-leitor"> de {plant.name}</span>
                        </Link>
                        {staff && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setErro('');
                              setAviso('');
                              editar(plant);
                            }}
                          >
                            Editar
                          </button>
                        )}
                        {admin && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              if (!iniciar('Carregando vínculos...')) return;
                              void api<VinculoHistorico[]>(`/plants/${plant.id}/external-links`)
                                .then((itens) => setHistorico({ plant, itens }))
                                .catch((e: unknown) =>
                                  setErro(e instanceof Error ? e.message : 'Falha ao consultar vínculos'),
                                )
                                .finally(() => finalizar());
                            }}
                          >
                            Ver vínculos
                          </button>
                        )}
                        {admin && plant.integrationId && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              pedir({
                                titulo: 'Desvincular usina?',
                                mensagem: (
                                  <p>
                                    Desvincular <strong>{plant.name}</strong>? Cadastro e histórico serão
                                    preservados; a coleta será interrompida.
                                  </p>
                                ),
                                rotulo: 'Confirmar desvinculação',
                                acao: () =>
                                  void executar(
                                    () =>
                                      api(`/plants/${plant.id}/external-link/detach`, {
                                        metodo: 'POST',
                                        corpo: {
                                          revision: plant.revision,
                                          reason: 'Desvinculação confirmada no painel',
                                        },
                                      }),
                                    'Usina desvinculada; identidade externa reservada.',
                                  ),
                              })
                            }
                          >
                            Desvincular
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <Paginacao pagina={pagina} total={total} mudar={setPagina} />
      </section>
      {historico && (
        <section className="cartao">
          <h2>Vínculos de {historico.plant.name}</h2>
          <p>Identidades desvinculadas permanecem reservadas a este cadastro.</p>
          {!historico.itens.length && <p>Nenhum vínculo registrado.</p>}
          <ul className="catalogo-lista">
            {historico.itens.map((link) => (
              <li key={link.id}>
                <div>
                  <strong>{link.integration.name}</strong>
                  <p>
                    {link.externalId} • {link.state === 'ACTIVE' ? 'Ativo' : 'Desvinculado'}
                  </p>
                </div>
                {link.state === 'DETACHED' && (
                  <button
                    disabled={
                      busy ||
                      !!historico.plant.integrationId ||
                      !link.integration.enabled ||
                      !!link.integration.archivedAt
                    }
                    onClick={() =>
                      pedir({
                        titulo: 'Reconectar usina?',
                        mensagem: (
                          <p>
                            Reconectar <strong>{historico.plant.name}</strong> a esta identidade? Os campos
                            manuais serão preservados.
                          </p>
                        ),
                        rotulo: 'Confirmar reconexão',
                        acao: () =>
                          void executar(
                            () =>
                              api(`/plants/${historico.plant.id}/external-link`, {
                                metodo: 'POST',
                                corpo: {
                                  integrationId: link.integrationId,
                                  externalId: link.externalId,
                                  revision: historico.plant.revision,
                                },
                              }),
                            'Vínculo reativado. Sincronize para receber novas leituras.',
                          ),
                      })
                    }
                  >
                    Reconectar
                  </button>
                )}
              </li>
            ))}
          </ul>
          <button onClick={() => setHistorico(null)}>Fechar vínculos</button>
        </section>
      )}
      {staff && (
        <section className="cartao">
          <h2>Descobertas de integração</h2>
          <Estado {...dadosIntegracoes} />
          <p className="sutil">
            Revise a identidade e o cadastro antes de importar ou vincular. Nomes iguais não comprovam que são
            a mesma usina.
          </p>
          <label>
            Integração
            <select
              aria-label="Integração"
              disabled={busy}
              value={integrationId}
              onChange={(e) => setIntegrationId(e.target.value)}
            >
              <option value="">Selecione</option>
              {integracoes.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                  {item.archivedAt ? ' (arquivada)' : !item.enabled ? ' (pausada)' : ''}
                </option>
              ))}
            </select>
          </label>
          {integration && (
            <div className="catalogo-actions">
              <button
                disabled={busy || !integration.enabled || !!integration.archivedAt}
                onClick={() =>
                  void executar(
                    () => api(`/integrations/${integrationId}/sync`, { metodo: 'POST' }),
                    'Coleta concluída. Revise as descobertas pendentes.',
                    'Sincronizando integração...',
                  )
                }
              >
                Sincronizar
              </button>
              {admin && !integration.archivedAt && (
                <button
                  disabled={busy}
                  onClick={() =>
                    void executar(
                      () =>
                        api(`/integrations/${integrationId}`, {
                          metodo: 'PATCH',
                          corpo: { revision: integration.revision, enabled: !integration.enabled },
                        }),
                      'Estado da integração atualizado.',
                    )
                  }
                >
                  {integration.enabled ? 'Pausar' : 'Reativar'}
                </button>
              )}
            </div>
          )}
          {admin && descobertas.length > 0 && (
            <div className="catalogo-lote" role="group" aria-label="Importação em lote">
              <label className="catalogo-check">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={lote.length === descobertas.length}
                  onChange={(e) =>
                    setSelecionadas(
                      e.target.checked ? new Set(descobertas.map((item) => item.id)) : new Set(),
                    )
                  }
                />{' '}
                Selecionar todas ({descobertas.length})
              </label>
              <label>
                Pesquisar cliente do lote
                <input
                  type="search"
                  disabled={busy}
                  value={buscaLote}
                  onChange={(event) => setBuscaLote(event.target.value)}
                />
              </label>
              <label>
                Cliente das selecionadas
                <select disabled={busy} value={clienteLote} onChange={(e) => setClienteLote(e.target.value)}>
                  <option value="">Selecione um cliente responsável</option>
                  {clientesDoLote.map((cliente) => (
                    <option key={cliente.id} value={cliente.id}>
                      {cliente.name}
                    </option>
                  ))}
                </select>
              </label>
              <button disabled={busy || !lote.length || !clienteLote} onClick={confirmarLote}>
                Importar selecionadas ({lote.length})
              </button>
            </div>
          )}
          <ul className="catalogo-lista">
            {descobertas.map((item) => (
              <li key={item.id}>
                <div>
                  {admin && (
                    <input
                      type="checkbox"
                      aria-label={`Selecionar ${item.snapshot.name}`}
                      disabled={busy}
                      checked={selecionadas.has(item.id)}
                      onChange={(e) =>
                        setSelecionadas((atual) => {
                          const novo = new Set(atual);
                          if (e.target.checked) novo.add(item.id);
                          else novo.delete(item.id);
                          return novo;
                        })
                      }
                    />
                  )}{' '}
                  <strong>{item.snapshot.name}</strong>
                  <p>
                    ID externo: {item.externalId} • {item.snapshot.capacityKwp ?? '—'} kWp •{' '}
                    {item.snapshot.city ?? 'Sem cidade'}
                  </p>
                  {admin && (
                    <>
                      <label>
                        Cadastro existente
                        <select
                          aria-label="Cadastro existente"
                          disabled={busy}
                          value={destinos[item.id] ?? ''}
                          onChange={(e) => setDestinos({ ...destinos, [item.id]: e.target.value })}
                        >
                          <option value="">Selecione para vincular</option>
                          {usinas
                            .filter((plant) => !plant.integrationId)
                            .map((plant) => (
                              <option key={plant.id} value={plant.id}>
                                {plant.name} • {plant.client?.name ?? 'Sem cliente'} •{' '}
                                {plant.capacityKwp ?? '—'} kWp
                              </option>
                            ))}
                        </select>
                      </label>
                      <div className="catalogo-actions">
                        <button
                          disabled={busy || !destinos[item.id]}
                          onClick={() => {
                            const target = usinas.find((plant) => plant.id === destinos[item.id]);
                            if (!target) return;
                            pedir({
                              titulo: 'Vincular a cadastro existente?',
                              mensagem: (
                                <p>
                                  Vincular <strong>{item.externalId}</strong> a <strong>{target.name}</strong>
                                  ? Os campos manuais e o cliente serão preservados.
                                </p>
                              ),
                              rotulo: 'Confirmar vínculo',
                              acao: () =>
                                void executar(
                                  () =>
                                    api(`/plants/${target.id}/external-link`, {
                                      metodo: 'POST',
                                      corpo: {
                                        integrationId,
                                        externalId: item.externalId,
                                        revision: target.revision,
                                        discoveryRevision: item.revision,
                                      },
                                    }),
                                  'Vínculo criado sem duplicar o cadastro.',
                                ),
                            });
                          }}
                        >
                          Vincular existente
                        </button>
                        <label>
                          Pesquisar cliente para importação
                          <input
                            type="search"
                            disabled={busy}
                            value={buscaCliente}
                            onChange={(event) => setBuscaCliente(event.target.value)}
                          />
                        </label>
                        <label>
                          Cliente da nova usina
                          <select
                            disabled={busy}
                            value={clientesNovas[item.id] ?? ''}
                            onChange={(event) =>
                              setClientesNovas({ ...clientesNovas, [item.id]: event.target.value })
                            }
                          >
                            <option value="">Selecione um cliente responsável</option>
                            {clientes
                              .filter(
                                (cliente) =>
                                  cliente.id === clientesNovas[item.id] ||
                                  cliente.name
                                    .toLocaleLowerCase('pt-BR')
                                    .includes(buscaCliente.toLocaleLowerCase('pt-BR')),
                              )
                              .map((cliente) => (
                                <option key={cliente.id} value={cliente.id}>
                                  {cliente.name}
                                </option>
                              ))}
                          </select>
                        </label>
                        <Link to="/clientes">Cadastrar novo cliente</Link>
                        <button
                          disabled={busy || !clientesNovas[item.id]}
                          onClick={() =>
                            pedir({
                              titulo: 'Importar como nova usina?',
                              mensagem: (
                                <p>
                                  Importar <strong>{item.snapshot.name}</strong> como nova? Confirme que não
                                  corresponde a um cadastro existente.
                                </p>
                              ),
                              rotulo: 'Confirmar importação',
                              acao: () =>
                                void executar(
                                  () =>
                                    api(`/integrations/${integrationId}/discoveries/${item.id}/import`, {
                                      metodo: 'POST',
                                      corpo: { revision: item.revision, clientId: clientesNovas[item.id] },
                                    }),
                                  'Usina importada.',
                                ),
                            })
                          }
                        >
                          Importar como nova
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {carregandoDescobertas && !busy && <Carregamento mensagem="Carregando descobertas..." />}
          {integrationId && !carregandoDescobertas && !erro && !descobertas.length && (
            <p>
              Sem descobertas pendentes. Identidades desvinculadas continuam reservadas e não são importadas
              novamente.
            </p>
          )}
        </section>
      )}
      {dialogo}
    </div>
  );
}

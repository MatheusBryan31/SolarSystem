import { Carregamento, useOperacao } from '../componentes/Carregamento';
import {
  rotulo,
  PainelEdicao,
  Feedback,
  Estado,
  dataHora,
  mensagem,
  Paginacao,
  Titulo,
  useDados,
} from '../componentes/Dados';

import { useState } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';

import type { Alerta, Pagina } from '../tipos';
export function Alarmes() {
  const { ocupado: busy, mensagem: processando, iniciar, finalizar } = useOperacao();
  const { usuario } = useAuth();
  const [status, setStatus] = useState(''),
    [tipo, setTipo] = useState(''),
    [pagina, setPagina] = useState(1),
    [busca, setBusca] = useState(''),
    [erro, setErro] = useState(''),
    [aviso, setAviso] = useState('');
  const result = useDados<Pagina<Alerta>>(
    `/alerts?pagina=${pagina}&porPagina=20${status ? `&status=${status}` : ''}${tipo ? `&type=${tipo}` : ''}`,
  );
  const [historyId, setHistoryId] = useState(''),
    [historyPage, setHistoryPage] = useState(1),
    [resolve, setResolve] = useState<Alerta | null>(null),
    [reason, setReason] = useState('');
  const history = useDados<
    Pagina<{ id: string; status: string; createdAt: string; reason: string | null; isSimulated: boolean }>
  >(historyId ? `/alerts/${historyId}/history?pagina=${historyPage}&porPagina=20` : null);
  async function resolver(e: React.FormEvent) {
    e.preventDefault();
    if (!resolve) return;
    if (!iniciar('Resolvendo alarme...')) return;
    setErro('');
    setAviso('');
    try {
      await api(`/alerts/${resolve.id}/resolve`, { metodo: 'PATCH', corpo: { reason } });
      setResolve(null);
      setAviso('Alerta resolvido.');
      result.reload();
      history.reload();
    } catch (e) {
      setErro(mensagem(e));
    } finally {
      finalizar();
    }
  }
  async function reconhecer(item: Alerta) {
    if (!iniciar('Reconhecendo alarme...')) return;
    setErro('');
    setAviso('');
    try {
      await api(`/alerts/${item.id}/ack`, { metodo: 'PATCH' });
      setAviso('Alerta reconhecido.');
      result.reload();
    } catch (e) {
      setErro(mensagem(e));
    } finally {
      finalizar();
    }
  }
  return (
    <div className="catalogo-usinas">
      <Titulo titulo="Alarmes" />
      <section className="cartao filtros">
        <label>
          Tipo
          <select
            value={tipo}
            onChange={(e) => {
              setTipo(e.target.value);
              setPagina(1);
            }}
          >
            <option value="">Todos</option>
            {[
              ['PLANT_FAULT', 'Falha'],
              ['PLANT_OFFLINE', 'Sem comunicação'],
              ['GENERATION_ABNORMAL', 'Geração anormal'],
              ...(usuario?.role !== 'CLIENT' ? [['SYNC_FAILED', 'Falha de sincronização']] : []),
            ].map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Situação
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPagina(1);
            }}
          >
            <option value="">Todas</option>
            {[
              ['OPEN', 'Aberto'],
              ['ACKNOWLEDGED', 'Reconhecido'],
              ['RESOLVED', 'Resolvido'],
            ].map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          Filtrar mensagem nesta página
          <input value={busca} onChange={(e) => setBusca(e.target.value)} />
        </label>
        {(busca || tipo || status) && (
          <button
            type="button"
            onClick={() => {
              setBusca('');
              setTipo('');
              setStatus('');
              setPagina(1);
            }}
          >
            Limpar filtros
          </button>
        )}
      </section>
      <Estado {...result} />
      {busy && <Carregamento mensagem={processando} />}
      <Feedback erro={erro} aviso={aviso} />
      {result.data && (
        <section className="cartao">
          <ul className="catalogo-lista">
            {result.data.itens
              .filter((a) => a.message.toLowerCase().includes(busca.toLowerCase()))
              .map((a) => (
                <li key={a.id}>
                  <div>
                    <strong>{a.plant?.name ?? 'Integração'}</strong>
                    <p>{a.message}</p>
                    {a.isSimulated && <p className="aviso-simulacao">SIMULADO · não gera e-mail</p>}
                    <small>
                      {rotulo(a.severity)} · {rotulo(a.status)} · {dataHora(a.openedAt)}
                    </small>
                  </div>
                  <div className="catalogo-actions">
                    <button
                      onClick={() => {
                        setHistoryId(a.id);
                        setHistoryPage(1);
                      }}
                    >
                      Histórico
                    </button>
                    {usuario?.role !== 'CLIENT' && a.status !== 'RESOLVED' && (
                      <button
                        disabled={busy}
                        onClick={() => {
                          setResolve(a);
                          setReason('');
                        }}
                      >
                        Resolver
                      </button>
                    )}
                    {usuario?.role !== 'CLIENT' && a.status === 'OPEN' && (
                      <button disabled={busy} onClick={() => void reconhecer(a)}>
                        Reconhecer
                      </button>
                    )}
                  </div>
                </li>
              ))}
          </ul>
          {!result.data.itens.length && <p>Nenhum alarme encontrado.</p>}
          {!!result.data.itens.length &&
            !result.data.itens.some((a) => a.message.toLowerCase().includes(busca.toLowerCase())) && (
              <p className="estado-vazio">Nenhuma mensagem corresponde ao filtro nesta página.</p>
            )}
          <Paginacao pagina={pagina} total={result.data.total} mudar={setPagina} />
        </section>
      )}
      {resolve && (
        <PainelEdicao titulo={'Resolver alerta'}>
          <p>
            A condição deve ter cessado, ou o monitoramento/política deve ter sido desativado após revisão. O
            servidor verifica essa condição.
          </p>
          <p>
            <strong>{resolve.plant?.name ?? 'Integração'}</strong> · {resolve.message}
          </p>
          <form className="catalogo-form" onSubmit={resolver} aria-busy={busy}>
            <fieldset className="campos-grade" disabled={busy}>
              <label>
                Motivo da resolução
                <input
                  required
                  minLength={3}
                  maxLength={500}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              <div className="acoes-form">
                <button className="botao" disabled={busy}>
                  Confirmar resolução
                </button>
                <button type="button" onClick={() => setResolve(null)}>
                  Cancelar
                </button>
              </div>
            </fieldset>
          </form>
        </PainelEdicao>
      )}
      {historyId && (
        <PainelEdicao titulo={'Histórico do alerta'}>
          <button onClick={() => setHistoryId('')}>Fechar histórico</button>
          <Estado {...history} />
          {history.data && (
            <>
              <ol>
                {history.data.itens.map((event) => (
                  <li key={event.id}>
                    {dataHora(event.createdAt)} · {rotulo(event.status)}
                    {event.isSimulated ? ' · SIMULADO' : ''}
                    {event.reason ? ` · ${event.reason}` : ''}
                  </li>
                ))}
              </ol>
              <Paginacao
                nome="Paginação do histórico"
                pagina={historyPage}
                total={history.data.total}
                mudar={setHistoryPage}
              />
            </>
          )}
        </PainelEdicao>
      )}
    </div>
  );
}

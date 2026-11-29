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
  useCatalogoUsinas,
} from '../componentes/Dados';

import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../api';
import { useAuth } from '../auth';

import type { Pagina } from '../tipos';
interface Inversor {
  id: string;
  manufacturer: string;
  model: string;
  serialNumber: string;
  status: string;
  origin: string;
  revision: number;
  lastCommunicationAt: string | null;
}
export function Inversores() {
  const { ocupado: busy, mensagem: processando, iniciar, finalizar } = useOperacao();
  const [params, setParams] = useSearchParams();
  const plant = params.get('usina') ?? '';
  const { usuario } = useAuth();
  const staff = usuario?.role !== 'CLIENT';
  const choices = useCatalogoUsinas();
  const [pagina, setPagina] = useState(1),
    [busca, setBusca] = useState('');
  const result = useDados<Pagina<Inversor>>(
    plant ? `/plants/${plant}/inverters?pagina=${pagina}&porPagina=20` : null,
  );
  const [editor, setEditor] = useState<Partial<Inversor> | null>(null),
    [archive, setArchive] = useState<Inversor | null>(null),
    [serial, setSerial] = useState(''),
    [reason, setReason] = useState(''),
    [erro, setErro] = useState(''),
    [aviso, setAviso] = useState('');
  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!editor) return;
    if (!iniciar('Salvando inversor...')) return;
    setErro('');
    setAviso('');
    try {
      await api(`/plants/${plant}/inverters${editor.id ? `/${editor.id}` : ''}`, {
        metodo: editor.id ? 'PATCH' : 'POST',
        corpo: {
          manufacturer: editor.manufacturer,
          model: editor.model,
          serialNumber: editor.serialNumber,
          status: editor.status,
          ...(editor.id ? { revision: editor.revision } : {}),
        },
      });
      setEditor(null);
      setAviso('Inversor salvo.');
      result.reload();
    } catch (e) {
      setErro(mensagem(e));
    } finally {
      finalizar();
    }
  }
  async function arquivar(e: FormEvent) {
    e.preventDefault();
    if (!archive) return;
    if (!iniciar('Arquivando inversor...')) return;
    setErro('');
    setAviso('');
    try {
      await api(`/plants/${plant}/inverters/${archive.id}`, {
        metodo: 'DELETE',
        corpo: { revision: archive.revision, confirmSerialNumber: serial, reason },
      });
      setArchive(null);
      setAviso('Inversor arquivado; histórico e identidade preservados.');
      result.reload();
    } catch (e) {
      setErro(mensagem(e));
    } finally {
      finalizar();
    }
  }
  return (
    <div className="catalogo-usinas">
      <Titulo titulo="Inversores">
        {staff && plant && (
          <button
            className="botao"
            disabled={busy}
            onClick={() => setEditor({ manufacturer: '', model: '', serialNumber: '', status: 'UNKNOWN' })}
          >
            Novo inversor
          </button>
        )}
      </Titulo>
      <section className="cartao filtros">
        <label>
          Usina
          <select
            value={plant}
            onChange={(e) => {
              setParams({ usina: e.target.value });
              setPagina(1);
              setEditor(null);
              setArchive(null);
              setErro('');
              setAviso('');
            }}
          >
            <option value="">Selecione a usina</option>
            {plant && !choices.data?.itens.some((p) => p.id === plant) && (
              <option value={plant}>Usina selecionada</option>
            )}
            {choices.data?.itens.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Filtrar nesta página
          <input value={busca} onChange={(e) => setBusca(e.target.value)} />
        </label>
      </section>
      <Estado {...choices} />
      <Estado {...result} />
      {!plant && <p className="estado-vazio">Selecione uma usina para consultar ou cadastrar inversores.</p>}
      {!plant && <p>Selecione uma usina para consultar os equipamentos.</p>}
      {busy && <Carregamento mensagem={processando} />}
      <Feedback erro={erro} />
      <Feedback aviso={aviso} />
      {editor && (
        <PainelEdicao titulo={editor.id ? 'Editar inversor' : 'Cadastrar inversor'}>
          <form className="catalogo-form" onSubmit={salvar} aria-busy={busy}>
            <fieldset className="campos-grade" disabled={busy}>
              {(
                [
                  ['manufacturer', 'Fabricante'],
                  ['model', 'Modelo'],
                  ['serialNumber', 'Número de série'],
                ] as const
              ).map(([key, label]) => (
                <label key={key}>
                  {label}
                  <input
                    required
                    maxLength={160}
                    disabled={busy}
                    value={editor[key] ?? ''}
                    onChange={(e) => setEditor({ ...editor, [key]: e.target.value })}
                  />
                </label>
              ))}
              <label>
                Estado operacional
                <select
                  value={editor.status}
                  onChange={(e) => setEditor({ ...editor, status: e.target.value })}
                >
                  {['UNKNOWN', 'ONLINE', 'OFFLINE', 'FAULT', 'MAINTENANCE'].map((s) => (
                    <option key={s} value={s}>
                      {rotulo(s)}
                    </option>
                  ))}
                </select>
              </label>
              <p className="sutil">Estado declarado manualmente. Não cria uma leitura de comunicação.</p>
              <div className="acoes-form">
                <button className="botao" disabled={busy}>
                  {busy ? 'Salvando…' : 'Salvar inversor'}
                </button>
                <button type="button" disabled={busy} onClick={() => setEditor(null)}>
                  Cancelar
                </button>
              </div>
            </fieldset>
          </form>
        </PainelEdicao>
      )}
      {archive && (
        <PainelEdicao titulo={'Arquivar ' + archive.serialNumber}>
          <form className="catalogo-form" onSubmit={arquivar} aria-busy={busy}>
            <fieldset className="campos-grade" disabled={busy}>
              <label>
                Confirme a série
                <input required value={serial} onChange={(e) => setSerial(e.target.value)} />
              </label>
              <label>
                Motivo
                <input
                  required
                  minLength={3}
                  maxLength={500}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              <div className="acoes-form">
                <button disabled={busy}>Confirmar arquivamento</button>
                <button type="button" onClick={() => setArchive(null)}>
                  Cancelar
                </button>
              </div>
            </fieldset>
          </form>
        </PainelEdicao>
      )}
      {result.data && (
        <section className="cartao">
          <ul className="catalogo-lista">
            {result.data.itens
              .filter((i) =>
                `${i.manufacturer} ${i.model} ${i.serialNumber}`.toLowerCase().includes(busca.toLowerCase()),
              )
              .map((i) => (
                <li key={i.id}>
                  <div>
                    <strong>
                      {i.manufacturer} · {i.model}
                    </strong>
                    <p>
                      Série: {i.serialNumber} · {rotulo(i.status)} · {rotulo(i.origin)}
                    </p>
                    <small>Última comunicação: {dataHora(i.lastCommunicationAt)}</small>
                  </div>
                  <div className="catalogo-actions">
                    {staff && i.origin === 'MANUAL' && (
                      <button disabled={busy} onClick={() => setEditor(i)}>
                        Editar
                      </button>
                    )}
                    {usuario?.role === 'ADMIN' && (
                      <button
                        disabled={busy}
                        onClick={() => {
                          setArchive(i);
                          setSerial('');
                          setReason('');
                        }}
                      >
                        Arquivar
                      </button>
                    )}
                  </div>
                </li>
              ))}
          </ul>
          {!result.data.itens.length && <p>Nenhum inversor cadastrado.</p>}
          {!!result.data.itens.length &&
            !result.data.itens.some((i) =>
              `${i.manufacturer} ${i.model} ${i.serialNumber}`.toLowerCase().includes(busca.toLowerCase()),
            ) && <p className="estado-vazio">Nenhum inversor corresponde ao filtro nesta página.</p>}
          <Paginacao pagina={pagina} total={result.data.total} mudar={setPagina} />
        </section>
      )}
    </div>
  );
}

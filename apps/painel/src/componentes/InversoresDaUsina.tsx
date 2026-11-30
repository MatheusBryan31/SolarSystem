import { useState, type FormEvent } from 'react';
import { api } from '../api';
import { useAuth } from '../auth';
import type { Pagina } from '../tipos';
import { Carregamento, useOperacao } from './Carregamento';
import { Estado, Feedback, Paginacao, PainelEdicao, dataHora, mensagem, rotulo, useDados } from './Dados';
import { chaveDoModelo, rotuloDoModelo, validarInversor, type ModeloDoCatalogo } from '../validacaoInversor';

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
interface Catalogo {
  definitivo: boolean;
  itens: ModeloDoCatalogo[];
}
interface Rascunho {
  id?: string;
  revision?: number;
  modelo: string; // "fabricante|modelo"
  serialNumber: string;
  status: string;
}

const chave = chaveDoModelo;

// Inversores são equipamentos da usina: ficam nos detalhes dela, sem página própria. O fabricante e
// o modelo vêm do catálogo do servidor (GET /inverter-catalog), que também valida cada requisição.
export function InversoresDaUsina({ plantId }: { plantId: string }) {
  const { usuario } = useAuth();
  const staff = usuario?.role !== 'CLIENT';
  const admin = usuario?.role === 'ADMIN';
  const { ocupado: busy, mensagem: processando, iniciar, finalizar } = useOperacao();
  const [pagina, setPagina] = useState(1);
  const lista = useDados<Pagina<Inversor>>(`/plants/${plantId}/inverters?pagina=${pagina}&porPagina=20`);
  const catalogo = useDados<Catalogo>(staff ? '/inverter-catalog' : null);
  const [editor, setEditor] = useState<Rascunho | null>(null);
  const [arquivar, setArquivar] = useState<Inversor | null>(null);
  const [serie, setSerie] = useState('');
  const [motivo, setMotivo] = useState('');
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');

  const modelosDoCatalogo = catalogo.data?.itens ?? [];

  function novo() {
    setErro('');
    setAviso('');
    setEditor({ modelo: '', serialNumber: '', status: 'UNKNOWN' });
  }
  function editar(i: Inversor) {
    setErro('');
    setAviso('');
    setEditor({
      id: i.id,
      revision: i.revision,
      modelo: chave(i),
      serialNumber: i.serialNumber,
      status: i.status,
    });
  }

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!editor) return;
    const [manufacturer, ...resto] = editor.modelo.split('|');
    // Espelho das regras do servidor (que decide de verdade). Um registro antigo mantém o modelo que já tinha.
    const modeloOriginal = editor.id ? lista.data?.itens.find((i) => i.id === editor.id) : undefined;
    const manteveModelo = !!modeloOriginal && chave(modeloOriginal) === editor.modelo;
    const invalidos = validarInversor(editor.modelo, editor.serialNumber, modelosDoCatalogo, manteveModelo);
    if (invalidos.modelo || invalidos.serie) {
      setErro(invalidos.modelo ?? invalidos.serie ?? 'Revise os dados do inversor.');
      return;
    }
    if (!iniciar('Salvando inversor...')) return;
    setErro('');
    setAviso('');
    try {
      await api(`/plants/${plantId}/inverters${editor.id ? `/${editor.id}` : ''}`, {
        metodo: editor.id ? 'PATCH' : 'POST',
        corpo: {
          manufacturer,
          model: resto.join('|'),
          serialNumber: editor.serialNumber,
          status: editor.status,
          ...(editor.id ? { revision: editor.revision } : {}),
        },
      });
      setEditor(null);
      setAviso('Inversor salvo.');
      lista.reload();
    } catch (error) {
      setErro(mensagem(error));
    } finally {
      finalizar();
    }
  }

  async function confirmarArquivamento(e: FormEvent) {
    e.preventDefault();
    if (!arquivar) return;
    if (!iniciar('Arquivando inversor...')) return;
    setErro('');
    setAviso('');
    try {
      await api(`/plants/${plantId}/inverters/${arquivar.id}`, {
        metodo: 'DELETE',
        corpo: { revision: arquivar.revision, confirmSerialNumber: serie, reason: motivo },
      });
      setArquivar(null);
      setAviso('Inversor arquivado; histórico e identidade preservados.');
      lista.reload();
    } catch (error) {
      setErro(mensagem(error));
    } finally {
      finalizar();
    }
  }

  return (
    <section className="cartao" aria-labelledby="inversores-titulo">
      <div className="catalogo-heading">
        <h2 id="inversores-titulo">Inversores</h2>
        {staff && (
          <button type="button" className="botao" disabled={busy || !!editor} onClick={novo}>
            Novo inversor
          </button>
        )}
      </div>
      <p className="sutil">
        Equipamentos desta usina. O estado operacional é declarado manualmente e não cria leitura de
        comunicação.
      </p>
      {staff && catalogo.data && !catalogo.data.definitivo && (
        <p className="aviso-simulacao">
          Catálogo de modelos demonstrativo: os três modelos definitivos ainda estão pendentes de definição
          pela equipe.
        </p>
      )}
      <Estado {...lista} />
      {busy && <Carregamento mensagem={processando} />}
      <Feedback erro={erro} />
      <Feedback aviso={aviso} />

      {editor && (
        <PainelEdicao titulo={editor.id ? 'Editar inversor' : 'Cadastrar inversor'}>
          <form className="catalogo-form" onSubmit={salvar} aria-busy={busy}>
            <fieldset className="campos-grade" disabled={busy}>
              <label>
                Modelo
                <select
                  required
                  value={editor.modelo}
                  onChange={(e) => setEditor({ ...editor, modelo: e.target.value })}
                >
                  <option value="">Selecione um modelo do catálogo</option>
                  {modelosDoCatalogo.map((m) => (
                    <option key={chave(m)} value={chave(m)}>
                      {rotuloDoModelo(m)}
                    </option>
                  ))}
                  {/* Registro antigo fora do catálogo: continua visível, mas não pode ser escolhido de novo. */}
                  {editor.id &&
                    editor.modelo &&
                    !modelosDoCatalogo.some((m) => chave(m) === editor.modelo) && (
                      <option value={editor.modelo}>
                        {rotuloDoModelo({
                          manufacturer: editor.modelo.split('|')[0],
                          model: editor.modelo.split('|').slice(1).join('|'),
                        })}{' '}
                        (fora do catálogo)
                      </option>
                    )}
                </select>
              </label>
              <label>
                Número de série
                <input
                  required
                  maxLength={160}
                  value={editor.serialNumber}
                  onChange={(e) => setEditor({ ...editor, serialNumber: e.target.value })}
                />
              </label>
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

      {arquivar && (
        <PainelEdicao titulo={'Arquivar ' + arquivar.serialNumber}>
          <form className="catalogo-form" onSubmit={confirmarArquivamento} aria-busy={busy}>
            <fieldset className="campos-grade" disabled={busy}>
              <label>
                Confirme a série
                <input required value={serie} onChange={(e) => setSerie(e.target.value)} />
              </label>
              <label>
                Motivo
                <input
                  required
                  minLength={3}
                  maxLength={500}
                  value={motivo}
                  onChange={(e) => setMotivo(e.target.value)}
                />
              </label>
              <div className="acoes-form">
                <button disabled={busy}>Confirmar arquivamento</button>
                <button type="button" onClick={() => setArquivar(null)}>
                  Cancelar
                </button>
              </div>
            </fieldset>
          </form>
        </PainelEdicao>
      )}

      {lista.data && (
        <>
          <ul className="catalogo-lista">
            {lista.data.itens.map((i) => (
              <li key={i.id}>
                <div>
                  <strong>{rotuloDoModelo(i)}</strong>
                  <p>
                    Série: {i.serialNumber} · {rotulo(i.status)} · {rotulo(i.origin)}
                  </p>
                  <small>Última comunicação: {dataHora(i.lastCommunicationAt)}</small>
                </div>
                <div className="catalogo-actions">
                  {staff && i.origin === 'MANUAL' && (
                    <button type="button" disabled={busy} onClick={() => editar(i)}>
                      Editar
                    </button>
                  )}
                  {admin && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setArquivar(i);
                        setSerie('');
                        setMotivo('');
                      }}
                    >
                      Arquivar
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {!lista.data.itens.length && <p className="estado-vazio">Nenhum inversor cadastrado.</p>}
          <Paginacao pagina={pagina} total={lista.data.total} mudar={setPagina} />
        </>
      )}
    </section>
  );
}

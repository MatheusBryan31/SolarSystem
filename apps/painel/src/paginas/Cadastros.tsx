import { Carregamento, useOperacao } from '../componentes/Carregamento';
import {
  rotulo,
  PainelEdicao,
  Feedback,
  Estado,
  mensagem,
  Paginacao,
  Titulo,
  useDados,
} from '../componentes/Dados';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, listarTudo } from '../api';
import { useAuth } from '../auth';

import type { Pagina, Perfil } from '../tipos';
import { Link } from 'react-router';
import { CadastroCliente } from '../componentes/CadastroCliente';

interface Registro {
  id: string;
  name: string;
  email?: string | null;
  document?: string | null;
  phone?: string | null;
  role?: Perfil;
  active?: boolean;
  clientId?: string | null;
  client?: { id: string; name: string } | null;
  users?: { id: string; email: string; active: boolean }[];
}
export function Cadastros({ usuarios = false }: { usuarios?: boolean }) {
  const { ocupado: ocupadoPrincipal, mensagem: processando, iniciar, finalizar } = useOperacao();
  const [novoOcupado, setNovoOcupado] = useState(false);
  const busy = ocupadoPrincipal || novoOcupado;
  const { usuario } = useAuth();
  const [busca, setBusca] = useState(''),
    [role, setRole] = useState(''),
    [pagina, setPagina] = useState(1);
  const [editor, setEditor] = useState<Registro | null>(null),
    [senha, setSenha] = useState(''),
    [erro, setErro] = useState(''),
    [aviso, setAviso] = useState('');
  const [clientes, setClientes] = useState<Registro[]>([]);
  const [original, setOriginal] = useState<Registro | null>(null);
  const [exclusao, setExclusao] = useState<Registro | null>(null);
  const [erroExclusao, setErroExclusao] = useState('');
  const dialogoExclusao = useRef<HTMLDialogElement>(null);
  const excluiCliente = !usuarios || exclusao?.role === 'CLIENT';
  useEffect(() => {
    if (exclusao) dialogoExclusao.current?.showModal();
  }, [exclusao]);
  const permitida = !usuarios || usuario?.role === 'ADMIN';
  const equipe = usuario?.role !== 'CLIENT';
  const base = usuarios ? '/users' : '/clients';
  const result = useDados<Pagina<Registro>>(
    permitida
      ? `${base}?busca=${encodeURIComponent(busca)}&pagina=${pagina}&porPagina=20${usuarios && role ? `&role=${role}` : ''}`
      : null,
  );
  async function abrir(item?: Registro) {
    if (!iniciar('Carregando cadastro...')) return;
    setErro('');
    setAviso('');
    setSenha('');
    try {
      const [registro, choices] = await Promise.all([
        item
          ? api<Registro>(`${base}/${item.id}`)
          : Promise.resolve({ id: '', name: '', email: '', role: 'OPERATOR' as Perfil, clientId: null }),
        usuarios ? listarTudo<Registro>('/clients') : Promise.resolve([]),
      ]);
      setClientes(choices);
      setEditor(registro);
      setOriginal(registro);
    } catch (e) {
      setErro(mensagem(e));
    } finally {
      finalizar();
    }
  }
  async function salvar(event: FormEvent) {
    event.preventDefault();
    if (!editor) return;
    if (!iniciar(usuarios ? 'Salvando usuário...' : 'Salvando cliente...')) return;
    setErro('');
    setAviso('');
    try {
      if (senha && new TextEncoder().encode(senha).length > 72)
        throw new Error('A senha deve ter no máximo 72 bytes.');
      const body = usuarios
        ? {
            name: editor.name,
            email: editor.email,
            role: editor.role,
            clientId: editor.role === 'CLIENT' ? editor.clientId : null,
            ...(editor.id ? { active: editor.active } : {}),
            ...(senha ? { senha } : {}),
          }
        : {
            name: editor.name,
            email: editor.email || null,
            document: editor.document || null,
            phone: editor.phone || null,
          };
      const payload =
        editor.id && original
          ? Object.fromEntries(
              Object.entries(body).filter(([key, value]) => {
                if (key === 'senha') return true;
                const before = original[key as keyof Registro];
                return (
                  value !==
                  (key === 'clientId' || (!usuarios && ['email', 'document', 'phone'].includes(key))
                    ? (before ?? null)
                    : before)
                );
              }),
            )
          : body;
      if (editor.id && !Object.keys(payload).length) throw new Error('Nenhuma informação alterada.');
      await api(`${base}${editor.id ? `/${editor.id}` : ''}`, {
        metodo: editor.id ? 'PATCH' : 'POST',
        corpo: payload,
      });
      const self = usuarios && editor.id === usuario?.id;
      setEditor(null);
      result.reload();
      setAviso(
        self
          ? 'Usuário atualizado. Alterações de acesso ou senha podem exigir novo login.'
          : 'Cadastro salvo.',
      );
    } catch (e) {
      setErro(mensagem(e));
    } finally {
      finalizar();
    }
  }
  async function excluir() {
    if (!exclusao || !dialogoExclusao.current?.open) return;
    if (!iniciar(excluiCliente ? 'Excluindo cliente e dependências...' : 'Excluindo usuário...')) return;
    setErro('');
    setAviso('');
    setErroExclusao('');
    try {
      await api(`${base}/${exclusao.id}`, { metodo: 'DELETE' });
      dialogoExclusao.current?.close();
      setExclusao(null);
      setEditor(null);
      setPagina(1);
      setAviso(
        excluiCliente
          ? 'Cliente, conta e dados vinculados excluídos permanentemente.'
          : 'Usuário excluído permanentemente.',
      );
      result.reload();
    } catch (e) {
      setErroExclusao(mensagem(e));
    } finally {
      finalizar();
    }
  }
  async function primeiroAcesso(item: Registro) {
    if (!iniciar('Solicitando instruções de acesso...')) return;
    setErro('');
    try {
      const response = await api<{ message: string }>(`/clients/${item.id}/first-access`, { metodo: 'POST' });
      setAviso(response.message);
    } catch (error) {
      setErro(mensagem(error));
    } finally {
      finalizar();
    }
  }
  if (!permitida) return <p role="alert">Acesso restrito a administradores.</p>;
  return (
    <div className="catalogo-usinas">
      <Titulo titulo={usuarios ? 'Usuários' : 'Clientes'}>
        {usuarios && equipe && <Link to="/clientes">Cadastrar cliente e conta</Link>}
        {equipe && (
          <button className="botao" disabled={busy} onClick={() => void abrir()}>
            Novo {usuarios ? 'usuário' : 'cliente'}
          </button>
        )}
      </Titulo>
      <section className="cartao filtros">
        <label>
          Buscar
          <input
            value={busca}
            onChange={(e) => {
              setBusca(e.target.value);
              setPagina(1);
            }}
          />
        </label>
        {usuarios && (
          <label>
            Perfil
            <select
              value={role}
              onChange={(e) => {
                setRole(e.target.value);
                setPagina(1);
              }}
            >
              <option value="">Todos</option>
              {['ADMIN', 'OPERATOR', 'CLIENT'].map((r) => (
                <option key={r} value={r}>
                  {rotulo(r)}
                </option>
              ))}
            </select>
          </label>
        )}
        {(busca || role) && (
          <button
            type="button"
            onClick={() => {
              setBusca('');
              setRole('');
              setPagina(1);
            }}
          >
            Limpar filtros
          </button>
        )}
      </section>
      <Estado {...result} />
      {ocupadoPrincipal && <Carregamento mensagem={processando} />}
      <Feedback erro={erro} />
      <Feedback aviso={aviso} />
      {editor && (
        <PainelEdicao
          titulo={
            editor.id
              ? equipe
                ? 'Editar cadastro'
                : 'Consultar cadastro'
              : usuarios
                ? 'Novo usuário'
                : 'Novo cliente'
          }
        >
          {!usuarios && !editor.id ? (
            <CadastroCliente
              onCriado={(cliente) => {
                setEditor(null);
                result.reload();
                setAviso(
                  `Cadastro concluído. ${cliente.firstAccess ?? 'Conta CLIENT criada. Utilize Recuperar senha para definir a senha de acesso.'}`,
                );
              }}
              onOcupado={setNovoOcupado}
              onCancelar={() => setEditor(null)}
            />
          ) : (
            <form onSubmit={salvar} className="catalogo-form" aria-busy={busy}>
              <fieldset className="campos-grade" disabled={busy}>
                <label>
                  Nome
                  <input
                    required
                    minLength={2}
                    maxLength={120}
                    disabled={!equipe || busy}
                    value={editor.name}
                    onChange={(e) => setEditor({ ...editor, name: e.target.value })}
                  />
                </label>
                <label>
                  E-mail
                  <input
                    type="email"
                    required={usuarios}
                    disabled={!equipe || busy}
                    value={editor.email ?? ''}
                    onChange={(e) => setEditor({ ...editor, email: e.target.value })}
                  />
                </label>
                {usuarios ? (
                  <>
                    <label>
                      Perfil
                      <select
                        disabled={busy || editor.id === usuario?.id || editor.role === 'CLIENT'}
                        aria-label="Perfil do usuário"
                        value={editor.role}
                        onChange={(e) =>
                          setEditor({ ...editor, role: e.target.value as Perfil, clientId: null })
                        }
                      >
                        {(editor.role === 'CLIENT' ? ['CLIENT'] : ['ADMIN', 'OPERATOR']).map((r) => (
                          <option key={r}>{r}</option>
                        ))}
                      </select>
                    </label>
                    {editor.role === 'CLIENT' && (
                      <label>
                        Cliente responsável
                        <select
                          required
                          disabled={busy || !!editor.clientId}
                          value={editor.clientId ?? ''}
                          onChange={(e) => setEditor({ ...editor, clientId: e.target.value })}
                        >
                          <option value="">Selecione</option>
                          {clientes.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <label>
                      {editor.id ? 'Nova senha (opcional)' : 'Senha'}
                      <input
                        type="password"
                        autoComplete="new-password"
                        required={!editor.id}
                        minLength={10}
                        disabled={busy}
                        value={senha}
                        onChange={(e) => setSenha(e.target.value)}
                      />
                    </label>
                    {editor.id && (
                      <label className="catalogo-check">
                        <input
                          type="checkbox"
                          disabled={busy || editor.id === usuario?.id}
                          checked={editor.active}
                          onChange={(e) => setEditor({ ...editor, active: e.target.checked })}
                        />
                        Usuário ativo
                      </label>
                    )}
                  </>
                ) : (
                  <>
                    <label>
                      CPF/CNPJ (somente números)
                      <input
                        maxLength={14}
                        pattern="([0-9]{11}|[0-9]{14})"
                        disabled={!equipe || busy}
                        value={editor.document ?? ''}
                        onChange={(e) => setEditor({ ...editor, document: e.target.value })}
                      />
                    </label>
                    <label>
                      Telefone
                      <input
                        maxLength={20}
                        disabled={!equipe || busy}
                        value={editor.phone ?? ''}
                        onChange={(e) => setEditor({ ...editor, phone: e.target.value })}
                      />
                    </label>
                  </>
                )}
                <div className="catalogo-actions">
                  {equipe && (
                    <button className="botao" disabled={busy}>
                      {busy ? 'Salvando…' : 'Salvar'}
                    </button>
                  )}
                  <button type="button" disabled={busy} onClick={() => setEditor(null)}>
                    Fechar
                  </button>
                </div>
              </fieldset>
            </form>
          )}
        </PainelEdicao>
      )}
      {result.data && (
        <section className="cartao">
          <ul className="catalogo-lista">
            {result.data.itens.map((item) => (
              <li key={item.id}>
                <div>
                  <strong>{item.name}</strong>
                  {usuarios && (
                    <p>
                      {item.email} · {rotulo(item.role ?? '')} · {item.active ? 'Ativo' : 'Desativado'}
                    </p>
                  )}
                  {!usuarios && (
                    <p>
                      {item.email ?? 'E-mail não informado'} · {item.document ?? 'Documento não informado'} ·{' '}
                      {item.phone ?? 'Telefone não informado'}
                    </p>
                  )}
                  {!usuarios && (
                    <p>
                      Conta de acesso:{' '}
                      {item.users?.length === 1
                        ? item.users[0].active
                          ? 'Ativa'
                          : 'Desativada'
                        : 'Revisão necessária'}
                    </p>
                  )}
                </div>
                <div className="catalogo-actions">
                  {!usuarios && equipe && item.users?.length === 1 && item.users[0].active && (
                    <button disabled={busy} onClick={() => void primeiroAcesso(item)}>
                      Enviar instruções de acesso
                    </button>
                  )}
                  <button disabled={busy} onClick={() => void abrir(item)}>
                    {equipe ? 'Editar' : 'Consultar'}
                  </button>
                  {((!usuarios && equipe) ||
                    (usuarios &&
                      usuario?.role === 'ADMIN' &&
                      (item.role === 'OPERATOR' || item.role === 'CLIENT'))) && (
                    <button
                      className="botao excluir-usina"
                      disabled={busy}
                      onClick={() => {
                        setErroExclusao('');
                        setExclusao(item);
                      }}
                    >
                      {usuarios ? 'Excluir' : 'Excluir cliente'}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {!result.data.itens.length && <p>Nenhum cadastro encontrado.</p>}
          <Paginacao pagina={pagina} total={result.data.total} mudar={setPagina} />
        </section>
      )}
      {exclusao && (
        <dialog
          ref={dialogoExclusao}
          className="cartao confirmar-exclusao"
          aria-labelledby="exclusao-cadastro-titulo"
          aria-describedby="exclusao-cadastro-descricao"
          onClose={() => setExclusao(null)}
          onCancel={(event) => {
            if (busy) event.preventDefault();
          }}
        >
          <h2 id="exclusao-cadastro-titulo">
            {excluiCliente ? 'Excluir cliente permanentemente?' : 'Excluir usuário permanentemente?'}
          </h2>
          <div id="exclusao-cadastro-descricao">
            <p>
              Você está prestes a excluir permanentemente{' '}
              <strong>
                {excluiCliente && usuarios ? (exclusao.client?.name ?? exclusao.name) : exclusao.name}
              </strong>
              .
            </p>
            {excluiCliente ? (
              <p>
                A conta CLIENT, o cadastro do cliente, todas as suas usinas, inversores, medições, alarmes,
                configurações e históricos serão removidos permanentemente.
              </p>
            ) : (
              <p>
                A conta OPERATOR, suas credenciais e seu acesso serão removidos permanentemente. Clientes,
                usinas e históricos administrados pelo técnico serão preservados.
              </p>
            )}
            <p>Essa ação não poderá ser desfeita.</p>
            <p>Antes de continuar, mantenha um backup recente e com restauração verificada.</p>
          </div>
          <Feedback erro={erroExclusao} />
          {busy && <Carregamento mensagem={processando} />}
          <div className="acoes-form">
            <button autoFocus type="button" disabled={busy} onClick={() => dialogoExclusao.current?.close()}>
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
      )}
    </div>
  );
}

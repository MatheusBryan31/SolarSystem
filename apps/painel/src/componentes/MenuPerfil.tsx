import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router';
import type { Usuario } from '../tipos';
import { useTema, type PreferenciaDeTema } from '../tema';
import { Icone, type NomeIcone } from './Icone';

const nomeDoPerfil: Record<Usuario['role'], string> = {
  ADMIN: 'Administrador',
  OPERATOR: 'Operador',
  CLIENT: 'Cliente',
};

const opcoesDeTema: { valor: PreferenciaDeTema; rotulo: string; icone: NomeIcone }[] = [
  { valor: 'claro', rotulo: 'Claro', icone: 'sol' },
  { valor: 'escuro', rotulo: 'Escuro', icone: 'lua' },
  { valor: 'sistema', rotulo: 'Sistema', icone: 'monitor' },
];

export function iniciais(nome: string): string {
  const partes = nome.trim().split(/\s+/).filter(Boolean);
  if (partes.length === 0) return '?';
  const primeira = partes[0].charAt(0);
  const ultima = partes.length > 1 ? partes[partes.length - 1].charAt(0) : '';
  return (primeira + ultima).toUpperCase();
}

// Menu do usuário (avatar no topo): dados reais da sessão, aparência (claro/escuro/sistema),
// troca de senha e saída. É um painel de disclosure: abre no clique, fecha com Esc, clique fora
// ou ao sair dele pelo teclado (Tab).
export function MenuPerfil({
  usuario,
  saindo,
  aoSair,
}: {
  usuario: Usuario;
  saindo: boolean;
  aoSair: () => void;
}) {
  const [aberto, setAberto] = useState(false);
  const raiz = useRef<HTMLDivElement>(null);
  const botao = useRef<HTMLButtonElement>(null);
  const painel = useRef<HTMLDivElement>(null);
  const idPainel = useId();
  const { preferencia, definir } = useTema();

  // Clique fora e foco fora fecham o menu.
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: PointerEvent) => {
      if (!raiz.current?.contains(e.target as Node)) setAberto(false);
    };
    document.addEventListener('pointerdown', fora);
    return () => document.removeEventListener('pointerdown', fora);
  }, [aberto]);

  // Ao abrir, o foco vai para a opção de tema ativa (primeiro item interativo).
  useEffect(() => {
    if (aberto) painel.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus();
  }, [aberto]);

  function fechar(devolverFoco: boolean) {
    setAberto(false);
    if (devolverFoco) botao.current?.focus();
  }

  function aoTeclarNoPainel(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      fechar(true);
    }
  }

  function aoTeclarNasOpcoes(e: KeyboardEvent<HTMLDivElement>) {
    const passo =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? 1
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? -1
          : 0;
    if (!passo) return;
    e.preventDefault();
    const atual = opcoesDeTema.findIndex((o) => o.valor === preferencia);
    const proxima = opcoesDeTema[(atual + passo + opcoesDeTema.length) % opcoesDeTema.length];
    definir(proxima.valor);
    requestAnimationFrame(() =>
      painel.current?.querySelector<HTMLElement>(`[data-tema-opcao="${proxima.valor}"]`)?.focus(),
    );
  }

  return (
    <div
      className="perfil"
      ref={raiz}
      onBlur={(e) => {
        // Tab para fora do menu fecha (sem devolver o foco: o usuário já escolheu para onde ir).
        if (aberto && !raiz.current?.contains(e.relatedTarget as Node | null) && e.relatedTarget)
          setAberto(false);
      }}
    >
      <button
        ref={botao}
        type="button"
        className="perfil-botao"
        aria-expanded={aberto}
        aria-controls={idPainel}
        aria-label={`Menu do usuário: ${usuario.nome}`}
        onClick={() => setAberto((v) => !v)}
      >
        <span className="avatar pequeno" aria-hidden="true">
          {iniciais(usuario.nome)}
        </span>
        <span className="perfil-nome">{usuario.nome}</span>
        <Icone nome="chevronBaixo" tamanho={16} />
      </button>

      {aberto && (
        <div
          id={idPainel}
          ref={painel}
          className="perfil-painel"
          role="group"
          aria-label="Conta e preferências"
          onKeyDown={aoTeclarNoPainel}
        >
          <div className="perfil-cabeca">
            <span className="avatar" aria-hidden="true">
              {iniciais(usuario.nome)}
            </span>
            <div>
              <strong title={usuario.nome}>{usuario.nome}</strong>
              <small title={usuario.email}>{usuario.email}</small>
              <span className="perfil-papel">{nomeDoPerfil[usuario.role]}</span>
            </div>
          </div>

          <div className="perfil-secao">
            <span className="perfil-rotulo" id={`${idPainel}-tema`}>
              Aparência
            </span>
            <div
              className="perfil-temas"
              role="radiogroup"
              aria-labelledby={`${idPainel}-tema`}
              onKeyDown={aoTeclarNasOpcoes}
            >
              {opcoesDeTema.map((o) => (
                <button
                  key={o.valor}
                  type="button"
                  role="radio"
                  aria-checked={preferencia === o.valor}
                  tabIndex={preferencia === o.valor ? 0 : -1}
                  data-tema-opcao={o.valor}
                  onClick={() => definir(o.valor)}
                >
                  <Icone nome={o.icone} tamanho={16} /> {o.rotulo}
                </button>
              ))}
            </div>
          </div>

          <div className="perfil-secao perfil-acoes">
            <Link to="/alterar-senha" onClick={() => fechar(false)}>
              <Icone nome="cadeado" tamanho={18} /> Alterar senha
            </Link>
            <button type="button" className="perfil-sair" disabled={saindo} onClick={aoSair}>
              <Icone nome="sair" tamanho={18} /> {saindo ? 'Saindo...' : 'Sair'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { api } from '../api';
import { useAuth } from '../auth';
import type { Alerta, Pagina } from '../tipos';
import { Icone, type NomeIcone } from './Icone';
import { Logo } from './Logo';
import { Carregamento, useOperacao } from './Carregamento';
import { MenuPerfil } from './MenuPerfil';

// Preferência do menu lateral (só visual): recolhido ou expandido.
const CHAVE_MENU = 'solarsystem.menu-recolhido';
function lerMenuRecolhido(): boolean {
  try {
    return localStorage.getItem(CHAVE_MENU) === '1';
  } catch {
    return false;
  }
}

interface Dica {
  texto: string;
  topo: number;
  esquerda: number;
}

// A "moldura" das telas internas: menu à esquerda, topo, e o <Outlet/> (onde entra a tela da vez)
export function Layout() {
  const { usuario, sair } = useAuth();
  const [alertasAtivos, setAlertasAtivos] = useState<number | null>(null);
  const { ocupado: saindo, iniciar, finalizar } = useOperacao();
  const [erroAoSair, setErroAoSair] = useState(false);
  const [menuAberto, setMenuAberto] = useState(false);
  const [recolhido, setRecolhido] = useState(lerMenuRecolhido);
  const [dica, setDica] = useState<Dica | null>(null);
  const local = useLocation();
  const main = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    setMenuAberto(false);
    const titulo = main.current?.querySelector('h1')?.textContent ?? 'Painel';
    document.title = `${titulo} | SolarSystem`;
    main.current?.focus({ preventScroll: true });
  }, [local.pathname]);

  function alternarMenu() {
    const novo = !recolhido;
    setRecolhido(novo);
    setDica(null);
    try {
      localStorage.setItem(CHAVE_MENU, novo ? '1' : '0');
    } catch {
      // sem armazenamento: vale só nesta visita
    }
    // Mapas e gráficos medem o próprio contêiner: avisa que a largura mudou (após a transição).
    window.setTimeout(() => window.dispatchEvent(new Event('resize')), 260);
  }

  // Dica (tooltip) dos itens com o menu recolhido. Fica fora do menu para não ser cortada pela rolagem.
  function mostrarDica(e: { currentTarget: HTMLElement }, texto: string) {
    if (!recolhido) return;
    const caixa = e.currentTarget.getBoundingClientRect();
    setDica({ texto, topo: caixa.top + caixa.height / 2, esquerda: caixa.right + 10 });
  }

  async function encerrarSessao() {
    if (!iniciar('Encerrando sessão...')) return;
    setErroAoSair(false);
    try {
      await sair();
    } catch {
      setErroAoSair(true);
    } finally {
      finalizar();
    }
  }

  // O sininho: quantos alertas precisam de atenção (atualiza a cada minuto)
  useEffect(() => {
    const contar = () =>
      api<Pagina<Alerta>>('/alerts?ativos=true&porPagina=1')
        .then((r) => setAlertasAtivos(r.total))
        .catch(() => setAlertasAtivos(null));
    void contar();
    const timer = setInterval(contar, 60_000);
    return () => clearInterval(timer);
  }, []);

  if (!usuario) return null;

  const itens: { para: string; rotulo: string; icone: NomeIcone; exato?: boolean }[] = [
    { para: '/', rotulo: 'Visão geral', icone: 'painel', exato: true },
    { para: '/usinas', rotulo: 'Usinas', icone: 'usina', exato: true },
    ...(usuario.role !== 'CLIENT'
      ? [{ para: '/usinas/cadastro', rotulo: 'Cadastro', icone: 'mais' as const }]
      : []),
    { para: '/inversores', rotulo: 'Inversores', icone: 'raio' },
    { para: '/clientes', rotulo: 'Clientes', icone: 'usuario' },
    ...(usuario.role === 'ADMIN'
      ? [{ para: '/usuarios', rotulo: 'Usuários', icone: 'cadeado' as const }]
      : []),
    { para: '/alarmes', rotulo: 'Alarmes', icone: 'alerta' },
    { para: '/relatorios', rotulo: 'Relatórios', icone: 'grafico' },
    { para: '/configuracoes', rotulo: 'Configurações', icone: 'plug' },
  ];

  return (
    <>
      <div className={`app${recolhido ? ' menu-recolhido' : ''}`} inert={saindo}>
        <a className="pular-conteudo" href="#conteudo-principal">
          Pular para o conteúdo
        </a>
        <aside className="menu">
          <div className="menu-cabeca">
            <Logo compacto={recolhido} />
            <button
              type="button"
              className="menu-recolher"
              aria-expanded={!recolhido}
              aria-controls="navegacao-principal"
              aria-label={recolhido ? 'Expandir menu lateral' : 'Recolher menu lateral'}
              onClick={alternarMenu}
              onMouseEnter={(e) => mostrarDica(e, 'Expandir menu')}
              onMouseLeave={() => setDica(null)}
              onFocus={(e) => mostrarDica(e, 'Expandir menu')}
              onBlur={() => setDica(null)}
            >
              <Icone nome={recolhido ? 'chevronDir' : 'chevronEsq'} tamanho={18} />
            </button>
          </div>
          <button
            ref={toggle}
            className="menu-toggle"
            aria-expanded={menuAberto}
            aria-controls="navegacao-principal"
            onClick={() => setMenuAberto(!menuAberto)}
          >
            Menu
          </button>
          <nav
            id="navegacao-principal"
            aria-label="Principal"
            className={menuAberto ? 'menu-aberto' : 'menu-fechado'}
            onClick={() => setMenuAberto(false)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setMenuAberto(false);
                toggle.current?.focus();
              }
            }}
          >
            {itens.map((item) => (
              <NavLink
                key={item.para}
                to={item.para}
                end={item.exato}
                onMouseEnter={(e) => mostrarDica(e, item.rotulo)}
                onMouseLeave={() => setDica(null)}
                onFocus={(e) => mostrarDica(e, item.rotulo)}
                onBlur={() => setDica(null)}
              >
                <Icone nome={item.icone} /> <span className="menu-rotulo">{item.rotulo}</span>
              </NavLink>
            ))}
          </nav>
          {dica && (
            <div className="dica-menu" role="tooltip" style={{ top: dica.topo, left: dica.esquerda }}>
              {dica.texto}
            </div>
          )}
        </aside>

        <div className="conteudo">
          <header className="topo">
            <span className="topo-titulo">Monitoramento de usinas solares</span>
            <div className="topo-acoes">
              <NavLink
                to="/alarmes"
                className="sino"
                aria-label={
                  alertasAtivos === null
                    ? 'Alarmes: contagem indisponível'
                    : `${alertasAtivos} alarmes ativos`
                }
                title={
                  alertasAtivos === null ? 'Contagem indisponível' : `${alertasAtivos} alerta(s) ativo(s)`
                }
              >
                <Icone nome="sino" />
                {(alertasAtivos ?? 0) > 0 && <b>{alertasAtivos}</b>}
              </NavLink>
              <MenuPerfil usuario={usuario} saindo={saindo} aoSair={encerrarSessao} />
            </div>
          </header>
          <main className="pagina" id="conteudo-principal" tabIndex={-1} ref={main}>
            {erroAoSair && <p role="alert">Não foi possível encerrar a sessão. Tente sair novamente.</p>}
            <Outlet />
          </main>
        </div>
      </div>
      {saindo && <Carregamento mensagem="Encerrando sessão..." tela />}
    </>
  );
}

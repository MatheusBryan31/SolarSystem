import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

// Tema da interface: "claro", "escuro" ou "sistema" (segue o aparelho).
// Só a PREFERÊNCIA visual fica no navegador (localStorage); nada de sessão ou dado de usuário.
export type PreferenciaDeTema = 'claro' | 'escuro' | 'sistema';
export type TemaAplicado = 'claro' | 'escuro';

export const CHAVE_TEMA = 'solarsystem.tema';

export function lerPreferencia(): PreferenciaDeTema {
  try {
    const salvo = localStorage.getItem(CHAVE_TEMA);
    if (salvo === 'claro' || salvo === 'escuro' || salvo === 'sistema') return salvo;
  } catch {
    // navegador sem armazenamento: segue o sistema
  }
  return 'sistema';
}

function sistemaEscuro(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function resolverTema(preferencia: PreferenciaDeTema): TemaAplicado {
  if (preferencia === 'sistema') return sistemaEscuro() ? 'escuro' : 'claro';
  return preferencia;
}

function aplicar(tema: TemaAplicado) {
  const raiz = document.documentElement;
  if (tema === 'escuro') raiz.setAttribute('data-tema', 'escuro');
  else raiz.removeAttribute('data-tema');
  // A barra do navegador no celular acompanha o tema.
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', tema === 'escuro' ? '#0b1626' : '#081f41');
}

interface ContextoDoTema {
  preferencia: PreferenciaDeTema;
  tema: TemaAplicado;
  definir: (preferencia: PreferenciaDeTema) => void;
}

const Contexto = createContext<ContextoDoTema | null>(null);

export function TemaProvider({ children }: { children: ReactNode }) {
  const [preferencia, setPreferencia] = useState<PreferenciaDeTema>(lerPreferencia);
  const [tema, setTema] = useState<TemaAplicado>(() => resolverTema(lerPreferencia()));

  // Aplica o tema sempre que a preferência muda; no modo "sistema" acompanha mudanças do aparelho.
  useEffect(() => {
    const atualizar = () => {
      const novo = resolverTema(preferencia);
      setTema(novo);
      aplicar(novo);
    };
    atualizar();
    if (preferencia !== 'sistema' || typeof window.matchMedia !== 'function') return;
    const consulta = window.matchMedia('(prefers-color-scheme: dark)');
    consulta.addEventListener('change', atualizar);
    return () => consulta.removeEventListener('change', atualizar);
  }, [preferencia]);

  // Outra aba mudou o tema: acompanha.
  useEffect(() => {
    const aoMudar = (e: StorageEvent) => {
      if (e.key === CHAVE_TEMA) setPreferencia(lerPreferencia());
    };
    window.addEventListener('storage', aoMudar);
    return () => window.removeEventListener('storage', aoMudar);
  }, []);

  const definir = useCallback((nova: PreferenciaDeTema) => {
    try {
      localStorage.setItem(CHAVE_TEMA, nova);
    } catch {
      // sem armazenamento: vale só nesta visita
    }
    setPreferencia(nova);
  }, []);

  const valor = useMemo(() => ({ preferencia, tema, definir }), [preferencia, tema, definir]);
  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

export function useTema(): ContextoDoTema {
  const contexto = useContext(Contexto);
  if (!contexto) throw new Error('useTema precisa estar dentro de <TemaProvider>');
  return contexto;
}

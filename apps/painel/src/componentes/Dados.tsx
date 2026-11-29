import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { api, listarTudo } from '../api';
import type { Pagina, Usina } from '../tipos';
import { Carregamento } from './Carregamento';

export function useCatalogoUsinas() {
  const [data, setData] = useState<Pagina<Usina> | null>(null),
    [erro, setErro] = useState(''),
    [loading, setLoading] = useState(true),
    [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setErro('');
    void listarTudo<Usina>('/plants')
      .then((itens) => {
        if (active) setData({ itens, total: itens.length, pagina: 1, porPagina: 100 });
      })
      .catch((e: unknown) => {
        if (active) setErro(mensagem(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [version]);
  return { data, erro, loading, reload: () => setVersion((v) => v + 1) };
}

export function useDados<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null),
    [erro, setErro] = useState(''),
    [loading, setLoading] = useState(false),
    [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    setData(null);
    setErro('');
    setLoading(!!path);
    if (path)
      void api<T>(path)
        .then((value) => {
          if (active) setData(value);
        })
        .catch((e: unknown) => {
          if (active) setErro(e instanceof Error ? e.message : 'Falha ao carregar');
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    return () => {
      active = false;
    };
  }, [path, version]);
  return { data, erro, loading, reload: () => setVersion((n) => n + 1) };
}
export function Estado({
  loading,
  erro,
  reload,
  texto = 'Carregando dados...',
}: {
  loading: boolean;
  erro: string;
  reload: () => void;
  texto?: string;
}) {
  return (
    <>
      {loading && <Carregamento mensagem={texto} />}
      {erro && (
        <div className="erro" role="alert">
          {erro}{' '}
          <button type="button" onClick={reload}>
            Tentar novamente
          </button>
        </div>
      )}
    </>
  );
}
export function Feedback({ erro, aviso }: { erro?: string; aviso?: string }) {
  return (
    <>
      {erro && (
        <p className="erro" role="alert">
          {erro}
        </p>
      )}
      {aviso && (
        <p className="feedback-sucesso" role="status">
          {aviso}
        </p>
      )}
    </>
  );
}

export function PainelEdicao({ titulo, children }: { titulo: string; children: ReactNode }) {
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const origem = document.activeElement;
    heading.current?.focus();
    return () => {
      if (origem instanceof HTMLElement && origem.isConnected) origem.focus({ preventScroll: true });
    };
  }, []);
  return (
    <section className="cartao painel-edicao" aria-labelledby={id}>
      <h2 id={id} tabIndex={-1} ref={heading}>
        {titulo}
      </h2>
      {children}
    </section>
  );
}

const ROTULOS: Record<string, string> = {
  ONLINE: 'Online',
  OFFLINE: 'Offline',
  UNKNOWN: 'Sem dados',
  FAULT: 'Falha',
  WARNING: 'Atenção',
  MAINTENANCE: 'Em manutenção',
  MANUAL: 'Manual',
  IMPORTED: 'Importada',
  ADMIN: 'Administrador',
  OPERATOR: 'Operador',
  CLIENT: 'Cliente',
  OPEN: 'Aberto',
  ACKNOWLEDGED: 'Reconhecido',
  RESOLVED: 'Resolvido',
  CRITICAL: 'Crítico',
  INFO: 'Informativo',
  ACTIVE: 'Ativo',
  DETACHED: 'Desvinculado',
  UNLINKED: 'Sem vínculo',
  PAUSED: 'Pausado',
  WAITING: 'Aguardando leitura',
  STALE: 'Leitura antiga',
};
export const rotulo = (valor: string) => ROTULOS[valor] ?? valor;
export function Paginacao({
  pagina,
  total,
  tamanho = 20,
  mudar,
  nome = 'Paginação',
}: {
  pagina: number;
  total: number;
  tamanho?: number;
  mudar: (n: number) => void;
  nome?: string;
}) {
  const pages = Math.max(1, Math.ceil(total / tamanho));
  return (
    <nav className="paginacao" aria-label={nome}>
      <button type="button" disabled={pagina <= 1} onClick={() => mudar(pagina - 1)}>
        Anterior
      </button>
      <span>
        Página {pagina} de {pages} · {total} registros
      </span>
      <button type="button" disabled={pagina >= pages} onClick={() => mudar(pagina + 1)}>
        Próxima
      </button>
    </nav>
  );
}
export function Titulo({ titulo, children }: { titulo: string; children?: ReactNode }) {
  useEffect(() => {
    document.title = `${titulo} | SolarSystem`;
  }, [titulo]);
  return (
    <header className="catalogo-heading">
      <h1>{titulo}</h1>
      <div className="catalogo-actions">{children}</div>
    </header>
  );
}
export const mensagem = (error: unknown) =>
  error instanceof Error ? error.message : 'Não foi possível concluir a operação';
export const dataHora = (value?: string | null) =>
  value ? new Date(value).toLocaleString('pt-BR') : 'Não informado';
export const UFS = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(
  ' ',
);

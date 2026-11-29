import { Component, lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { api } from '../api';
import { useAuth } from '../auth';
import type { RespostaMapa, StatusUsina } from '../tipos';
import { Carregamento } from './Carregamento';
import { mensagem } from './Dados';
import { Icone } from './Icone';
import { STATUS_USINA } from './statusUsina';

// O Leaflet só é baixado quando existe usina para desenhar.
const MapaUsinas = lazy(() => import('./MapaUsinas'));

// Uma falha do mapa (biblioteca, tiles, chunk) não pode derrubar o restante da Visão Geral.
class LimiteDeErro extends Component<
  { children: ReactNode; aoTentarDeNovo: () => void },
  { falhou: boolean }
> {
  state = { falhou: false };
  static getDerivedStateFromError() {
    return { falhou: true };
  }
  render() {
    if (!this.state.falhou) return this.props.children;
    return (
      <div role="alert" className="erro mapa-erro">
        Não foi possível exibir o mapa. O restante do painel continua disponível.
        <button
          type="button"
          onClick={() => {
            this.setState({ falhou: false });
            this.props.aoTentarDeNovo();
          }}
        >
          Tentar novamente
        </button>
      </div>
    );
  }
}

export function PainelMapa() {
  const { usuario } = useAuth();
  const staff = usuario?.role !== 'CLIENT';
  const [dados, setDados] = useState<RespostaMapa | null>(null);
  const [erro, setErro] = useState('');
  const [tentativa, setTentativa] = useState(0);

  useEffect(() => {
    let ativo = true;
    const carregar = () =>
      api<RespostaMapa>('/plants/map')
        .then((novo) => {
          if (!ativo) return;
          // Só troca o estado se algo mudou: evita recriar os marcadores (e fechar o cartão aberto).
          setDados((atual) => (atual && JSON.stringify(atual) === JSON.stringify(novo) ? atual : novo));
          setErro('');
        })
        .catch((e: unknown) => {
          if (ativo) setErro(mensagem(e));
        });
    void carregar();
    const timer = setInterval(carregar, 60_000); // mesma cadência do restante da Visão Geral
    return () => {
      ativo = false;
      clearInterval(timer);
    };
  }, [tentativa]);

  const porStatus = useMemo(() => {
    const contagem = new Map<StatusUsina, number>();
    for (const usina of dados?.itens ?? []) {
      const status: StatusUsina = usina.status in STATUS_USINA ? usina.status : 'UNKNOWN';
      contagem.set(status, (contagem.get(status) ?? 0) + 1);
    }
    return (Object.keys(STATUS_USINA) as StatusUsina[])
      .map((status) => ({ status, quantidade: contagem.get(status) ?? 0 }))
      .filter((item) => item.quantidade > 0);
  }, [dados]);

  const tentarDeNovo = () => {
    setErro('');
    setDados(null);
    setTentativa((v) => v + 1);
  };
  const sem = dados?.semLocalizacao;

  let conteudo: ReactNode;
  if (erro && !dados) {
    conteudo = (
      <div role="alert" className="erro mapa-erro">
        {erro}
        <button type="button" onClick={tentarDeNovo}>
          Tentar novamente
        </button>
      </div>
    );
  } else if (!dados) {
    conteudo = (
      <div className="mapa-espera">
        <Carregamento mensagem="Carregando mapa..." />
      </div>
    );
  } else if (dados.itens.length === 0) {
    conteudo = (
      <div className="mapa-vazio">
        <Icone nome="usina" tamanho={36} />
        <strong>Nenhuma usina com localização cadastrada</strong>
        <p className="sutil">
          {staff
            ? 'Informe latitude e longitude no cadastro das usinas para que elas apareçam no mapa.'
            : 'A localização das suas usinas ainda não foi cadastrada.'}
        </p>
      </div>
    );
  } else {
    conteudo = (
      <LimiteDeErro aoTentarDeNovo={tentarDeNovo}>
        <Suspense
          fallback={
            <div className="mapa-espera">
              <Carregamento mensagem="Carregando mapa..." />
            </div>
          }
        >
          <MapaUsinas itens={dados.itens} />
        </Suspense>
      </LimiteDeErro>
    );
  }

  return (
    <section className="mapa-bloco" aria-label="Localização das usinas">
      <article className="cartao mapa-cartao">
        <header className="cartao-topo">
          <h2>Mapa das usinas</h2>
          <span className="sutil">
            {dados
              ? `${dados.total} localizada(s)${sem && sem.total > 0 ? ` · ${sem.total} sem localização` : ''}`
              : ''}
          </span>
        </header>
        {conteudo}
        {erro && dados && (
          <p className="sutil" role="status">
            Não foi possível atualizar o mapa agora. Exibindo os últimos dados carregados.
          </p>
        )}
      </article>

      <aside className="cartao mapa-resumo" aria-label="Resumo do mapa">
        <header className="cartao-topo">
          <h2>No mapa</h2>
        </header>
        {dados && dados.itens.length > 0 ? (
          <ul className="legenda">
            {porStatus.map((item) => (
              <li key={item.status}>
                <i className={STATUS_USINA[item.status].classe} />
                {STATUS_USINA[item.status].rotulo}
                <b>{item.quantidade}</b>
              </li>
            ))}
          </ul>
        ) : (
          <p className="sutil">{dados ? 'Nenhuma usina localizada.' : 'Carregando...'}</p>
        )}
        {dados?.truncado && (
          <p className="sutil">O mapa exibe apenas as primeiras usinas localizadas (limite de 5.000).</p>
        )}
        {sem && sem.total > 0 && (
          <div className="mapa-sem-local">
            <h3>Sem localização ({sem.total})</h3>
            <p className="sutil">
              {staff
                ? 'Cadastre latitude e longitude para exibir estas usinas no mapa.'
                : 'A localização destas usinas ainda não foi cadastrada.'}
            </p>
            <ul>
              {sem.itens.slice(0, 5).map((usina) => (
                <li key={usina.id}>
                  {staff ? <Link to={`/usinas/${usina.id}`}>{usina.name}</Link> : usina.name}
                </li>
              ))}
            </ul>
            {sem.total > 5 && <p className="sutil">e mais {sem.total - 5}.</p>}
          </div>
        )}
      </aside>
    </section>
  );
}

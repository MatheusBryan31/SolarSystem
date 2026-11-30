import { Navigate, Route, Routes, useLocation, useSearchParams } from 'react-router';
import { useAuth } from './auth';
import { Layout } from './componentes/Layout';
import { Inicio } from './paginas/Inicio';
import { Login } from './paginas/Login';
import { FormularioSenha, RecuperarSenha } from './paginas/Senha';
import { Usinas } from './paginas/Usinas';
import { UsinaDetalhes } from './paginas/UsinaDetalhes';
import { Cadastros } from './paginas/Cadastros';
import { Alarmes } from './paginas/Alarmes';
import { Relatorios } from './paginas/Relatorios';
import { Configuracoes } from './paginas/Configuracoes';
import { Carregamento } from './componentes/Carregamento';

// Inversores agora são equipamentos da usina (detalhes dela). O endereço antigo continua funcionando:
// leva à usina pedida em ?usina=, ou à lista de usinas.
function InversoresMovidos() {
  const [params] = useSearchParams();
  const usina = params.get('usina');
  return <Navigate to={usina && /^[a-zA-Z0-9-]+$/.test(usina) ? `/usinas/${usina}` : '/usinas'} replace />;
}

// O MAPA DO PAINEL: qual endereço mostra qual tela
export function App() {
  const { usuario, carregando, erroDeSessao, verificarSessao } = useAuth();
  const local = useLocation();

  if (carregando)
    return (
      <main className="tela-cheia" aria-busy="true">
        <Carregamento mensagem="Verificando sua sessão..." tela />
      </main>
    );
  if (local.pathname === '/recuperar-senha') return <RecuperarSenha />;
  if (local.pathname === '/redefinir-senha') {
    return (
      <main className="tela-cheia">
        <FormularioSenha redefinir />
      </main>
    );
  }
  if (erroDeSessao) {
    return (
      <div className="tela-cheia">
        <div>
          <p role="alert">Não foi possível verificar sua sessão.</p>
          <button className="botao" type="button" onClick={verificarSessao}>
            Tentar novamente
          </button>
        </div>
      </div>
    );
  }

  // Deslogado: só existe a tela de login; qualquer outro endereço manda para ela
  if (!usuario) {
    return (
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route
          path="*"
          element={
            <Navigate to="/login" replace state={{ retorno: local.pathname + local.search + local.hash }} />
          }
        />
      </Routes>
    );
  }

  // Logado: as telas internas, todas dentro do Layout (menu lateral + topo)
  const retorno: unknown = local.state?.retorno;
  const destino =
    typeof retorno === 'string' &&
    /^\/(?:usinas(?:\/[a-zA-Z0-9-]+)?|clientes|usuarios|alarmes|relatorios|configuracoes|alterar-senha)?(?:[?#]|$)/.test(
      retorno,
    )
      ? retorno
      : '/';
  return (
    <Routes>
      <Route path="/login" element={<Navigate to={destino} replace />} />
      <Route element={<Layout />}>
        <Route path="/" element={<Inicio />} />
        <Route path="/usinas" element={<Usinas />} />
        <Route path="/usinas/cadastro" element={<UsinaDetalhes key="cadastro" nova />} />
        <Route path="/usinas/:id" element={<UsinaDetalhes key="detalhes" />} />
        <Route path="/inversores" element={<InversoresMovidos />} />
        <Route path="/clientes" element={<Cadastros key="clientes" />} />
        <Route path="/usuarios" element={<Cadastros key="usuarios" usuarios />} />
        <Route path="/alarmes" element={<Alarmes />} />
        <Route path="/relatorios" element={<Relatorios />} />
        <Route path="/configuracoes" element={<Configuracoes />} />
        <Route path="/alterar-senha" element={<FormularioSenha />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

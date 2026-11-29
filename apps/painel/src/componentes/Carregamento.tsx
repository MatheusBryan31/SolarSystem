import { useEffect, useRef, useState } from 'react';

export function Carregamento({ mensagem, tela = false }: { mensagem: string; tela?: boolean }) {
  const status = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!tela) return;
    const origem = document.activeElement;
    status.current?.focus();
    return () => {
      if (origem instanceof HTMLElement && origem.isConnected) origem.focus({ preventScroll: true });
    };
  }, [tela]);
  return (
    <div
      className={tela ? 'carregamento-overlay' : 'carregamento'}
      role="status"
      aria-live="polite"
      tabIndex={tela ? -1 : undefined}
      ref={status}
    >
      <span className="carregamento-conteudo">
        <span className="spinner" aria-hidden="true" />
        <span>{mensagem}</span>
      </span>
    </div>
  );
}

// Cada instância protege uma seção. Seções independentes podem trabalhar ao mesmo tempo.
export function useOperacao() {
  const pendente = useRef(false);
  const [mensagem, setMensagem] = useState('');
  function iniciar(texto: string) {
    if (pendente.current) return false;
    pendente.current = true;
    setMensagem(texto);
    return true;
  }
  function finalizar() {
    pendente.current = false;
    setMensagem('');
  }
  return { ocupado: !!mensagem, mensagem, iniciar, finalizar };
}

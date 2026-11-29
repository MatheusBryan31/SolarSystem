import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';

/*
 * CONFIRMAÇÃO EM MODAL: substitui window.confirm() por um <dialog> da própria página.
 * Diálogos nativos são bloqueados por alguns navegadores embutidos e não podem ser
 * estilizados nem testados com seletores de acessibilidade.
 *
 * Uso:
 *   const { pedir, dialogo } = useConfirmacao();
 *   pedir({ titulo, mensagem, rotulo: 'Confirmar', acao: () => void fazer() });
 *   ...
 *   return <div>{...}{dialogo}</div>;
 */

export interface PedidoDeConfirmacao {
  titulo: string;
  mensagem: ReactNode;
  // Texto do botão que confirma. Deve ser diferente do texto do botão que abriu o modal.
  rotulo: string;
  acao: () => void;
  // Ação destrutiva: o botão de confirmar fica vermelho.
  perigo?: boolean;
}

export function useConfirmacao() {
  const [pedido, setPedido] = useState<PedidoDeConfirmacao | null>(null);
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();

  useEffect(() => {
    const elemento = ref.current;
    if (pedido && elemento && !elemento.open) elemento.showModal();
  }, [pedido]);

  const pedir = useCallback((novo: PedidoDeConfirmacao) => setPedido(novo), []);

  const dialogo = pedido ? (
    <dialog
      ref={ref}
      className="cartao confirmar-exclusao"
      aria-labelledby={`${id}-titulo`}
      aria-describedby={`${id}-descricao`}
      onClose={() => setPedido(null)}
    >
      <h2 id={`${id}-titulo`}>{pedido.titulo}</h2>
      <div id={`${id}-descricao`}>{pedido.mensagem}</div>
      <div className="acoes-form">
        <button type="button" autoFocus onClick={() => ref.current?.close()}>
          Cancelar
        </button>
        <button
          type="button"
          className={pedido.perigo ? 'botao excluir-usina' : 'botao'}
          onClick={() => {
            const acao = pedido.acao;
            ref.current?.close();
            acao();
          }}
        >
          {pedido.rotulo}
        </button>
      </div>
    </dialog>
  ) : null;

  return { pedir, dialogo };
}

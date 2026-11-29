import { useState, type FormEvent } from 'react';
import { api } from '../api';
import { Carregamento, useOperacao } from './Carregamento';
import { Feedback, mensagem } from './Dados';

export interface ClienteCriado {
  id: string;
  name: string;
  email: string;
  firstAccess?: string;
}

// O mesmo formulário no cadastro de clientes e durante o cadastro da usina.
export function CadastroCliente({
  onCriado,
  onCancelar,
  onOcupado,
}: {
  onCriado: (cliente: ClienteCriado) => void;
  onCancelar: () => void;
  onOcupado?: (ocupado: boolean) => void;
}) {
  const [name, setName] = useState(''),
    [email, setEmail] = useState('');
  const [document, setDocument] = useState(''),
    [phone, setPhone] = useState('');
  const [erro, setErro] = useState('');
  const { ocupado, iniciar, finalizar } = useOperacao();
  async function salvar(event: FormEvent) {
    event.preventDefault();
    if (!iniciar('Salvando cliente...')) return;
    onOcupado?.(true);
    setErro('');
    try {
      const cliente = await api<ClienteCriado>('/clients', {
        metodo: 'POST',
        corpo: {
          name,
          email,
          document: document || null,
          phone: phone || null,
        },
      });
      onCriado(cliente);
    } catch (error) {
      setErro(mensagem(error));
    } finally {
      finalizar();
      onOcupado?.(false);
    }
  }
  return (
    <form className="catalogo-form" onSubmit={salvar} aria-busy={ocupado}>
      <p>
        Um único cadastro cria o cliente e sua conta CLIENT. Ele definirá a própria senha pelo link temporário
        enviado ao e-mail informado.
      </p>
      <Feedback erro={erro} />
      {ocupado && <Carregamento mensagem="Salvando cliente..." />}
      <fieldset className="campos-grade" disabled={ocupado}>
        <label>
          Nome
          <input
            required
            minLength={2}
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          E-mail
          <input
            required
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <label>
          CPF/CNPJ (somente números)
          <input
            maxLength={14}
            pattern="([0-9]{11}|[0-9]{14})"
            value={document}
            onChange={(e) => setDocument(e.target.value)}
          />
        </label>
        <label>
          Telefone
          <input maxLength={20} value={phone} onChange={(e) => setPhone(e.target.value)} />
        </label>
        <div className="catalogo-actions">
          <button className="botao" disabled={ocupado}>
            {ocupado ? 'Salvando…' : 'Salvar'}
          </button>
          <button type="button" disabled={ocupado} onClick={onCancelar}>
            Cancelar
          </button>
        </div>
      </fieldset>
    </form>
  );
}

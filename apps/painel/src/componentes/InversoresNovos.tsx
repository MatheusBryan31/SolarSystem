import { useId } from 'react';
import { chaveDoModelo, rotuloDoModelo, validarInversor, type ModeloDoCatalogo } from '../validacaoInversor';

export interface InversorNovo {
  modelo: string; // "fabricante|modelo"
  serie: string;
}

// Inversores informados JUNTO com o cadastro da usina. Eles só são enviados à API depois que a usina
// é criada (a usina é quem tem o identificador), um por um, passando pelas mesmas regras do servidor.
export function InversoresNovos({
  itens,
  catalogo,
  definitivo,
  mostrarErros,
  desabilitado,
  aoMudar,
}: {
  itens: InversorNovo[];
  catalogo: ModeloDoCatalogo[];
  definitivo: boolean;
  mostrarErros: boolean;
  desabilitado: boolean;
  aoMudar: (itens: InversorNovo[]) => void;
}) {
  const id = useId();
  const mudar = (i: number, parte: Partial<InversorNovo>) =>
    aoMudar(itens.map((item, k) => (k === i ? { ...item, ...parte } : item)));

  return (
    <fieldset className="form-secao" disabled={desabilitado}>
      <legend>Inversores (opcional)</legend>
      <p className="sutil ajuda-form" style={{ gridColumn: '1 / -1' }}>
        Você também pode adicionar os inversores depois, nos detalhes da usina.
      </p>
      {!definitivo && catalogo.length > 0 && (
        <p className="aviso-simulacao" style={{ gridColumn: '1 / -1' }}>
          Catálogo de modelos demonstrativo: os três modelos definitivos ainda estão pendentes de definição
          pela equipe.
        </p>
      )}
      {itens.map((item, i) => {
        const erros = mostrarErros ? validarInversor(item.modelo, item.serie, catalogo) : {};
        return (
          <div key={i} className="inversor-novo" role="group" aria-label={`Inversor ${i + 1}`}>
            <div className="campo-form">
              <label htmlFor={`${id}-modelo-${i}`}>Modelo do inversor {i + 1}</label>
              <select
                id={`${id}-modelo-${i}`}
                value={item.modelo}
                aria-invalid={erros.modelo ? true : undefined}
                aria-describedby={erros.modelo ? `${id}-modelo-${i}-erro` : undefined}
                onChange={(e) => mudar(i, { modelo: e.target.value })}
              >
                <option value="">Selecione um modelo do catálogo</option>
                {catalogo.map((m) => (
                  <option key={chaveDoModelo(m)} value={chaveDoModelo(m)}>
                    {rotuloDoModelo(m)}
                  </option>
                ))}
              </select>
              {erros.modelo && (
                <span id={`${id}-modelo-${i}-erro`} className="erro-campo">
                  {erros.modelo}
                </span>
              )}
            </div>
            <div className="campo-form">
              <label htmlFor={`${id}-serie-${i}`}>Número de série do inversor {i + 1}</label>
              <input
                id={`${id}-serie-${i}`}
                maxLength={160}
                value={item.serie}
                aria-invalid={erros.serie ? true : undefined}
                aria-describedby={erros.serie ? `${id}-serie-${i}-erro` : undefined}
                onChange={(e) => mudar(i, { serie: e.target.value })}
              />
              {erros.serie && (
                <span id={`${id}-serie-${i}-erro`} className="erro-campo">
                  {erros.serie}
                </span>
              )}
            </div>
            <button
              type="button"
              className="remover-inversor"
              onClick={() => aoMudar(itens.filter((_, k) => k !== i))}
            >
              Remover inversor {i + 1}
            </button>
          </div>
        );
      })}
      <div className="form-linha">
        <button
          type="button"
          disabled={desabilitado || catalogo.length === 0}
          onClick={() => aoMudar([...itens, { modelo: '', serie: '' }])}
        >
          Adicionar inversor
        </button>
      </div>
    </fieldset>
  );
}

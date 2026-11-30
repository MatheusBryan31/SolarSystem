import { useEffect, useRef, useState } from 'react';
import { api, ErroDaApi } from '../api';
import {
  SEM_CONSULTA,
  cepRepetido,
  cepSomenteDigitos,
  type ConsultaCep,
  type EnderecoCep,
} from '../validacaoUsina';

/*
 * CONSULTA DE CEP do formulário de usina. Quem consulta o serviço de endereços é a API
 * (GET /api/cep/:cep); o navegador nunca fala com ele nem decide se um CEP existe.
 *
 *  - só consulta com os 8 dígitos completos e fora das sequências artificiais (00000-000...);
 *  - se o CEP muda no meio da consulta, a anterior é cancelada e a resposta atrasada é ignorada;
 *  - resultados definitivos (encontrado, inexistente) ficam em memória: o mesmo CEP não é consultado de novo;
 *  - falhas (serviço fora do ar, limite de consultas) NÃO ficam guardadas e permitem tentar de novo.
 */
export function useConsultaCep(cepDigitado: string, ativo: boolean) {
  const digitos = cepSomenteDigitos(cepDigitado);
  const [consulta, setConsulta] = useState<ConsultaCep>(SEM_CONSULTA);
  const [tentativa, setTentativa] = useState(0);
  const definitivos = useRef(new Map<string, ConsultaCep>());

  useEffect(() => {
    if (!ativo || digitos.length !== 8) {
      setConsulta(SEM_CONSULTA);
      return;
    }
    if (cepRepetido(digitos)) {
      setConsulta({ cep: digitos, fase: 'invalido', mensagem: 'CEP inválido. Use o formato 00000-000.' });
      return;
    }
    const guardado = definitivos.current.get(digitos);
    if (guardado) {
      setConsulta(guardado);
      return;
    }
    const controle = new AbortController();
    setConsulta({ cep: digitos, fase: 'consultando' });
    const concluir = (resultado: ConsultaCep, definitivo: boolean) => {
      if (controle.signal.aborted) return; // já foi substituída por outro CEP
      if (definitivo) definitivos.current.set(digitos, resultado);
      setConsulta(resultado);
    };
    api<EnderecoCep>(`/cep/${digitos}`, { sinal: controle.signal })
      .then((endereco) => concluir({ cep: digitos, fase: 'ok', endereco }, true))
      .catch((erro: unknown) => {
        if (controle.signal.aborted) return;
        const status = erro instanceof ErroDaApi ? erro.status : 0;
        if (status === 404)
          concluir({ cep: digitos, fase: 'inexistente', mensagem: 'CEP não encontrado.' }, true);
        else if (status === 400)
          concluir(
            { cep: digitos, fase: 'invalido', mensagem: 'CEP inválido. Use o formato 00000-000.' },
            false,
          );
        else
          concluir(
            {
              cep: digitos,
              fase: 'indisponivel',
              mensagem:
                erro instanceof Error && erro.message
                  ? erro.message
                  : 'Não foi possível verificar o CEP agora. Tente novamente em instantes.',
            },
            false,
          );
      });
    return () => controle.abort();
  }, [digitos, ativo, tentativa]);

  return { consulta, tentarDeNovo: () => setTentativa((v) => v + 1) };
}

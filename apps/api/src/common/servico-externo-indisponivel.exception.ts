import { HttpException, HttpStatus } from '@nestjs/common';

// Um serviço de terceiros (por exemplo, a consulta de CEP) não respondeu. Diferente dos demais
// erros 5xx, a mensagem é escrita para a pessoa usuária e pode ser exibida como está.
export class ServicoExternoIndisponivelException extends HttpException {
  constructor(mensagem: string) {
    super(mensagem, HttpStatus.SERVICE_UNAVAILABLE);
  }
}

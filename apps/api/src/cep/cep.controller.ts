import {
  BadRequestException,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  NotFoundException,
  Param,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import type { UsuarioAutenticado } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { Roles } from '../auth/roles.decorator';
import { ServicoExternoIndisponivelException } from '../common/servico-externo-indisponivel.exception';
import { CepError, CepService } from './cep.service';

const JANELA_MS = 60_000;
const LIMITE_POR_USUARIO = 30; // consultas por minuto: a rota repassa chamadas a um serviço externo
const MAXIMO_DE_CONTADORES = 5000;

@Controller('cep')
export class CepController {
  private readonly contadores = new Map<string, { consultas: number; expiraEm: number }>();

  constructor(private readonly cep: CepService) {}

  // Usada pelo formulário de cadastro para preencher o endereço. Só a equipe cadastra usinas.
  @Get(':cep')
  @Roles(Role.ADMIN, Role.OPERATOR)
  async consultar(@Param('cep') cep: string, @CurrentUser() usuario: UsuarioAutenticado) {
    this.limitar(usuario.id);
    try {
      return await this.cep.consultar(cep);
    } catch (erro) {
      if (!(erro instanceof CepError)) throw erro;
      // 400: formato inválido; 404: o CEP não existe; 503: não foi possível verificar.
      if (erro.codigo === 'FORMATO') throw new BadRequestException(erro.message);
      if (erro.codigo === 'NAO_ENCONTRADO') throw new NotFoundException(erro.message);
      throw new ServicoExternoIndisponivelException(erro.message);
    }
  }

  private limitar(usuarioId: string) {
    const agora = Date.now();
    if (this.contadores.size >= MAXIMO_DE_CONTADORES)
      for (const [chave, contador] of this.contadores)
        if (contador.expiraEm <= agora) this.contadores.delete(chave);
    const atual = this.contadores.get(usuarioId);
    if (!atual || atual.expiraEm <= agora) {
      this.contadores.set(usuarioId, { consultas: 1, expiraEm: agora + JANELA_MS });
      return;
    }
    if (++atual.consultas > LIMITE_POR_USUARIO)
      throw new HttpException(
        'Muitas consultas de CEP. Aguarde um instante e tente novamente.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
  }
}

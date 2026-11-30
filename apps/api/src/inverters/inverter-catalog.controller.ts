import { Controller, Get } from '@nestjs/common';
import { CATALOGO_DEFINITIVO, CATALOGO_DE_INVERSORES } from './inverter-catalog';

// Qualquer usuário autenticado consulta o catálogo (é só a lista de opções do formulário).
@Controller('inverter-catalog')
export class InverterCatalogController {
  @Get()
  listar() {
    return { definitivo: CATALOGO_DEFINITIVO, itens: CATALOGO_DE_INVERSORES };
  }
}

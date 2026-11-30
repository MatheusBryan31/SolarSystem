import { Module } from '@nestjs/common';
import { CepController } from './cep.controller';
import { CepService } from './cep.service';

@Module({
  controllers: [CepController],
  // Fábrica: o serviço recebe opções (fetch, tempo limite) e não é injetável por tipo.
  providers: [{ provide: CepService, useFactory: () => new CepService() }],
  exports: [CepService],
})
export class CepModule {}

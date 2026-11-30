import { Module } from '@nestjs/common';
import { CepModule } from '../cep/cep.module';
import { PlantsController } from './plants.controller';
import { PlantsService } from './plants.service';
import { PlantCatalogService } from './plant-catalog.service';

@Module({
  imports: [CepModule],
  controllers: [PlantsController],
  providers: [PlantsService, PlantCatalogService],
  exports: [PlantCatalogService],
})
export class PlantsModule {}

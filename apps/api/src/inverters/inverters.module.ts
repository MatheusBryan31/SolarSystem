import { Module } from '@nestjs/common';
import { InverterCatalogController } from './inverter-catalog.controller';
import { InvertersController } from './inverters.controller';
import { InvertersService } from './inverters.service';

@Module({ controllers: [InvertersController, InverterCatalogController], providers: [InvertersService] })
export class InvertersModule {}

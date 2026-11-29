import { Module } from '@nestjs/common';
import { ClientsController } from './clients.controller';
import { ClientsService } from './clients.service';
import { AuthModule } from '../auth/auth.module';
import { AccountDeletionModule } from '../accounts/account-deletion.module';

@Module({
  imports: [AuthModule, AccountDeletionModule],
  controllers: [ClientsController],
  providers: [ClientsService],
})
export class ClientsModule {}

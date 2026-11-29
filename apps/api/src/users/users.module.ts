import { Module } from '@nestjs/common';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { AccountDeletionModule } from '../accounts/account-deletion.module';

@Module({
  imports: [AccountDeletionModule],
  controllers: [UsersController],
  providers: [UsersService],
})
export class UsersModule {}

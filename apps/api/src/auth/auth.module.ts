import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { LoginRateLimitGuard } from './login-rate-limit.guard';
import { PasswordMailer } from './password-mailer';
import { PasswordService } from './password.service';
import { RolesGuard } from './roles.guard';

@Module({
  imports: [
    // registerAsync: espera o ConfigModule carregar o .env antes de configurar o JWT
    JwtModule.registerAsync({
      global: true,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.getOrThrow<string>('JWT_SECRET'),
        signOptions: { expiresIn: config.getOrThrow<number>('JWT_EXPIRES_IN') },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    LoginRateLimitGuard,
    PasswordMailer,
    PasswordService,
    { provide: APP_GUARD, useClass: AuthGuard }, // GuardGlobal: proteje todas as classes
    { provide: APP_GUARD, useClass: RolesGuard }, // roda depois do AuthGuard
  ],
  exports: [PasswordService],
})
export class AuthModule {}

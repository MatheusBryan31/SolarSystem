import { Body, Controller, Get, Header, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AuthService } from './auth.service';
import type { UsuarioAutenticado } from './auth.types';
import { CurrentUser } from './current-user.decorator';
import { LoginRateLimitGuard } from './login-rate-limit.guard';
import { loginSchema, type LoginDto } from './login.schema';
import {
  alterarSenhaSchema,
  recuperarSenhaSchema,
  redefinirSenhaSchema,
  type AlterarSenhaDto,
  type RecuperarSenhaDto,
  type RedefinirSenhaDto,
} from './password.schema';
import { PasswordService } from './password.service';
import { Public } from './public.decorator';
import { NOME_DO_COOKIE, lerTokenDoCookie, opcoesDoCookie } from './sessao-cookie';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly config: ConfigService,
    private readonly senhas: PasswordService,
  ) {}

  private get producao() {
    return this.config.getOrThrow<string>('NODE_ENV') === 'production';
  }

  @Public()
  @Post('login')
  @UseGuards(LoginRateLimitGuard)
  @Header('Cache-Control', 'no-store')
  @HttpCode(200) // login não cria nada: 200 OK em vez do 201 padrão do POST
  async login(
    @Body(new ZodValidationPipe(loginSchema)) dados: LoginDto,
    @Res({ passthrough: true }) res: Response, // passthrough: o Nest continua enviando o return
  ) {
    const { accessToken, usuario } = await this.authService.login(dados);
    const validade = this.config.getOrThrow<number>('JWT_EXPIRES_IN');
    res.cookie(NOME_DO_COOKIE, accessToken, opcoesDoCookie(this.producao, validade));
    return { usuario }; // o token NÃO vai no corpo: o JavaScript da página nunca o vê
  }

  @Public() // quem tem a sessão vencida também precisa conseguir "sair"
  @Post('logout')
  @Header('Cache-Control', 'no-store')
  @HttpCode(204) // 204 No Content: deu certo e não há nada para devolver
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.authService.encerrarSessao(lerTokenDoCookie(req)); // revoga o token no servidor
    res.clearCookie(NOME_DO_COOKIE, opcoesDoCookie(this.producao));
  }

  @Public()
  @Post('password/forgot')
  @UseGuards(LoginRateLimitGuard)
  @Header('Cache-Control', 'no-store')
  @HttpCode(202)
  recuperar(@Body(new ZodValidationPipe(recuperarSenhaSchema)) { email }: RecuperarSenhaDto) {
    this.senhas.solicitar(email);
    return { message: 'Se houver uma conta elegível, enviaremos as instruções por e-mail.' };
  }

  @Public()
  @Post('password/reset')
  @UseGuards(LoginRateLimitGuard)
  @Header('Cache-Control', 'no-store')
  @HttpCode(204)
  async redefinir(
    @Body(new ZodValidationPipe(redefinirSenhaSchema)) dados: RedefinirSenhaDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.senhas.redefinir(dados);
    res.clearCookie(NOME_DO_COOKIE, opcoesDoCookie(this.producao));
  }

  @Post('password/change')
  @UseGuards(LoginRateLimitGuard)
  @Header('Cache-Control', 'no-store')
  @HttpCode(204)
  async alterar(
    @CurrentUser() usuario: UsuarioAutenticado,
    @Body(new ZodValidationPipe(alterarSenhaSchema)) dados: AlterarSenhaDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.senhas.alterar(usuario.id, dados);
    res.clearCookie(NOME_DO_COOKIE, opcoesDoCookie(this.producao));
  }

  @Get('me') // sem @Public(): protegida pelo Guard
  @Header('Cache-Control', 'no-store')
  me(@CurrentUser() usuario: UsuarioAutenticado) {
    return usuario;
  }
}

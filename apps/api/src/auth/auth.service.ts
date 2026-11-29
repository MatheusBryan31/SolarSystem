import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { compare } from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';
import type { JwtPayload } from './auth.types';
import type { LoginDto } from './login.schema';

// Mantém o trabalho de bcrypt quando o e-mail não existe. O hash não pertence a uma conta.
const HASH_SEM_USUARIO = '$2b$12$o6zrVrpqLC7fR/RXO2m1jO1hZSfAFyyPLN.HnUQZCbPDlkO5CUZsO';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  async login({ email, senha }: LoginDto) {
    const usuario = await this.prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        active: true,
        passwordHash: true,
        sessionVersion: true,
      },
    });
    const senhaCorreta = await compare(senha, usuario?.passwordHash ?? HASH_SEM_USUARIO);

    // Mesma mensagem para "e-mail não existe" e "senha errada": não revelamos qual dos dois
    if (!usuario || !senhaCorreta || !usuario.active) {
      throw new UnauthorizedException('E-mail ou senha incorretos');
    }

    const payload: JwtPayload = { sub: usuario.id, role: usuario.role, sv: usuario.sessionVersion };
    return {
      accessToken: await this.jwt.signAsync(payload),
      // Montamos a resposta campo a campo: o passwordHash NUNCA sai da API
      usuario: { id: usuario.id, nome: usuario.name, email: usuario.email, role: usuario.role },
    };
  }
}

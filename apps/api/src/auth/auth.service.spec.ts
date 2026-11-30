import { JwtService } from '@nestjs/jwt';
import { compare } from 'bcryptjs';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';

jest.mock('bcryptjs', () => ({ compare: jest.fn() }));

describe('AuthService', () => {
  it('executa bcrypt e rejeita o login mesmo se o hash auxiliar corresponder', async () => {
    const prisma = { user: { findUnique: jest.fn().mockResolvedValue(null) } };
    const jwt = { signAsync: jest.fn() };
    const comparar = compare as jest.MockedFunction<(senha: string, hash: string) => Promise<boolean>>;
    comparar.mockResolvedValue(true);
    const service = new AuthService(prisma as unknown as PrismaService, jwt as unknown as JwtService);
    await expect(service.login({ email: 'ausente@example.test', senha: 'senha' })).rejects.toThrow(
      'E-mail ou senha incorretos',
    );
    expect(compare).toHaveBeenCalledWith('senha', expect.stringMatching(/^\$2b\$12\$/));
    expect(jwt.signAsync).not.toHaveBeenCalled();
  });

  describe('encerrarSessao (logout com revogação)', () => {
    const montar = (verify: jest.Mock) => {
      const prisma = { user: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) } };
      const service = new AuthService(
        prisma as unknown as PrismaService,
        { verifyAsync: verify } as unknown as JwtService,
      );
      return { prisma, service };
    };

    it('incrementa a versão de sessão só quando o token é autêntico e atual', async () => {
      const { prisma, service } = montar(jest.fn().mockResolvedValue({ sub: 'u1', sv: 3 }));
      await service.encerrarSessao('token');
      expect(prisma.user.updateMany).toHaveBeenCalledWith({
        where: { id: 'u1', sessionVersion: 3 },
        data: { sessionVersion: { increment: 1 } },
      });
    });

    it('token de versão antiga (sem campo sv) corresponde à versão zero', async () => {
      const { prisma, service } = montar(jest.fn().mockResolvedValue({ sub: 'u1' }));
      await service.encerrarSessao('token');
      expect(prisma.user.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'u1', sessionVersion: 0 } }),
      );
    });

    it('sem token, token inválido ou sem sujeito: não toca no banco e não falha', async () => {
      const ausente = montar(jest.fn());
      await expect(ausente.service.encerrarSessao(undefined)).resolves.toBeUndefined();
      const invalido = montar(jest.fn().mockRejectedValue(new Error('jwt malformed')));
      await expect(invalido.service.encerrarSessao('lixo')).resolves.toBeUndefined();
      const semSujeito = montar(jest.fn().mockResolvedValue({ role: 'ADMIN' }));
      await expect(semSujeito.service.encerrarSessao('token')).resolves.toBeUndefined();
      for (const { prisma } of [ausente, invalido, semSujeito])
        expect(prisma.user.updateMany).not.toHaveBeenCalled();
    });
  });
});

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
});

import { loginSchema } from '../auth/login.schema';
import { alterarSenhaSchema, recuperarSenhaSchema, redefinirSenhaSchema } from '../auth/password.schema';
import { vincularClienteSchema } from '../plants/plants.schemas';
import { atualizarUsuarioSchema, criarUsuarioSchema } from '../users/users.schemas';

// Mass assignment: campos que o cliente não deve controlar (perfil forçado, versão de sessão, hash...)
// precisam ser RECUSADOS, não ignorados em silêncio.
describe('schemas de corpo recusam campos desconhecidos', () => {
  const uuid = '11111111-1111-4111-8111-111111111111';
  const senha = 'SenhaSomenteTeste1';

  it.each([
    ['login', loginSchema, { email: 'a@example.test', senha: 'x', role: 'ADMIN' }],
    ['alterar senha', alterarSenhaSchema, { senhaAtual: 'x', novaSenha: senha, sessionVersion: 0 }],
    ['recuperar senha', recuperarSenhaSchema, { email: 'a@example.test', admin: true }],
    ['redefinir senha', redefinirSenhaSchema, { token: 't'.repeat(43), novaSenha: senha, userId: uuid }],
    ['vincular cliente', vincularClienteSchema, { clientId: uuid, active: true }],
    [
      'criar usuário',
      criarUsuarioSchema,
      { name: 'Teste', email: 'a@example.test', senha, passwordHash: 'x', sessionVersion: 9 },
    ],
    ['atualizar usuário', atualizarUsuarioSchema, { active: true, passwordHash: 'x' }],
  ])('%s', (_nome, schema, corpo) => {
    expect(schema.safeParse(corpo).success).toBe(false);
  });

  it('os campos legítimos continuam aceitos', () => {
    expect(loginSchema.safeParse({ email: 'A@Example.test', senha: 'x' }).success).toBe(true);
    expect(vincularClienteSchema.safeParse({ clientId: uuid }).success).toBe(true);
    expect(atualizarUsuarioSchema.safeParse({ active: false }).success).toBe(true);
    expect(recuperarSenhaSchema.safeParse({ email: 'a@example.test' }).success).toBe(true);
  });
});

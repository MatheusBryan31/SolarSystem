import { z } from 'zod';

// strictObject: campos desconhecidos são recusados (400), nunca ignorados em silêncio.
export const loginSchema = z.strictObject({
  email: z.string().trim().toLowerCase().email('E-mail inválido'),
  senha: z.string().min(1, 'Informe a senha'),
});

export type LoginDto = z.infer<typeof loginSchema>;

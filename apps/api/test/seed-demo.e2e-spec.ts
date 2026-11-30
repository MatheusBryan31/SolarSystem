import { PrismaClient, Role } from '@prisma/client';
import { compare } from 'bcryptjs';
import { CONTAS_DEMO, semearDemonstracao } from '../prisma/seed-demo';

const database = process.env.SOLARSYSTEM_PERMISSIONS_TEST_DATABASE_URL;
const suite = database ? describe : describe.skip;

// Seed demonstrativo no PostgreSQL descartável: cria os três perfis, é repetível e não sobrescreve nada.
suite('seed demonstrativo (PostgreSQL real e descartável)', () => {
  let prisma: PrismaClient;
  const senha = 'SenhaDemoSomenteTeste1';

  beforeAll(() => {
    const alvo = new URL(database!);
    expect(alvo.hostname).toBe('127.0.0.1');
    expect(alvo.pathname).toBe('/solarsystem_permissions_validation');
    prisma = new PrismaClient({ datasourceUrl: alvo.href });
  });
  afterAll(() => prisma?.$disconnect());

  it('cria cliente, três contas, usinas e inversores do catálogo; repetir não duplica nem altera', async () => {
    const primeiro = await semearDemonstracao(prisma, senha);
    // Outra suíte (seed-demo-dados) usa o mesmo banco e pode ter semeado antes: então nada novo é criado.
    const jaSemeado = primeiro.contasCriadas === 0;
    if (!jaSemeado) {
      expect(primeiro).toMatchObject({ clienteCriado: true, usinasCriadas: 2, inversoresCriados: 2 });
      expect(primeiro.contasCriadas).toBe(3);
    }

    const contas = await prisma.user.findMany({ where: { email: { in: CONTAS_DEMO.map((c) => c.email) } } });
    expect(contas.map((c) => c.role).sort()).toEqual([Role.ADMIN, Role.CLIENT, Role.OPERATOR].sort());
    const cliente = contas.find((c) => c.role === Role.CLIENT)!;
    expect(cliente.clientId).not.toBeNull();
    expect(contas.filter((c) => c.role !== Role.CLIENT).every((c) => c.clientId === null)).toBe(true);
    expect(contas).toHaveLength(3);
    if (!jaSemeado) expect(await compare(senha, contas[0].passwordHash)).toBe(true);

    // Segunda execução com OUTRA senha: nada é criado e nenhuma senha existente é trocada.
    const segundo = await semearDemonstracao(prisma, 'OutraSenhaDemoTeste2');
    expect(segundo).toEqual({
      contasCriadas: 0,
      clienteCriado: false,
      usinasCriadas: 0,
      inversoresCriados: 0,
    });
    const depois = await prisma.user.findUniqueOrThrow({ where: { email: CONTAS_DEMO[0].email } });
    expect(depois.passwordHash).toBe(contas.find((c) => c.email === CONTAS_DEMO[0].email)!.passwordHash);

    // As usinas demonstrativas são do cliente fictício e têm coordenadas válidas.
    const usinas = await prisma.plant.findMany({
      where: { name: { startsWith: 'Demo Usina' } },
      include: { inverters: true },
    });
    expect(usinas).toHaveLength(2);
    for (const usina of usinas) {
      expect(usina.clientId).toBe(cliente.clientId);
      expect(usina.inverters).toHaveLength(1);
      expect(usina.latitude).toBeLessThan(0);
    }
  });

  it('recusa senha curta sem gravar nada novo', async () => {
    await expect(semearDemonstracao(prisma, 'curta')).rejects.toThrow('pelo menos 10 caracteres');
  });
});

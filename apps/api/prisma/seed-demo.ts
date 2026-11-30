import { PrismaClient, Role } from '@prisma/client';
import { hash } from 'bcryptjs';
import { CATALOGO_DE_INVERSORES } from '../src/inverters/inverter-catalog';

/*
 * SEED DEMONSTRATIVO — só dados FICTÍCIOS, para apresentar o sistema com os três perfis.
 *
 * É separado do seed administrativo (`db:seed`) e SÓ roda quando for pedido de propósito:
 *   SEED_DEMO_CONFIRM=SIM  SEED_DEMO_PASSWORD=<senha com 10+ caracteres>  npm run db:seed:demo -w apps/api
 *
 * Proteções:
 *  - recusa NODE_ENV=production;
 *  - recusa banco que não seja local (localhost/127.0.0.1), salvo SEED_DEMO_ALLOW_REMOTE=SIM;
 *  - a senha vem do ambiente (nunca fica no código nem é impressa);
 *  - é idempotente e NÃO apaga nem sobrescreve nada: o que já existe é mantido como está
 *    (uma conta demo existente NÃO tem a senha trocada);
 *  - as medições e alarmes são gerados depois, pelo botão "Gerar dados de demonstração" da usina
 *    (provedor DEMO, ação de ADMIN), passando pelas regras reais do servidor.
 */

export const CONTAS_DEMO = [
  { name: 'Demo Administrador', email: 'demo.admin@example.test', role: Role.ADMIN },
  { name: 'Demo Operador', email: 'demo.operador@example.test', role: Role.OPERATOR },
  { name: 'Demo Cliente', email: 'demo.cliente@example.test', role: Role.CLIENT },
] as const;

const NOME_DO_CLIENTE = 'Cliente Demonstração (fictício)';

const USINAS_DEMO = [
  {
    name: 'Demo Usina Almenara',
    city: 'Almenara',
    state: 'MG',
    cep: '39900000',
    lat: -16.18,
    lon: -40.69,
    kwp: 25,
  },
  {
    name: 'Demo Usina Jequitinhonha',
    city: 'Jequitinhonha',
    state: 'MG',
    cep: '39960000',
    lat: -16.43,
    lon: -41.0,
    kwp: 75,
  },
] as const;

export interface ResumoDoSeed {
  contasCriadas: number;
  clienteCriado: boolean;
  usinasCriadas: number;
  inversoresCriados: number;
}

export async function semearDemonstracao(prisma: PrismaClient, senha: string): Promise<ResumoDoSeed> {
  if (senha.length < 10) throw new Error('A senha demonstrativa precisa ter pelo menos 10 caracteres.');
  const resumo: ResumoDoSeed = {
    contasCriadas: 0,
    clienteCriado: false,
    usinasCriadas: 0,
    inversoresCriados: 0,
  };

  let cliente = await prisma.client.findFirst({ where: { name: NOME_DO_CLIENTE } });
  if (!cliente) {
    cliente = await prisma.client.create({
      data: { name: NOME_DO_CLIENTE, email: 'contato@demo.example.test' },
    });
    resumo.clienteCriado = true;
  }

  const passwordHash = await hash(senha, 12);
  for (const conta of CONTAS_DEMO) {
    const existente = await prisma.user.findUnique({ where: { email: conta.email } });
    if (existente) continue; // nunca altera conta existente
    await prisma.user.create({
      data: { ...conta, passwordHash, clientId: conta.role === Role.CLIENT ? cliente.id : null },
    });
    resumo.contasCriadas++;
  }

  for (const [indice, usina] of USINAS_DEMO.entries()) {
    let planta = await prisma.plant.findFirst({ where: { name: usina.name } });
    if (!planta) {
      planta = await prisma.plant.create({
        data: {
          name: usina.name,
          origin: 'MANUAL',
          clientId: cliente.id,
          capacityKwp: usina.kwp,
          nominalPowerKw: usina.kwp * 0.9,
          installationType: indice === 0 ? 'ROOFTOP' : 'GROUND',
          postalCode: usina.cep,
          street: 'Rua Demonstrativa',
          city: usina.city,
          state: usina.state,
          latitude: usina.lat,
          longitude: usina.lon,
          technicalNotes: 'Usina FICTÍCIA para demonstração.',
        },
      });
      resumo.usinasCriadas++;
    }
    const modelo = CATALOGO_DE_INVERSORES[indice % CATALOGO_DE_INVERSORES.length];
    const serie = `DEMO-SEED-${String(indice + 1).padStart(3, '0')}`;
    const jaExiste = await prisma.inverter.findFirst({
      where: { manufacturerKey: modelo.manufacturer.toUpperCase(), serialKey: serie },
    });
    if (!jaExiste) {
      await prisma.inverter.create({
        data: {
          plantId: planta.id,
          manufacturer: modelo.manufacturer,
          manufacturerKey: modelo.manufacturer.toUpperCase(),
          model: modelo.model,
          serialNumber: serie,
          serialKey: serie,
          origin: 'MANUAL',
        },
      });
      resumo.inversoresCriados++;
    }
  }
  return resumo;
}

function validarAmbiente(): string {
  if (process.env.NODE_ENV === 'production') throw new Error('O seed demonstrativo é proibido em produção.');
  if (process.env.SEED_DEMO_CONFIRM !== 'SIM')
    throw new Error('Defina SEED_DEMO_CONFIRM=SIM para executar o seed demonstrativo de propósito.');
  const senha = process.env.SEED_DEMO_PASSWORD;
  if (!senha || senha.length < 10) throw new Error('Defina SEED_DEMO_PASSWORD (mínimo 10 caracteres).');
  const url = process.env.DATABASE_URL ?? '';
  const local = /@(localhost|127\.0\.0\.1|\[::1\])(:|\/)/.test(url);
  if (!local && process.env.SEED_DEMO_ALLOW_REMOTE !== 'SIM')
    throw new Error('DATABASE_URL não é local. Para usar outro banco, defina SEED_DEMO_ALLOW_REMOTE=SIM.');
  return senha;
}

// Só executa quando chamado diretamente (`tsx prisma/seed-demo.ts`), nunca ao ser importado pelos testes.
if (process.argv[1]?.split('\\').join('/').endsWith('prisma/seed-demo.ts')) {
  const prisma = new PrismaClient();
  void (async () => {
    const resumo = await semearDemonstracao(prisma, validarAmbiente());
    console.log('Seed demonstrativo concluído:', resumo);
    console.log('Contas:', CONTAS_DEMO.map((c) => `${c.email} (${c.role})`).join(', '));
  })()
    .catch((erro: unknown) => {
      console.error(erro instanceof Error ? erro.message : erro);
      process.exitCode = 1;
    })
    .finally(() => void prisma.$disconnect());
}

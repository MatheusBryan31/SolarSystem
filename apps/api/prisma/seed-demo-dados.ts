import { PrismaClient } from '@prisma/client';

/*
 * SEGUNDA ETAPA DO AMBIENTE DEMONSTRATIVO: medições, integração DEMO e alarmes.
 *
 * Roda DEPOIS do `db:seed:demo` e com a API LIGADA, porque usa a própria API (o mesmo caminho do botão
 * "Gerar dados de demonstração" do painel): login como o ADMIN demo e `POST /api/plants/:id/demo` em cada
 * usina demonstrativa. Assim as medições simuladas passam pelas regras reais do servidor e ficam gravadas
 * no PostgreSQL, marcadas como DEMO. Nada é inserido "na mão" nas tabelas de medições.
 *
 *   SEED_DEMO_CONFIRM=SIM  SEED_DEMO_PASSWORD=<a mesma senha do seed>  npm run db:seed:demo:dados -w apps/api
 *
 * Proteções: mesmas do seed (confirmação explícita, recusa produção, banco e API locais).
 */

const PREFIXO_DAS_USINAS = 'Demo Usina';
const EMAIL_DO_ADMIN = 'demo.admin@example.test';

export interface ResultadoDosDados {
  usinasAtivadas: number;
  usinasJaAtivas: number;
}

interface UsinaDaLista {
  id: string;
  name: string;
  revision: number;
  integrationId: string | null;
}

function cookieDaResposta(resposta: Response): string {
  const bruto = resposta.headers.getSetCookie?.() ?? [];
  const cookie = bruto.map((c) => c.split(';')[0]).find((c) => c.startsWith('solarsystem_sessao='));
  if (!cookie) throw new Error('Login sem cookie de sessão. Confira o e-mail e a senha demonstrativos.');
  return cookie;
}

export async function ativarDemonstracaoPelaApi(
  baseUrl: string,
  senha: string,
  email = EMAIL_DO_ADMIN,
): Promise<ResultadoDosDados> {
  const csrf = { 'X-CSRF-Protection': '1', 'Content-Type': 'application/json' };
  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: csrf,
    body: JSON.stringify({ email, senha }),
  });
  if (!login.ok) throw new Error(`Login recusado (HTTP ${login.status}). Rode antes o db:seed:demo.`);
  const cookie = cookieDaResposta(login);

  const lista = await fetch(
    `${baseUrl}/api/plants?busca=${encodeURIComponent(PREFIXO_DAS_USINAS)}&porPagina=100`,
    {
      headers: { Cookie: cookie },
    },
  );
  if (!lista.ok) throw new Error(`Não foi possível listar as usinas (HTTP ${lista.status}).`);
  const usinas = ((await lista.json()) as { itens: UsinaDaLista[] }).itens.filter((u) =>
    u.name.startsWith(PREFIXO_DAS_USINAS),
  );
  if (usinas.length === 0)
    throw new Error('Nenhuma usina demonstrativa encontrada. Rode antes o db:seed:demo.');

  const resultado: ResultadoDosDados = { usinasAtivadas: 0, usinasJaAtivas: 0 };
  for (const usina of usinas) {
    if (usina.integrationId) {
      resultado.usinasJaAtivas++; // repetir o comando não duplica nada
      continue;
    }
    const resposta = await fetch(`${baseUrl}/api/plants/${usina.id}/demo`, {
      method: 'POST',
      headers: { ...csrf, Cookie: cookie },
      body: JSON.stringify({ revision: usina.revision }),
    });
    if (!resposta.ok) throw new Error(`Falha ao gerar dados de "${usina.name}" (HTTP ${resposta.status}).`);
    resultado.usinasAtivadas++;
  }
  return resultado;
}

/*
 * ALARME PARA DEMONSTRAR. As regras só abrem alarme quando há problema; com dados saudáveis, nenhum. Para
 * mostrar o ciclo (reconhecer, resolver), este passo SIMULA uma perda de comunicação na usina "Jequitinhonha":
 * recua a hora da última leitura dela. A regra real (`avaliarUsina`, "sem dados há mais de 60 minutos") abre
 * o alarme na próxima avaliação (até ~1 min). Na próxima sincronização a usina volta a receber leituras e o
 * alarme se resolve sozinho, como acontece em produção.
 */
export async function provocarPerdaDeComunicacao(prisma: PrismaClient): Promise<boolean> {
  const alvo = await prisma.plant.findFirst({
    where: { name: `${PREFIXO_DAS_USINAS} Jequitinhonha`, integrationId: { not: null } },
    select: { id: true },
  });
  if (!alvo) return false;
  await prisma.plant.update({
    where: { id: alvo.id },
    data: { lastDataAt: new Date(Date.now() - 3 * 60 * 60 * 1000) },
  });
  return true;
}

function validarAmbiente(): { senha: string; baseUrl: string } {
  if (process.env.NODE_ENV === 'production') throw new Error('Proibido em produção.');
  if (process.env.SEED_DEMO_CONFIRM !== 'SIM') throw new Error('Defina SEED_DEMO_CONFIRM=SIM de propósito.');
  const senha = process.env.SEED_DEMO_PASSWORD;
  if (!senha || senha.length < 10) throw new Error('Defina SEED_DEMO_PASSWORD (a mesma do seed).');
  const baseUrl = (process.env.SEED_DEMO_API_URL ?? 'http://localhost:3333').replace(/\/$/, '');
  if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(baseUrl))
    throw new Error('SEED_DEMO_API_URL precisa apontar para a API local (localhost).');
  const url = process.env.DATABASE_URL ?? '';
  if (!/@(localhost|127\.0\.0\.1|\[::1\])(:|\/)/.test(url) && process.env.SEED_DEMO_ALLOW_REMOTE !== 'SIM')
    throw new Error('DATABASE_URL não é local. Para outro banco, defina SEED_DEMO_ALLOW_REMOTE=SIM.');
  return { senha, baseUrl };
}

if (process.argv[1]?.split('\\').join('/').endsWith('prisma/seed-demo-dados.ts')) {
  const prisma = new PrismaClient();
  void (async () => {
    const { senha, baseUrl } = validarAmbiente();
    const resultado = await ativarDemonstracaoPelaApi(baseUrl, senha);
    console.log('Dados de demonstração:', resultado);
    if (process.argv.includes('--alarme')) {
      const ok = await provocarPerdaDeComunicacao(prisma);
      console.log(
        ok
          ? 'Perda de comunicação simulada em "Demo Usina Jequitinhonha": o alarme aparece em até ~1 minuto.'
          : 'Usina de alarme não encontrada (ative os dados antes).',
      );
    }
  })()
    .catch((erro: unknown) => {
      console.error(erro instanceof Error ? erro.message : erro);
      process.exitCode = 1;
    })
    .finally(() => void prisma.$disconnect());
}

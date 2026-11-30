import { PrismaClient } from '@prisma/client';
import { coordenadasDemo, municipioDoValeDemo } from '../src/providers/demo/demo-geo';

/*
 * PREENCHIMENTO DE COORDENADAS SIMULADAS em usinas de demonstração JÁ existentes.
 *
 * Uma usina só é elegível se, ao mesmo tempo:
 *  - foi CRIADA por importação (origin = IMPORTED), ou seja, nasceu de uma descoberta da integração DEMO;
 *  - tem vínculo com uma integração do tipo DEMO e identidade externa no padrão DEMO2-NNN;
 *  - ainda NÃO tem latitude nem longitude;
 *  - a cidade cadastrada é um dos municípios do Vale do Jequitinhonha usados na demonstração.
 *
 * Nunca toca em: usinas de cadastro manual (inclusive as que recebem leituras simuladas), usinas
 * que já têm coordenadas e usinas cuja cidade não permite escolher um município com segurança.
 * Essas últimas aparecem no relatório para decisão manual.
 *
 * Uso (a partir de apps/api, com DATABASE_URL apontando para o banco desejado):
 *   npx tsx prisma/backfill-demo-coordinates.ts            # ensaio: só mostra o que faria
 *   npx tsx prisma/backfill-demo-coordinates.ts --apply    # grava (faça backup antes)
 */

export interface RelatorioPreenchimento {
  atualizadas: { id: string; nome: string; cidade: string; latitude: number; longitude: number }[];
  ignoradas: { id: string; nome: string; cidade: string | null; motivo: string }[];
}

export async function preencherCoordenadasDemo(
  prisma: PrismaClient,
  aplicar: boolean,
): Promise<RelatorioPreenchimento> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`;
      // Mesmo lock de catálogo dos demais escritores: não disputa com sincronizações em andamento.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(7419260301::bigint)::text`;
      const vinculoDemo = {
        externalId: { startsWith: 'DEMO2-' },
        integration: { provider: 'DEMO' as const },
      };
      const candidatas = await tx.plant.findMany({
        where: { origin: 'IMPORTED', latitude: null, longitude: null, externalLinks: { some: vinculoDemo } },
        select: { id: true, name: true, city: true, state: true },
        orderBy: { createdAt: 'asc' },
      });
      const relatorio: RelatorioPreenchimento = { atualizadas: [], ignoradas: [] };
      for (const usina of candidatas) {
        const municipio = usina.city ? municipioDoValeDemo(usina.city) : undefined;
        if (!municipio || usina.state !== municipio.uf) {
          relatorio.ignoradas.push({
            id: usina.id,
            nome: usina.name,
            cidade: usina.city,
            motivo: 'A cidade cadastrada não é um dos municípios do Vale usados na demonstração',
          });
          continue;
        }
        // A chave é o UUID da usina: estável, única e independente de sementes ou da integração.
        const { latitude, longitude } = coordenadasDemo(`preenchimento:${usina.id}`, municipio);
        relatorio.atualizadas.push({
          id: usina.id,
          nome: usina.name,
          cidade: municipio.nome,
          latitude,
          longitude,
        });
        if (!aplicar) continue;
        await tx.plant.update({
          where: { id: usina.id },
          // A revisão sobe: edições abertas com a versão anterior serão recusadas e recarregadas.
          data: { latitude, longitude, revision: { increment: 1 } },
        });
        await tx.plantAuditEvent.create({
          data: {
            plantId: usina.id,
            operation: 'DEMO_COORDINATES',
            details: { municipio: municipio.nome, codigoIbge: municipio.codigoIbge, simulada: true },
          },
        });
      }
      return relatorio;
    },
    { timeout: 60_000 },
  );
}

async function principal() {
  const aplicar = process.argv.includes('--apply');
  const prisma = new PrismaClient();
  try {
    const relatorio = await preencherCoordenadasDemo(prisma, aplicar);
    console.log(aplicar ? 'MODO: GRAVAÇÃO' : 'MODO: ENSAIO (nada foi gravado; use --apply para gravar)');
    console.log(`Elegíveis: ${relatorio.atualizadas.length}`);
    for (const item of relatorio.atualizadas)
      console.log(`  ${item.nome} (${item.cidade}) -> ${item.latitude}, ${item.longitude}`);
    console.log(`Ignoradas: ${relatorio.ignoradas.length}`);
    for (const item of relatorio.ignoradas)
      console.log(`  ${item.nome} [${item.cidade ?? '-'}]: ${item.motivo}`);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  principal().catch((erro: unknown) => {
    console.error(erro instanceof Error ? erro.message : erro);
    process.exitCode = 1;
  });
}

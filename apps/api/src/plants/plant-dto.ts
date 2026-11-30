import { Prisma } from '@prisma/client';
import { NO_TELEMETRY, readOverrides, TELEMETRY_MAX_AGE_MS } from './plant-domain';

export const includePlant = {
  client: { select: { id: true, name: true } },
  integration: { select: { id: true, name: true, provider: true, enabled: true, archivedAt: true } },
  externalLinks: {
    where: { state: 'ACTIVE' as const },
    select: { id: true, revision: true, linkedAt: true },
  },
} satisfies Prisma.PlantInclude;

// Estado do monitoramento a partir dos campos da usina. Compartilhado pela listagem e pelo mapa,
// para que os dois sempre concordem sobre quando uma leitura ainda é "atual".
export function monitoringOf(
  plant: Pick<
    Prisma.PlantGetPayload<object>,
    'integrationId' | 'lastDataAt' | 'status' | 'currentPowerKw' | 'todayEnergyKwh'
  > & { integration: { enabled: boolean; archivedAt: Date | null } | null },
  now = new Date(),
) {
  return !plant.integrationId
    ? ('UNLINKED' as const)
    : !plant.integration?.enabled || plant.integration.archivedAt
      ? ('PAUSED' as const)
      : !plant.lastDataAt
        ? ('WAITING' as const)
        : now.getTime() - plant.lastDataAt.getTime() > TELEMETRY_MAX_AGE_MS
          ? ('STALE' as const)
          : plant.status === 'UNKNOWN' && plant.currentPowerKw === null && plant.todayEnergyKwh === null
            ? ('WAITING' as const)
            : ('ACTIVE' as const);
}

export function plantDto(plant: Prisma.PlantGetPayload<{ include: typeof includePlant }>, now = new Date()) {
  const { externalLinks, ...record } = plant;
  const overrides = readOverrides(plant.manualOverrides ?? {});
  const monitoring = monitoringOf(plant, now);
  return {
    ...record,
    operationStartDate: plant.operationStartDate?.toISOString().slice(0, 10) ?? null,
    ...(monitoring === 'ACTIVE' ? {} : NO_TELEMETRY),
    activeLink: externalLinks?.[0] ?? null,
    monitoring,
    metadataSources: Object.fromEntries(
      ['name', 'city', 'state', 'capacityKwp'].map((key) => [
        key,
        Object.hasOwn(overrides, key) ? 'MANUAL' : plant.integrationId ? 'REMOTE' : 'UNSET',
      ]),
    ),
  };
}

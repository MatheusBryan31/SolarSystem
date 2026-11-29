import { ConflictException, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { UsuarioAutenticado } from '../auth/auth.types';
import { contextoDaRequisicao } from '../common/request-context';

// Reutilizada por exclusão individual e por cliente; o chamador deve manter
// o lock do catálogo e uma única transação para toda a operação.
export async function deletePlant(
  tx: Prisma.TransactionClient,
  id: string,
  usuario: UsuarioAutenticado,
  expectedClientId?: string,
) {
  // Também serializa escritores que não usam o lock do catálogo.
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM plants WHERE id = ${id} FOR UPDATE`;
  if (!rows.length) throw new NotFoundException('Usina não encontrada');
  const plant = await tx.plant.findUniqueOrThrow({
    where: { id },
    select: { name: true, integrationId: true, externalId: true, clientId: true },
  });
  if (expectedClientId !== undefined && plant.clientId !== expectedClientId)
    throw new ConflictException('Vínculo da usina alterado durante a exclusão.');
  const links = await tx.plantExternalLink.findMany({
    where: { plantId: id },
    select: { integrationId: true, externalId: true },
  });
  const discoveries = await tx.plantDiscovery.findMany({
    where: { plantId: id },
    select: { integrationId: true, externalId: true },
  });
  const identities = [...links, ...discoveries];
  if (plant.integrationId && plant.externalId)
    identities.push({ integrationId: plant.integrationId, externalId: plant.externalId });
  if (identities.length) {
    await tx.plantSyncExclusion.createMany({ data: identities, skipDuplicates: true });
    // Invalida coletas anteriores à exclusão sem pausar contas compartilhadas.
    await tx.integration.updateMany({
      where: { id: { in: [...new Set(identities.map((key) => key.integrationId))] } },
      data: { revision: { increment: 1 } },
    });
  }
  await tx.securityAuditEvent.create({
    data: {
      entityType: 'plants',
      entityId: id,
      action: 'PLANT_DELETED',
      plantName: plant.name,
      actorId: usuario.id,
      actorRole: usuario.role,
      requestId: contextoDaRequisicao.getStore()?.requestId,
    },
  });
  // Exceção do trigger de histórico limitada à usina e transação auditada.
  await tx.$queryRaw`SELECT set_config('solarsystem.deleting_plant_id', ${id}, true)`;
  // Ordem explícita: filhos antes dos pais, sempre limitados à usina.
  // O worker usa SKIP LOCKED. Não apagar um envio que já está em andamento.
  const emails = await tx.$queryRaw<{ status: string }[]>`
    SELECT email.status FROM alert_emails email
    JOIN alert_events event ON event.id = email.event_id
    JOIN alerts alert ON alert.id = event.alert_id
    WHERE alert.plant_id = ${id} FOR UPDATE OF email`;
  if (emails.some((email) => email.status === 'SENDING'))
    throw new ConflictException('Há uma notificação em envio. Aguarde a conclusão e tente novamente.');
  await tx.alertEmail.deleteMany({ where: { event: { alert: { plantId: id } } } });
  await tx.alertEvent.deleteMany({ where: { alert: { plantId: id } } });
  await tx.alert.deleteMany({ where: { plantId: id } });
  await tx.measurement.deleteMany({ where: { plantId: id } });
  await tx.inverter.deleteMany({ where: { plantId: id } });
  await tx.alertPolicy.deleteMany({ where: { plantId: id } });
  await tx.plantDiscovery.deleteMany({
    where: { OR: [{ plantId: id }, ...(identities.length ? [{ plantId: null, OR: identities }] : [])] },
  });
  await tx.plantAuditEvent.deleteMany({ where: { plantId: id } });
  await tx.plantExternalLink.deleteMany({ where: { plantId: id } });
  await tx.plant.delete({ where: { id }, select: { id: true } });
}

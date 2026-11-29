import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AlertsService } from '../alerts/alerts.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProviderRegistry } from '../providers/provider-registry';
import type { CriarIntegracaoDto } from './integrations.schemas';
import type { EstadoIntegracaoDto } from './integrations.schemas';
import { catalogTransaction } from '../plants/catalog-transaction';
import { deletePlant } from '../plants/delete-plant';
import { PlantCatalogService } from '../plants/plant-catalog.service';
import type { UsuarioAutenticado } from '../auth/auth.types';
import { contextoDaRequisicao } from '../common/request-context';
import { snapshot, snapshotSchema } from '../plants/plant-domain';
import { CredentialEncryption } from './credential-encryption';
import { DemoPlantsService } from './demo-plants.service';
import { transacaoComAuditoria } from '../common/audit-transaction';

const ERRO_COLETA = 'Falha na coleta da plataforma';

function respostaPublica<T extends { lastError: string | null }>(integracao: T): T {
  return { ...integracao, lastError: integracao.lastError === null ? null : ERRO_COLETA };
}

// O que pode sair da API. As credenciais NÃO estão aqui: senha de plataforma não volta para a tela.
const camposPublicos = {
  id: true,
  provider: true,
  name: true,
  enabled: true,
  archivedAt: true,
  revision: true,
  lastSyncAt: true,
  lastError: true,
  createdAt: true,
  _count: { select: { plants: true } }, // quantas usinas essa integração trouxe
} as const;

@Injectable()
export class IntegrationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ProviderRegistry,
    private readonly alerts: AlertsService,
    private readonly catalog: PlantCatalogService,
    private readonly criptografia: CredentialEncryption,
    private readonly demoPlants: DemoPlantsService,
  ) {}

  async listar() {
    const contas = await this.prisma.integration.findMany({
      select: camposPublicos,
      orderBy: { name: 'asc' },
    });
    return contas.map(respostaPublica);
  }

  async criar(dados: CriarIntegracaoDto) {
    const { provider, name, credentials } = dados;
    const id = randomUUID();
    // Só salva credenciais que FUNCIONAM: testa antes de gravar
    try {
      await this.registry.obter(provider).testarConexao(credentials);
    } catch {
      throw new BadRequestException(
        'Não foi possível conectar à plataforma. Confira os dados da integração.',
      );
    }
    try {
      return respostaPublica(
        await transacaoComAuditoria(this.prisma, (tx) =>
          tx.integration.create({
            data: { id, provider, name, credentials: this.criptografia.cifrar(credentials, id, provider) },
            select: camposPublicos,
          }),
        ),
      );
    } catch {
      throw new ServiceUnavailableException('Não foi possível salvar a integração.');
    }
  }

  // Busca as usinas na plataforma, grava/atualiza no banco e avalia os alertas
  async sincronizar(id: string) {
    const integracao = await this.prisma.integration.findUnique({ where: { id } });
    if (!integracao) throw new NotFoundException('Integração não encontrada');
    if (!integracao.enabled || integracao.archivedAt)
      throw new BadRequestException('Integração pausada ou arquivada');

    const agora = new Date();

    // ETAPA 1: falar com a plataforma e gravar. Só ESTA parte é "falha de sincronização".
    let snapshots: ReturnType<typeof snapshot>[];
    let usinasManuais = false; // integração interna que alimenta usinas cadastradas à mão
    try {
      const credenciais = this.criptografia.decifrar(integracao.credentials, id, integracao.provider);
      usinasManuais = this.demoPlants.ehModoManual(credenciais);
      const usinas = usinasManuais
        ? await this.demoPlants.lerUsinas(id, agora)
        : await this.registry.obter(integracao.provider).listarUsinas(credenciais, agora);
      snapshots = usinas.map((value) => snapshot(value, agora));
    } catch {
      // Registra a falha para aparecer na tela e abre um alerta SYNC_FAILED
      await catalogTransaction(this.prisma, async (tx) => {
        const current = await tx.integration.findUnique({ where: { id } });
        if (!current?.enabled || current.archivedAt || current.revision !== integracao.revision) return;
        // Mensagem do provedor pode conter credenciais. Nunca persistir/devolver o erro bruto.
        await tx.integration.update({
          where: { id },
          data: { lastSyncAt: agora, lastError: ERRO_COLETA },
        });
        const active = await tx.alert.findFirst({
          where: { integrationId: id, type: 'SYNC_FAILED', status: { not: 'RESOLVED' } },
        });
        if (!active)
          await tx.alert.create({
            data: {
              integrationId: id,
              type: 'SYNC_FAILED',
              severity: 'WARNING',
              message: ERRO_COLETA,
              isSimulated: integracao.provider === 'DEMO',
            },
          });
      });
      throw new BadGatewayException('Falha ao coletar os dados da plataforma');
    }

    if (new Set(snapshots.map((value) => value.externalId)).size !== snapshots.length)
      throw new BadRequestException('Identidades duplicadas no lote');
    return catalogTransaction(this.prisma, async (tx) => {
      const current = await tx.integration.findUnique({ where: { id } });
      if (!current?.enabled || current.archivedAt || current.revision !== integracao.revision)
        throw new ConflictException(
          'Integração ou vínculos alterados durante a coleta. Sincronize novamente.',
        );
      let updated = 0,
        pending = 0,
        reserved = 0;
      for (const value of snapshots) {
        const result = await this.catalog.apply(tx, id, value, agora);
        if (result === 'updated') updated++;
        else if (result === 'pending') pending++;
        else if (result === 'reserved') reserved++;
      }
      // Completa os intervalos de 15 minutos (energia por período) das usinas de demonstração.
      if (usinasManuais) await this.demoPlants.completarPeriodos(tx, id, agora);
      await tx.integration.update({
        where: { id },
        data: { lastSyncAt: agora, lastError: null, revision: { increment: 1 } },
      });
      const resolved = await tx.alert.updateMany({
        where: { integrationId: id, type: 'SYNC_FAILED', status: { not: 'RESOLVED' } },
        data: { status: 'RESOLVED', resolvedAt: agora, resolutionReason: 'AUTO_SYNC_RECOVERY' },
      });
      const alerts = await this.alerts.avaliarUsinasTx(tx, id, agora);
      return {
        usinasSincronizadas: updated,
        descobertasPendentes: pending,
        identidadesReservadas: reserved,
        alertas: { abertos: alerts.abertos, resolvidos: alerts.resolvidos + resolved.count },
      };
    });
  }

  async estado(id: string, input: EstadoIntegracaoDto) {
    return catalogTransaction(this.prisma, async (tx) => {
      const current = await tx.integration.findUnique({ where: { id } });
      if (!current) throw new NotFoundException('Integração não encontrada');
      if (current.revision !== input.revision)
        throw new ConflictException('Integração alterada. Recarregue os dados.');
      if (current.archivedAt && input.enabled)
        throw new BadRequestException('Integração arquivada não pode ser reativada');
      return respostaPublica(
        await tx.integration.update({
          where: { id },
          data: {
            enabled: input.archive ? false : input.enabled,
            archivedAt: input.archive ? new Date() : undefined,
            revision: { increment: 1 },
          },
          select: camposPublicos,
        }),
      );
    });
  }

  /*
   * EXCLUSÃO COMPLETA da integração, numa única transação (tudo ou nada):
   *  - usinas IMPORTADAS com vínculo ATIVO nesta integração são excluídas por inteiro
   *    (mesma rotina da exclusão de usina: medições, inversores, alertas, auditoria...);
   *  - usina de cadastro MANUAL ainda vinculada bloqueia a exclusão: desvincule antes;
   *  - usinas que só têm vínculo DESVINCULADO são mantidas; perdem apenas esse vínculo
   *    e as medições que vieram desta integração;
   *  - alertas, descobertas, reservas de sincronização e, por fim, a integração são removidos.
   * A exceção do trigger de alertas só vale para esta transação, com auditoria gravada nela.
   */
  async excluir(id: string, usuario: UsuarioAutenticado) {
    await catalogTransaction(
      this.prisma,
      async (tx) => {
        // Também serializa escritores que não usam o lock do catálogo.
        const rows = await tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM integrations WHERE id = ${id} FOR UPDATE`;
        if (!rows.length) throw new NotFoundException('Integração não encontrada');

        const plants = await tx.plant.findMany({
          where: { OR: [{ integrationId: id }, { externalLinks: { some: { integrationId: id } } }] },
          select: {
            id: true,
            name: true,
            origin: true,
            integrationId: true,
            externalLinks: { where: { integrationId: id }, select: { state: true } },
          },
        });
        const ativa = (plant: (typeof plants)[number]) =>
          plant.integrationId === id || plant.externalLinks.some((link) => link.state === 'ACTIVE');
        const manuais = plants.filter((plant) => plant.origin === 'MANUAL' && ativa(plant));
        if (manuais.length)
          throw new ConflictException(
            `Há usinas de cadastro manual vinculadas a esta integração: ${manuais
              .slice(0, 5)
              .map((plant) => plant.name)
              .join(
                ', ',
              )}${manuais.length > 5 ? ` e mais ${manuais.length - 5}` : ''}. Desvincule-as antes de excluir.`,
          );

        // Não apagar um envio de e-mail que já está em andamento.
        const emails = await tx.$queryRaw<{ status: string }[]>`
          SELECT email.status FROM alert_emails email
          JOIN alert_events event ON event.id = email.event_id
          JOIN alerts alert ON alert.id = event.alert_id
          WHERE alert.integration_id = ${id} FOR UPDATE OF email`;
        if (emails.some((email) => email.status === 'SENDING'))
          throw new ConflictException('Há uma notificação em envio. Aguarde a conclusão e tente novamente.');

        const excluidas = plants.filter((plant) => plant.origin === 'IMPORTED' && ativa(plant));
        for (const plant of excluidas) await deletePlant(tx, plant.id, usuario);
        const mantidas = plants.filter((plant) => !excluidas.includes(plant));

        const inversores = await tx.inverter.findMany({
          where: { integrationId: id },
          select: { serialNumber: true },
          take: 5,
        });
        if (inversores.length)
          throw new ConflictException(
            `Há inversores importados desta integração em usinas mantidas (${inversores
              .map((inversor) => inversor.serialNumber)
              .join(', ')}). Exclua-os antes.`,
          );

        await tx.securityAuditEvent.create({
          data: {
            entityType: 'integrations',
            entityId: id,
            action: 'INTEGRATION_DELETED',
            actorId: usuario.id,
            actorRole: usuario.role,
            requestId: contextoDaRequisicao.getStore()?.requestId,
          },
        });
        // Exceção do trigger de histórico limitada a esta integração e transação auditada.
        await tx.$queryRaw`SELECT set_config('solarsystem.deleting_integration_id', ${id}, true)`;

        for (const plant of mantidas)
          await this.catalog.audit(tx, plant.id, usuario.id, 'INTEGRATION_DELETED', { integrationId: id });
        // Ordem explícita: filhos antes dos pais, sempre limitados a esta integração.
        await tx.alertEmail.deleteMany({ where: { event: { alert: { integrationId: id } } } });
        await tx.alertEvent.deleteMany({ where: { alert: { integrationId: id } } });
        await tx.alert.deleteMany({ where: { integrationId: id } });
        await tx.measurement.deleteMany({ where: { sourceLink: { integrationId: id } } });
        await tx.plantExternalLink.deleteMany({ where: { integrationId: id } });
        await tx.plantDiscovery.deleteMany({ where: { integrationId: id } });
        await tx.plantSyncExclusion.deleteMany({ where: { integrationId: id } });
        await tx.integration.delete({ where: { id }, select: { id: true } });
      },
      { exclusaoDeConta: true },
    );
  }

  async descobertas(id: string, pagina: number, porPagina: number) {
    if (!(await this.prisma.integration.findUnique({ where: { id }, select: { id: true } })))
      throw new NotFoundException('Integração não encontrada');
    const where = { integrationId: id, resolvedAt: null };
    const [total, itens] = await this.prisma.$transaction([
      this.prisma.plantDiscovery.count({ where }),
      this.prisma.plantDiscovery.findMany({
        where,
        orderBy: [{ observedAt: 'desc' }, { id: 'asc' }],
        skip: (pagina - 1) * porPagina,
        take: porPagina,
      }),
    ]);
    return { itens, total, pagina, porPagina };
  }

  async importar(id: string, discoveryId: string, revision: number, actorId: string, clientId: string) {
    return catalogTransaction(this.prisma, async (tx) => {
      const integration = await tx.integration.findUnique({ where: { id } });
      if (!integration?.enabled || integration.archivedAt)
        throw new BadRequestException('Integração indisponível');
      const discovery = await tx.plantDiscovery.findFirst({ where: { id: discoveryId, integrationId: id } });
      if (!discovery) throw new NotFoundException('Descoberta não encontrada');
      if (discovery.resolvedAt) return { plantId: discovery.plantId, alreadyResolved: true };
      if (discovery.revision !== revision)
        throw new ConflictException('Descoberta alterada. Revise os dados.');
      const value = snapshotSchema.parse(discovery.snapshot);
      const result = await this.catalog.apply(tx, id, value, new Date(), true, actorId, clientId);
      if (result === 'reserved')
        throw new ConflictException('Identidade reservada. Reconecte a usina original.');
      const link = await tx.plantExternalLink.findUniqueOrThrow({
        where: { integrationId_externalId: { integrationId: id, externalId: value.externalId } },
      });
      await tx.plantDiscovery.update({
        where: { id: discoveryId },
        data: { resolvedAt: new Date(), plantId: link.plantId },
      });
      await tx.integration.update({ where: { id }, data: { revision: { increment: 1 } } });
      return { plantId: link.plantId, alreadyResolved: false };
    });
  }
}

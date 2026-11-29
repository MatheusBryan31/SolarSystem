import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Plant, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { UsuarioAutenticado } from '../auth/auth.types';
import { catalogTransaction } from '../plants/catalog-transaction';
import { json, metadata, snapshot } from '../plants/plant-domain';
import { PlantCatalogService } from '../plants/plant-catalog.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  DIAS_DE_HISTORICO,
  MODO_USINAS_MANUAIS,
  intervalosDemo,
  leituraDemo,
  type IntervaloDemo,
} from '../providers/demo/demo-solar';
import type { Credenciais, UsinaLida } from '../providers/provider.types';
import { CredentialEncryption } from './credential-encryption';

export const NOME_INTEGRACAO_MANUAIS = 'Demonstração (usinas manuais)';
const MS_DIA = 86_400_000;
const LOTE = 1000;

type UsinaDemo = Pick<Plant, 'id' | 'name' | 'city' | 'state' | 'capacityKwp'>;

/*
 * DADOS SIMULADOS PARA USINAS CADASTRADAS À MÃO.
 * Toda leitura precisa de uma fonte (um vínculo com uma integração). Então ativar a
 * demonstração vincula a usina a uma integração DEMO interna, a "Demonstração (usinas
 * manuais)", usando a potência instalada da própria usina na curva solar. As leituras
 * continuam sendo geradas a cada sincronização dessa integração. Para desligar, basta
 * desvincular a usina, como em qualquer outra integração.
 */
@Injectable()
export class DemoPlantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly criptografia: CredentialEncryption,
    private readonly catalog: PlantCatalogService,
  ) {}

  ehModoManual(credenciais: Credenciais) {
    return credenciais.modo === MODO_USINAS_MANUAIS;
  }

  // Liga a demonstração: vínculo + 30 dias de histórico + primeira leitura "ao vivo".
  async ativar(plantId: string, revision: number, user: UsuarioAutenticado) {
    const agora = new Date();
    return catalogTransaction(this.prisma, async (tx) => {
      const plant = await tx.plant.findUnique({ where: { id: plantId } });
      if (!plant) throw new NotFoundException('Usina não encontrada');
      if (plant.revision !== revision)
        throw new ConflictException('Usina alterada. Recarregue antes de gerar dados de demonstração.');
      if (await tx.plantExternalLink.findFirst({ where: { plantId, state: 'ACTIVE' } }))
        throw new ConflictException('Usina já possui uma fonte ativa. Desvincule antes de gerar dados.');
      if (!plant.capacityKwp || plant.capacityKwp <= 0)
        throw new BadRequestException(
          'Informe a potência instalada (kWp) da usina antes de gerar dados de demonstração.',
        );

      const integration = await this.integracao(tx);
      const externalId = `DEMO-MANUAL-${plant.id}`;
      const key = { integrationId: integration.id, externalId };
      if (await tx.plantSyncExclusion.findUnique({ where: { integrationId_externalId: key } }))
        throw new ConflictException('Identidade de usina excluída permanentemente.');
      const existing = await tx.plantExternalLink.findUnique({ where: { integrationId_externalId: key } });
      if (existing && existing.plantId !== plantId)
        throw new ConflictException('Identidade já pertence a outra usina.');
      const link = existing
        ? await tx.plantExternalLink.update({
            where: { id: existing.id },
            data: { state: 'ACTIVE', detachedAt: null, linkedAt: agora, revision: { increment: 1 } },
          })
        : await tx.plantExternalLink.create({
            data: { ...key, plantId, remoteMetadata: json(metadata(plant)), observedAt: agora },
          });
      await tx.plant.update({
        where: { id: plantId },
        data: { integrationId: integration.id, externalId, revision: { increment: 1 } },
      });
      await tx.integration.update({ where: { id: integration.id }, data: { revision: { increment: 1 } } });

      const historico = intervalosDemo(
        externalId,
        plant.capacityKwp,
        new Date(agora.getTime() - DIAS_DE_HISTORICO * MS_DIA),
        agora,
      );
      await this.gravar(tx, plantId, link.id, historico, agora);
      // Primeira leitura atual: atualiza a usina (status, potência, energia) e grava a amostra.
      const vinculo = await tx.plantExternalLink.findUniqueOrThrow({
        where: { id: link.id },
        include: { plant: true },
      });
      await this.catalog.updateLinked(
        tx,
        vinculo,
        snapshot(this.usinaLida(externalId, vinculo.plant, agora), agora),
        agora,
      );
      await this.catalog.audit(tx, plantId, user.id, 'DEMO_ENABLE', {
        integrationId: integration.id,
        linkId: link.id,
        historicoDias: DIAS_DE_HISTORICO,
      });
      return { integrationId: integration.id, leituras: historico.length + 1 };
    });
  }

  // As usinas vinculadas, lidas como se viessem de uma plataforma (usadas pelo sync).
  async lerUsinas(integrationId: string, agora: Date): Promise<UsinaLida[]> {
    const vinculos = await this.prisma.plantExternalLink.findMany({
      where: { integrationId, state: 'ACTIVE' },
      include: { plant: true },
    });
    return vinculos.map((vinculo) => this.usinaLida(vinculo.externalId, vinculo.plant, agora));
  }

  // Completa os intervalos de 15 minutos que faltam desde a última coleta (no máximo 30 dias).
  async completarPeriodos(tx: Prisma.TransactionClient, integrationId: string, agora: Date) {
    const vinculos = await tx.plantExternalLink.findMany({
      where: { integrationId, state: 'ACTIVE' },
      include: { plant: true },
    });
    const limite = new Date(agora.getTime() - DIAS_DE_HISTORICO * MS_DIA);
    for (const vinculo of vinculos) {
      if (!vinculo.plant.capacityKwp || vinculo.plant.capacityKwp <= 0) continue;
      const ultimo = await tx.measurement.findFirst({
        where: { sourceLinkId: vinculo.id, periodEnergyKwh: { not: null } },
        orderBy: { measuredAt: 'desc' },
        select: { measuredAt: true },
      });
      const desde = ultimo && ultimo.measuredAt > limite ? ultimo.measuredAt : limite;
      await this.gravar(
        tx,
        vinculo.plantId,
        vinculo.id,
        intervalosDemo(vinculo.externalId, vinculo.plant.capacityKwp, desde, agora),
        agora,
      );
    }
  }

  private usinaLida(externalId: string, plant: UsinaDemo, agora: Date): UsinaLida {
    const leitura = leituraDemo(externalId, plant.capacityKwp ?? 0, agora);
    return {
      externalId,
      name: plant.name,
      capacityKwp: plant.capacityKwp,
      city: plant.city,
      state: plant.state,
      status: 'ONLINE',
      currentPowerKw: leitura.potenciaKw,
      todayEnergyKwh: leitura.energiaHojeKwh,
      totalEnergyKwh: leitura.energiaTotalKwh,
      lastDataAt: agora,
    };
  }

  // Reaproveita a integração interna de demonstração ou cria uma nova.
  private async integracao(tx: Prisma.TransactionClient) {
    const candidatas = await tx.integration.findMany({
      where: { provider: 'DEMO', name: NOME_INTEGRACAO_MANUAIS, archivedAt: null },
      orderBy: { createdAt: 'asc' },
    });
    for (const candidata of candidatas) {
      let manual = false;
      try {
        manual = this.ehModoManual(
          this.criptografia.decifrar(candidata.credentials, candidata.id, candidata.provider),
        );
      } catch {
        // Credencial ilegível: não é a nossa integração.
      }
      if (!manual) continue;
      if (!candidata.enabled)
        throw new ConflictException(
          'A integração de demonstração está pausada. Reative-a em Configurações e tente novamente.',
        );
      return candidata;
    }
    const id = randomUUID();
    return tx.integration.create({
      data: {
        id,
        provider: 'DEMO',
        name: NOME_INTEGRACAO_MANUAIS,
        credentials: this.criptografia.cifrar({ quantidade: '1', modo: MODO_USINAS_MANUAIS }, id, 'DEMO'),
      },
    });
  }

  private async gravar(
    tx: Prisma.TransactionClient,
    plantId: string,
    sourceLinkId: string,
    intervalos: IntervaloDemo[],
    recordedAt: Date,
  ) {
    for (let i = 0; i < intervalos.length; i += LOTE) {
      await tx.measurement.createMany({
        data: intervalos.slice(i, i + LOTE).map((intervalo) => ({
          plantId,
          sourceLinkId,
          inverterId: null,
          sourceProvider: 'DEMO' as const,
          isSimulated: true,
          measuredAt: intervalo.measuredAt,
          periodStartAt: intervalo.periodStartAt,
          powerKw: intervalo.powerKw,
          totalEnergyKwh: intervalo.totalEnergyKwh,
          periodEnergyKwh: intervalo.periodEnergyKwh,
          operationalStatus: 'ONLINE' as const,
          quality: 'VALID' as const,
          qualityReason: null,
          recordedAt,
        })),
        skipDuplicates: true,
      });
    }
  }
}

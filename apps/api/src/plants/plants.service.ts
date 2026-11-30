import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import type { UsuarioAutenticado } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { CepError, CepService, conciliarComCep, type EnderecoCep } from '../cep/cep.service';
import { ServicoExternoIndisponivelException } from '../common/servico-externo-indisponivel.exception';
import { deletePlant } from './delete-plant';
import type { ListarUsinasDto } from './plants.schemas';
import type {
  CriarUsinaDto,
  EditarUsinaDto,
  VincularPlataformaDto,
  DesvincularPlataformaDto,
} from './plants.schemas';
import { catalogTransaction } from './catalog-transaction';
import { includePlant, monitoringOf, plantDto } from './plant-dto';
import { PlantCatalogService } from './plant-catalog.service';
import {
  TIPOS_DE_INSTALACAO_DESCONTINUADOS,
  checkCoordinates,
  detailsForDatabase,
  splitPlantFields,
} from './plant-details';
import {
  json,
  metadata,
  metadataSchema,
  NO_TELEMETRY,
  readOverrides,
  readMetadata,
  project,
  TELEMETRY_MAX_AGE_MS,
} from './plant-domain';

const incluir = includePlant;
// Limites do mapa: protegem a resposta e o navegador em cadastros muito grandes.
const MAPA_MAX_USINAS = 5000;
const MAPA_MAX_SEM_LOCALIZACAO = 20;

@Injectable()
export class PlantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: PlantCatalogService,
    // O Nest injeta o serviço real; o valor padrão serve a quem instancia a classe à mão (testes).
    private readonly cep: CepService = new CepService(),
  ) {}

  async excluir(id: string, usuario: UsuarioAutenticado) {
    if (usuario.role !== Role.ADMIN && usuario.role !== Role.OPERATOR)
      throw new ForbiddenException('Exclusão permitida somente à equipe.');
    await catalogTransaction(
      this.prisma,
      async (tx) => {
        await deletePlant(tx, id, usuario);
      },
      { exclusaoDeUsina: true },
    );
  }

  async listar({ busca, status, clientId, pagina, porPagina }: ListarUsinasDto, usuario: UsuarioAutenticado) {
    const cliente = usuario.role === Role.CLIENT;
    if (cliente && !usuario.clientId) return { itens: [], total: 0, pagina, porPagina };
    // CLIENT enxerga só o próprio cadastro: o filtro por cliente é ignorado para ele (nunca amplia o escopo).
    const where: Prisma.PlantWhereInput = cliente
      ? { clientId: usuario.clientId }
      : clientId
        ? { clientId }
        : {};
    if (status) {
      const fresh: Prisma.PlantWhereInput = {
        integration: { enabled: true, archivedAt: null },
        lastDataAt: { gte: new Date(Date.now() - TELEMETRY_MAX_AGE_MS) },
      };
      where.AND =
        status === 'UNKNOWN'
          ? [
              {
                OR: [
                  { status: 'UNKNOWN' },
                  { integrationId: null },
                  { lastDataAt: null },
                  { lastDataAt: { lt: new Date(Date.now() - TELEMETRY_MAX_AGE_MS) } },
                  { integration: { enabled: false } },
                  { integration: { archivedAt: { not: null } } },
                ],
              },
            ]
          : [fresh, { status }];
    }
    if (busca) {
      where.OR = [
        { name: { contains: busca, mode: 'insensitive' } },
        { city: { contains: busca, mode: 'insensitive' } },
      ];
    }
    const [total, itens] = await this.prisma.$transaction([
      this.prisma.plant.count({ where }),
      this.prisma.plant.findMany({
        where,
        include: incluir,
        orderBy: { name: 'asc' },
        skip: (pagina - 1) * porPagina,
        take: porPagina,
      }),
    ]);
    return { itens: itens.map((item) => this.projetar(item, cliente)), total, pagina, porPagina };
  }

  /*
   * DADOS DO MAPA da Visão Geral. Resposta enxuta: só o que o mapa desenha, sem telemetria,
   * endereço, observações ou vínculos. O filtro por perfil acontece AQUI, na consulta:
   * CLIENT só recebe usinas do próprio cadastro (e sem o nome do cliente). As coordenadas de
   * uma usina só saem para quem já pode consultar essa usina. Usina sem coordenadas válidas
   * nunca vira marcador: ela aparece em `semLocalizacao`, para a tela pedir o cadastro.
   */
  async mapa(usuario: UsuarioAutenticado) {
    const cliente = usuario.role === Role.CLIENT;
    const vazio = { itens: [], total: 0, truncado: false, semLocalizacao: { total: 0, itens: [] } };
    if (cliente && !usuario.clientId) return vazio;
    const escopo: Prisma.PlantWhereInput = cliente ? { clientId: usuario.clientId } : {};
    const comLocal: Prisma.PlantWhereInput = { latitude: { not: null }, longitude: { not: null } };
    const semLocal: Prisma.PlantWhereInput = { OR: [{ latitude: null }, { longitude: null }] };
    const [localizadas, semCoordenadas, usinas, pendentes] = await this.prisma.$transaction([
      this.prisma.plant.count({ where: { ...escopo, ...comLocal } }),
      this.prisma.plant.count({ where: { ...escopo, ...semLocal } }),
      this.prisma.plant.findMany({
        where: { ...escopo, ...comLocal },
        select: {
          id: true,
          name: true,
          latitude: true,
          longitude: true,
          city: true,
          state: true,
          capacityKwp: true,
          status: true,
          lastDataAt: true,
          currentPowerKw: true,
          todayEnergyKwh: true,
          integrationId: true,
          integration: { select: { enabled: true, archivedAt: true } },
          client: { select: { id: true, name: true } },
        },
        orderBy: { name: 'asc' },
        take: MAPA_MAX_USINAS,
      }),
      this.prisma.plant.findMany({
        where: { ...escopo, ...semLocal },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
        take: MAPA_MAX_SEM_LOCALIZACAO,
      }),
    ]);
    const agora = new Date();
    const coordenadaValida = (latitude: number | null, longitude: number | null) =>
      latitude !== null &&
      longitude !== null &&
      Number.isFinite(latitude) &&
      Number.isFinite(longitude) &&
      Math.abs(latitude) <= 90 &&
      Math.abs(longitude) <= 180;
    const itens: {
      id: string;
      name: string;
      latitude: number;
      longitude: number;
      city: string | null;
      state: string | null;
      capacityKwp: number | null;
      status: string;
      monitoring: string;
      client: { id: string; name: string } | null;
    }[] = [];
    const invalidas: { id: string; name: string }[] = [];
    for (const usina of usinas) {
      if (!coordenadaValida(usina.latitude, usina.longitude)) {
        invalidas.push({ id: usina.id, name: usina.name });
        continue;
      }
      const monitoring = monitoringOf(usina, agora);
      itens.push({
        id: usina.id,
        name: usina.name,
        latitude: usina.latitude!,
        longitude: usina.longitude!,
        city: usina.city,
        state: usina.state,
        capacityKwp: usina.capacityKwp,
        // Sem leitura atual, o status gravado deixa de valer (mesma regra da listagem).
        status: monitoring === 'ACTIVE' ? usina.status : 'UNKNOWN',
        monitoring,
        client: cliente ? null : usina.client,
      });
    }
    return {
      itens,
      total: localizadas - invalidas.length,
      truncado: localizadas > usinas.length,
      semLocalizacao: {
        total: semCoordenadas + invalidas.length,
        itens: [...pendentes, ...invalidas].slice(0, MAPA_MAX_SEM_LOCALIZACAO),
      },
    };
  }

  async buscarPorId(id: string, usuario: UsuarioAutenticado) {
    // findFirst (e não findUnique) porque o where combina o id COM o filtro do usuário.
    // Usina de outro cliente = 404, como na aula 12.
    const cliente = usuario.role === Role.CLIENT;
    if (cliente && !usuario.clientId) throw new NotFoundException('Usina não encontrada');
    const usina = await this.prisma.plant.findFirst({
      where: { id, ...(cliente ? { clientId: usuario.clientId } : {}) },
      include: incluir,
    });
    if (!usina) throw new NotFoundException('Usina não encontrada');
    return this.projetar(usina, cliente);
  }

  private projetar(usina: Parameters<typeof plantDto>[0], cliente: boolean) {
    const dto = plantDto(usina);
    // Metadados da conta remota são internos. O vínculo próprio continua disponível para medições.
    return cliente
      ? {
          ...dto,
          integrationId: null,
          externalId: null,
          integration: null,
          postalCode: null,
          street: null,
          addressNumber: null,
          addressComplement: null,
          latitude: null,
          longitude: null,
          technicalNotes: null,
        }
      : dto;
  }

  async vincularCliente(id: string, clientId: string | null, usuario: UsuarioAutenticado) {
    if (!clientId) throw new BadRequestException('A usina precisa de um cliente responsável.');
    await this.buscarPorId(id, usuario); // 404 se não existir
    if (clientId) {
      const cliente = await this.prisma.client.findUnique({ where: { id: clientId }, select: { id: true } });
      if (!cliente) throw new BadRequestException('O cliente informado não existe');
    }
    return catalogTransaction(this.prisma, async (tx) => {
      const updated = await tx.plant.update({
        where: { id },
        data: { clientId, revision: { increment: 1 } },
        include: incluir,
      });
      await this.catalog.audit(tx, id, usuario.id, 'CLIENT', { clientId });
      return plantDto(updated);
    });
  }

  /*
   * VERIFICAÇÃO DO CEP (sempre fora das transações do catálogo, pois chama um serviço externo).
   * Não existe: erro no campo postalCode (400). Não foi possível verificar: 503, e o CEP NÃO é
   * tratado como válido.
   */
  private async consultarCep(postalCode: string): Promise<EnderecoCep> {
    try {
      return await this.cep.consultar(postalCode);
    } catch (erro) {
      if (!(erro instanceof CepError)) throw erro;
      if (erro.codigo === 'INDISPONIVEL') throw new ServicoExternoIndisponivelException(erro.message);
      throw erroDeCampo(
        'postalCode',
        erro.codigo === 'NAO_ENCONTRADO' ? 'CEP não encontrado. Confira o número digitado.' : erro.message,
      );
    }
  }

  // Cidade e UF não podem contradizer o CEP.
  private exigirEnderecoCoerente(
    endereco: EnderecoCep,
    informado: { city?: string | null; state?: string | null },
  ) {
    const divergencias = conciliarComCep(endereco, informado);
    if (divergencias.length)
      throw new BadRequestException({
        message: 'Dados inválidos',
        erros: divergencias.map(({ campo, mensagem }) => ({ campo, mensagem })),
      });
  }

  // Na edição o CEP só é consultado quando o endereço muda, e registros antigos continuam editáveis.
  private async validarEnderecoDaEdicao(id: string, input: EditarUsinaDto): Promise<EditarUsinaDto> {
    if (input.postalCode === undefined && input.city === undefined && input.state === undefined) return input;
    const atual = await this.prisma.plant.findUnique({
      where: { id },
      select: { postalCode: true, city: true, state: true },
    });
    if (!atual) throw new NotFoundException('Usina não encontrada');
    const cepEfetivo = input.postalCode ?? atual.postalCode;
    if (!cepEfetivo) return input;
    const endereco = await this.consultarCep(cepEfetivo).catch((erro: unknown) => {
      // CEP antigo, não alterado agora, que o serviço não reconhece: é um registro legado e a edição
      // de outros campos não deve ficar bloqueada por isso.
      if (input.postalCode === undefined && erro instanceof BadRequestException) return null;
      throw erro;
    });
    if (!endereco) return input;
    this.exigirEnderecoCoerente(endereco, {
      city: input.city ?? atual.city,
      state: input.state ?? atual.state,
    });
    return {
      ...input,
      ...(input.postalCode !== undefined ? { postalCode: endereco.cep } : {}),
      ...(input.city !== undefined ? { city: endereco.cidade } : {}), // nome oficial, normalizado
    };
  }

  async criar(entrada: CriarUsinaDto, user: UsuarioAutenticado) {
    if (!entrada.clientId) throw new BadRequestException('Selecione um cliente responsável.');
    const endereco = await this.consultarCep(entrada.postalCode);
    this.exigirEnderecoCoerente(endereco, entrada);
    // Grava o CEP em 8 dígitos e a cidade com o nome oficial devolvido pelo serviço.
    const input: CriarUsinaDto = { ...entrada, postalCode: endereco.cep, city: endereco.cidade };
    const { clientId, ...fields } = input;
    const { metadata: overrides, details } = splitPlantFields(fields);
    checkCoordinates(details);
    const effective = metadataSchema.parse({ city: null, state: null, capacityKwp: null, ...overrides });
    return catalogTransaction(this.prisma, async (tx) => {
      if (input.clientId && !(await tx.client.findUnique({ where: { id: input.clientId } })))
        throw new BadRequestException('Cliente não encontrado');
      const plant = await tx.plant.create({
        data: {
          ...effective,
          ...detailsForDatabase(details),
          origin: 'MANUAL',
          clientId,
          manualOverrides: json(overrides),
          ...NO_TELEMETRY,
        },
        include: incluir,
      });
      await this.catalog.audit(tx, plant.id, user.id, 'CREATE', { clientId: clientId ?? null });
      return plantDto(plant);
    });
  }

  async editar(id: string, entrada: EditarUsinaDto, user: UsuarioAutenticado) {
    const input = await this.validarEnderecoDaEdicao(id, entrada);
    return catalogTransaction(this.prisma, async (tx) => {
      const plant = await tx.plant.findUnique({ where: { id } });
      if (!plant) throw new NotFoundException('Usina não encontrada');
      if (plant.revision !== input.revision)
        throw new ConflictException('Usina alterada. Recarregue antes de salvar.');
      // Tipos descontinuados só continuam valendo nos registros antigos: não podem ser escolhidos agora.
      if (
        input.installationType !== undefined &&
        (TIPOS_DE_INSTALACAO_DESCONTINUADOS as readonly string[]).includes(input.installationType) &&
        input.installationType !== plant.installationType
      )
        throw erroDeCampo('installationType', 'Tipo de instalação descontinuado. Escolha Telhado ou Solo.');
      const { revision, useRemote, ...fields } = input;
      const { metadata: changes, details } = splitPlantFields(fields);
      checkCoordinates({ ...plant, ...details });
      const overrides = { ...readOverrides(plant.manualOverrides), ...changes };
      const link = await tx.plantExternalLink.findFirst({ where: { plantId: id, state: 'ACTIVE' } });
      if (useRemote.length && !link) throw new BadRequestException('Usina sem fonte ativa para esses campos');
      for (const key of useRemote) {
        if (Object.hasOwn(changes, key))
          throw new BadRequestException('Não edite e remova o override do mesmo campo');
        delete overrides[key];
      }
      const remote = link ? readMetadata(link.remoteMetadata) : metadata(plant);
      const effective = project(remote, overrides);
      const updated = await tx.plant.update({
        where: { id },
        data: {
          ...effective,
          ...detailsForDatabase(details),
          manualOverrides: json(overrides),
          revision: { increment: 1 },
        },
        include: incluir,
      });
      await this.catalog.audit(tx, id, user.id, 'EDIT', {
        revision,
        fields: [...Object.keys(changes), ...Object.keys(details)],
        useRemote,
      });
      return plantDto(updated);
    });
  }

  async vincularPlataforma(id: string, input: VincularPlataformaDto, user: UsuarioAutenticado) {
    await catalogTransaction(this.prisma, (tx) => this.catalog.link(tx, id, input, user.id));
    return this.buscarPorId(id, user);
  }

  async vinculos(id: string, user: UsuarioAutenticado) {
    await this.buscarPorId(id, user);
    return this.prisma.plantExternalLink.findMany({
      where: { plantId: id },
      orderBy: { linkedAt: 'desc' },
      select: {
        id: true,
        integrationId: true,
        externalId: true,
        state: true,
        linkedAt: true,
        detachedAt: true,
        integration: { select: { id: true, name: true, enabled: true, archivedAt: true } },
      },
    });
  }

  async desvincularPlataforma(id: string, input: DesvincularPlataformaDto, user: UsuarioAutenticado) {
    await catalogTransaction(this.prisma, async (tx) => {
      const plant = await tx.plant.findUnique({ where: { id } });
      if (!plant) throw new NotFoundException('Usina não encontrada');
      if (plant.revision !== input.revision)
        throw new ConflictException('Usina alterada. Recarregue antes de desvincular.');
      const link = await tx.plantExternalLink.findFirst({ where: { plantId: id, state: 'ACTIVE' } });
      if (!link) throw new BadRequestException('Usina já está sem vínculo ativo');
      await tx.plantExternalLink.update({
        where: { id: link.id },
        data: {
          state: 'DETACHED',
          detachedAt: new Date(),
          revision: { increment: 1 },
        },
      });
      await tx.integration.update({
        where: { id: link.integrationId },
        data: { revision: { increment: 1 } },
      });
      await tx.plant.update({
        where: { id },
        data: {
          integrationId: null,
          externalId: null,
          manualOverrides: json(metadata(plant)),
          ...NO_TELEMETRY,
          lastDataAt: null,
          revision: { increment: 1 },
        },
      });
      await this.catalog.audit(tx, id, user.id, 'DETACH', {
        linkId: link.id,
        revision: input.revision,
      });
    });
    return this.buscarPorId(id, user);
  }
}

// Mesmo formato dos erros de validação do Zod: { message, erros: [{ campo, mensagem }] }.
const erroDeCampo = (campo: string, mensagem: string) =>
  new BadRequestException({ message: 'Dados inválidos', erros: [{ campo, mensagem }] });

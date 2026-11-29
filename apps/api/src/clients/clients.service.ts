import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { hash } from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { PasswordService } from '../auth/password.service';
import { Prisma, Role } from '@prisma/client';
import type { UsuarioAutenticado } from '../auth/auth.types';
import { ehViolacaoDeUnicidade, relancarErroDeReferencia } from '../common/prisma-errors';
import { transacaoComAuditoria } from '../common/audit-transaction';
import { PrismaService } from '../prisma/prisma.service';
import type { AtualizarClienteDto, CriarClienteDto, ListarClientesDto } from './clients.schemas';

@Injectable()
export class ClientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly senhas: PasswordService,
  ) {}

  async listar({ busca, pagina, porPagina }: ListarClientesDto, usuario: UsuarioAutenticado) {
    const where: Prisma.ClientWhereInput = {};

    // Isolamento: CLIENT só enxerga o próprio cadastro
    if (usuario.role === Role.CLIENT) {
      if (!usuario.clientId) return { itens: [], total: 0, pagina, porPagina };
      where.id = usuario.clientId;
    }

    if (busca) {
      where.OR = [
        { name: { contains: busca, mode: 'insensitive' } }, // ignora maiúsculas/minúsculas
        { document: { contains: busca } },
        { email: { contains: busca, mode: 'insensitive' } },
      ];
    }

    // Duas consultas numa única ida ao banco: o total (para a paginação) e a página pedida
    const [total, itens] = await this.prisma.$transaction([
      this.prisma.client.count({ where }),
      this.prisma.client.findMany({
        where,
        select:
          usuario.role === Role.CLIENT
            ? { id: true, name: true }
            : {
                id: true,
                name: true,
                email: true,
                document: true,
                phone: true,
                users: { where: { role: Role.CLIENT }, select: { id: true, email: true, active: true } },
              },
        orderBy: { name: 'asc' },
        skip: (pagina - 1) * porPagina,
        take: porPagina,
      }),
    ]);

    return { itens, total, pagina, porPagina };
  }

  async buscarPorId(id: string, usuario?: UsuarioAutenticado) {
    // CLIENT pedindo o cadastro de outro: respondemos 404, como se não existisse
    if (usuario?.role === Role.CLIENT && usuario.clientId !== id) {
      throw new NotFoundException('Cliente não encontrado');
    }
    const cliente = await this.prisma.client.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        document: true,
        email: true,
        phone: true,
        createdAt: true,
        updatedAt: true,
        ...(usuario?.role === Role.CLIENT
          ? {}
          : { users: { where: { role: Role.CLIENT }, select: { id: true, email: true, active: true } } }),
      },
    });
    if (!cliente) throw new NotFoundException('Cliente não encontrado');
    return cliente;
  }

  async criar(dados: CriarClienteDto) {
    if (!dados.email) throw new BadRequestException('Informe o e-mail da conta de acesso');
    const email = dados.email.trim().toLowerCase();
    // Segredo aleatório desconhecido: o acesso só será possível após definir a senha.
    const passwordHash = await hash(randomBytes(48).toString('base64url'), 12);
    try {
      const cliente = await transacaoComAuditoria(this.prisma, async (tx) => {
        // Mesmo lock de todos os escritores de contas; cobre e-mails ainda inexistentes.
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(7419260302::bigint)::text`;
        if (
          (await tx.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } })) ||
          (await tx.client.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } }))
        )
          throw new ConflictException('Este e-mail já está cadastrado. Revise a conta existente.');
        const created = await tx.client.create({ data: { ...dados, email } });
        await tx.user.create({
          data: {
            name: dados.name,
            email,
            passwordHash,
            role: Role.CLIENT,
            active: true,
            clientId: created.id,
          },
          select: { id: true },
        });
        return created;
      });
      // O envio é independente do commit. Reenvio/recuperação não criam outra conta.
      this.senhas.solicitar(email);
      return {
        ...cliente,
        firstAccess:
          'Conta CLIENT criada. As instruções de primeiro acesso serão solicitadas por e-mail. Se não chegarem, utilize Recuperar senha ou solicite o reenvio.',
      };
    } catch (erro) {
      if (ehViolacaoDeUnicidade(erro)) {
        throw new ConflictException('Já existe um cadastro com este e-mail ou CPF/CNPJ');
      }
      relancarErroDeReferencia(erro);
    }
  }

  async atualizar(id: string, dados: AtualizarClienteDto) {
    await this.buscarPorId(id); // garante 404 se não existir
    try {
      return await transacaoComAuditoria(this.prisma, async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(7419260302::bigint)::text`;
        const accounts = await tx.user.findMany({
          where: { clientId: id, role: Role.CLIENT },
          select: { id: true },
        });
        if (accounts.length > 1)
          throw new ConflictException('Cliente com múltiplas contas. Revisão administrativa necessária.');
        if (accounts.length && dados.email === null)
          throw new BadRequestException('A conta de acesso precisa de um e-mail.');
        if (
          dados.email &&
          ((await tx.user.findFirst({
            where: {
              email: { equals: dados.email, mode: 'insensitive' },
              id: { notIn: accounts.map((account) => account.id) },
            },
          })) ||
            (await tx.client.findFirst({
              where: { email: { equals: dados.email, mode: 'insensitive' }, id: { not: id } },
            })))
        )
          throw new ConflictException('Este e-mail já está cadastrado.');
        if (accounts.length && (dados.name !== undefined || dados.email !== undefined))
          await tx.user.update({
            where: { id: accounts[0].id },
            data: {
              ...(dados.name !== undefined ? { name: dados.name } : {}),
              ...(dados.email
                ? {
                    email: dados.email,
                    sessionVersion: { increment: 1 },
                    passwordResetDigest: null,
                    passwordResetExpiresAt: null,
                  }
                : {}),
            },
          });
        return tx.client.update({ where: { id }, data: dados });
      });
    } catch (erro) {
      if (ehViolacaoDeUnicidade(erro)) {
        throw new ConflictException('Já existe um cadastro com este e-mail ou CPF/CNPJ');
      }
      relancarErroDeReferencia(erro);
    }
  }

  async primeiroAcesso(id: string) {
    await this.buscarPorId(id);
    const accounts = await this.prisma.user.findMany({
      where: { clientId: id, role: Role.CLIENT, active: true },
      select: { email: true },
    });
    if (accounts.length !== 1)
      throw new ConflictException('É necessária uma única conta CLIENT ativa para enviar as instruções.');
    this.senhas.solicitar(accounts[0].email);
    return {
      message:
        'Solicitação recebida. O link é temporário e de uso único; verifique também o spam. Um link ainda válido pode ser reutilizado até expirar.',
    };
  }
}

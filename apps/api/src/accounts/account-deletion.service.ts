import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import type { UsuarioAutenticado } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { catalogTransaction } from '../plants/catalog-transaction';
import { deletePlant } from '../plants/delete-plant';

@Injectable()
export class AccountDeletionService {
  constructor(private readonly prisma: PrismaService) {}

  async removerUsuario(id: string, usuario: UsuarioAutenticado) {
    return this.transacao(usuario, async (tx, ator) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM users WHERE id = ${id} FOR UPDATE`;
      if (!rows.length) throw new NotFoundException('Usuário não encontrado');
      const target = await tx.user.findUniqueOrThrow({
        where: { id },
        select: { role: true, clientId: true },
      });
      if (target.role === Role.ADMIN) throw new ForbiddenException('Contas ADMIN não podem ser excluídas.');
      if (target.role === Role.OPERATOR) {
        if (ator.role !== Role.ADMIN) throw new ForbiddenException('Somente ADMIN pode excluir OPERATOR.');
        // A FK de reconhecimento de alertas usa SetNull; IDs históricos independentes
        // permanecem como atribuição histórica. Nenhum recurso do técnico é removido.
        await tx.user.delete({ where: { id }, select: { id: true } });
      } else {
        if (!target.clientId)
          throw new ConflictException('Conta CLIENT sem cliente válido. Revisão administrativa necessária.');
        await this.excluirCliente(tx, target.clientId, ator, id);
      }
    });
  }

  async removerCliente(id: string, usuario: UsuarioAutenticado) {
    return this.transacao(usuario, (tx, ator) => this.excluirCliente(tx, id, ator));
  }

  private transacao<T>(
    usuario: UsuarioAutenticado,
    work: (tx: Prisma.TransactionClient, ator: UsuarioAutenticado) => Promise<T>,
  ) {
    if (usuario.role !== Role.ADMIN && usuario.role !== Role.OPERATOR)
      throw new ForbiddenException('Exclusão permitida somente à equipe.');
    return catalogTransaction(
      this.prisma,
      async (tx) => {
        // Ordem única: catálogo → contas → linhas. Também coordena cadastros,
        // troca de responsável, importação e alteração de perfil/vínculo.
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(7419260302::bigint)::text`;
        const current = await tx.user.findUnique({
          where: { id: usuario.id },
          select: { role: true, active: true },
        });
        if (!current?.active) throw new UnauthorizedException('Sessão inválida ou expirada');
        if (current.role !== Role.ADMIN && current.role !== Role.OPERATOR)
          throw new ForbiddenException('Exclusão permitida somente à equipe.');
        return work(tx, { ...usuario, role: current.role });
      },
      { exclusaoDeConta: true },
    );
  }

  private async excluirCliente(
    tx: Prisma.TransactionClient,
    id: string,
    ator: UsuarioAutenticado,
    userId?: string,
  ) {
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM clients WHERE id = ${id} FOR UPDATE`;
    if (!rows.length) throw new NotFoundException('Cliente não encontrado');
    const accounts = await tx.$queryRaw<{ id: string; role: Role }[]>`
      SELECT id, role FROM users WHERE client_id = ${id} ORDER BY id FOR UPDATE`;
    // Não adivinhar vínculos legados, nem apagar contas da equipe associadas indevidamente.
    if (accounts.length !== 1 || accounts[0].role !== Role.CLIENT || (userId && accounts[0].id !== userId))
      throw new ConflictException(
        'Cliente sem associação única com uma conta CLIENT. Revisão administrativa necessária.',
      );
    const plants = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM plants WHERE client_id = ${id} ORDER BY id FOR UPDATE`;
    for (const plant of plants) await deletePlant(tx, plant.id, ator, id);
    // Apaga hash, recuperação e credenciais junto da conta. O AuthGuard consulta
    // a existência do usuário em toda requisição, invalidando cookies antigos.
    await tx.user.delete({ where: { id: accounts[0].id }, select: { id: true } });
    await tx.client.delete({ where: { id }, select: { id: true } });
  }
}

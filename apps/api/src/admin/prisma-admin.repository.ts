import { Inject, Injectable } from "@nestjs/common";
import type { AdminAuditAction, AdminAuditTarget } from "@omini/shared";
import { PrismaService } from "../persistence/prisma.service";
import { AdminAuditInput, AdminRepository } from "./admin.repository";
@Injectable()
export class PrismaAdminRepository extends AdminRepository {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {
    super();
  }
  private get db() {
    return this.prisma.orm();
  }
  async activeAdmin(userId: string) {
    const grant = await this.db.adminGrant.findFirst({
      where: { userId, revokedAt: null, user: { isActive: true } },
      select: {
        grantedAt: true,
        user: { select: { id: true, displayName: true, email: true } },
      },
    });
    return grant
      ? {
          id: grant.user.id,
          displayName: grant.user.displayName,
          email: grant.user.email,
          grantedAt: grant.grantedAt.toISOString(),
        }
      : null;
  }
  async record(entry: AdminAuditInput) {
    await this.db.adminAuditLog.create({
      data: {
        actorId: entry.actorId,
        action: entry.action,
        targetType: entry.targetType,
        targetId: entry.targetId ?? null,
        reason: entry.reason ?? null,
      },
      select: { id: true },
    });
  }
  async audit(page: number, pageSize: number) {
    const [total, rows] = await Promise.all([
      this.db.adminAuditLog.count(),
      this.db.adminAuditLog.findMany({
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          action: true,
          targetType: true,
          targetId: true,
          reason: true,
          createdAt: true,
          actor: { select: { displayName: true } },
        },
      }),
    ]);
    return {
      total,
      page,
      pageSize,
      items: rows.map((row) => ({
        id: row.id,
        actorName: row.actor.displayName,
        // Rows written by newer releases keep their raw value; never dropped.
        action: row.action as AdminAuditAction,
        targetType: row.targetType as AdminAuditTarget,
        targetId: row.targetId,
        reason: row.reason,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }
}

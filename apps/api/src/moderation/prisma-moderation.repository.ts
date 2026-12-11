import { Inject, Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type {
  BlockView,
  ReportReason,
  ReportStatus,
  ReportTarget,
  RequestStatus,
} from "@omini/shared";
import { PrismaService } from "../persistence/prisma.service";
import { ModerationRepository, NewReport } from "./moderation.repository";
const reportSelect = {
  id: true,
  targetType: true,
  targetNameSnapshot: true,
  reason: true,
  status: true,
  createdAt: true,
  resolvedAt: true,
} as const;
type ReportRow = Prisma.ReportGetPayload<{ select: typeof reportSelect }>;
const reportView = (row: ReportRow) => ({
  id: row.id,
  targetType: row.targetType as ReportTarget,
  targetName: row.targetNameSnapshot,
  reason: row.reason as ReportReason,
  status: row.status as ReportStatus,
  createdAt: row.createdAt.toISOString(),
  resolvedAt: row.resolvedAt?.toISOString() ?? null,
});
const blockView = (row: {
  id: string;
  nameSnapshot: string;
  createdAt: Date;
}): BlockView => ({
  id: row.id,
  name: row.nameSnapshot,
  createdAt: row.createdAt.toISOString(),
});
const unique = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === "P2002";
@Injectable()
export class PrismaModerationRepository extends ModerationRepository {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {
    super();
  }
  private get db() {
    return this.prisma.orm();
  }
  async providerTarget(profileId: string) {
    const row = await this.db.providerProfile.findFirst({
      where: { id: profileId, user: { isActive: true } },
      select: { userId: true, professionalName: true },
    });
    return row ? { userId: row.userId, name: row.professionalName } : null;
  }
  async requestTarget(requestId: string) {
    const row = await this.db.serviceRequest.findUnique({
      where: { id: requestId },
      select: {
        clientUserId: true,
        providerUserId: true,
        clientNameSnapshot: true,
        providerNameSnapshot: true,
        status: true,
      },
    });
    return row
      ? {
          clientUserId: row.clientUserId,
          providerUserId: row.providerUserId,
          clientName: row.clientNameSnapshot,
          providerName: row.providerNameSnapshot,
          status: row.status as RequestStatus,
        }
      : null;
  }
  reportsSince(reporterId: string, since: Date) {
    return this.db.report.count({
      where: { reporterId, createdAt: { gte: since } },
    });
  }
  async createReport(input: NewReport) {
    try {
      return await this.db.$transaction(async (tx) => {
        const row = await tx.report.create({
          data: {
            reporterId: input.reporterId,
            subjectUserId: input.subjectUserId,
            targetType: input.targetType,
            targetId: input.targetId,
            targetNameSnapshot: input.targetName,
            reason: input.reason,
            details: input.details,
          },
          select: reportSelect,
        });
        await tx.reportEvent.create({
          data: {
            reportId: row.id,
            actorId: input.reporterId,
            action: "CREATED",
            fromStatus: null,
            toStatus: "OPEN",
          },
          select: { id: true },
        });
        return reportView(row);
      });
    } catch (error) {
      if (unique(error)) return "DUPLICATE" as const;
      throw error;
    }
  }
  async myReports(userId: string, page: number, pageSize: number) {
    const where = { reporterId: userId };
    const [total, rows] = await Promise.all([
      this.db.report.count({ where }),
      this.db.report.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: reportSelect,
      }),
    ]);
    return { items: rows.map(reportView), total, page, pageSize };
  }
  async activeBlocks(blockerId: string) {
    const rows = await this.db.userBlock.findMany({
      where: { blockerId, removedAt: null },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { id: true, nameSnapshot: true, createdAt: true },
    });
    return rows.map(blockView);
  }
  async block(blockerId: string, blockedId: string, name: string) {
    const find = () =>
      this.db.userBlock.findFirst({
        where: { blockerId, blockedId, removedAt: null },
        select: { id: true, nameSnapshot: true, createdAt: true },
      });
    const existing = await find();
    if (existing) return blockView(existing);
    try {
      return blockView(
        await this.db.userBlock.create({
          data: { blockerId, blockedId, nameSnapshot: name },
          select: { id: true, nameSnapshot: true, createdAt: true },
        }),
      );
    } catch (error) {
      // A concurrent identical block won the race: return it.
      const winner = unique(error) ? await find() : null;
      if (winner) return blockView(winner);
      throw error;
    }
  }
  async unblock(blockerId: string, blockId: string) {
    const now = (
      await this.db.$queryRaw<{ now: Date }[]>`SELECT SYSUTCDATETIME() AS [now]`
    )[0].now;
    const result = await this.db.userBlock.updateMany({
      where: { id: blockId, blockerId, removedAt: null },
      data: { removedAt: now },
    });
    return result.count === 1;
  }
}

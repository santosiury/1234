import { Inject, Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type { AppealStatus, SanctionReason } from "@omini/shared";
import { PrismaService } from "../persistence/prisma.service";
import { SanctionsRepository } from "./sanctions.repository";
const options = {
  isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
  maxWait: 5000,
  timeout: 15000,
};
export const dbNow = async (db: Prisma.TransactionClient) =>
  (await db.$queryRaw<{ now: Date }[]>`SELECT SYSUTCDATETIME() AS [now]`)[0]
    .now;
/**
 * Lifts a suspension whose end date has passed (system lift: no actor, no note)
 * and reactivates the account. Returns the suspension still in force, if any.
 */
export async function suspensionInForce(
  db: Prisma.TransactionClient,
  userId: string,
  now: Date,
) {
  const [row] = await db.$queryRaw<
    { id: string; endsAt: Date | null }[]
  >`SELECT [id],[endsAt] FROM [dbo].[AccountSanction] WITH (UPDLOCK,HOLDLOCK)
    WHERE [userId]=${userId} AND [kind]=N'SUSPENSION' AND [liftedAt] IS NULL`;
  if (!row) return null;
  if (row.endsAt && row.endsAt <= now) {
    await db.accountSanction.update({
      where: { id: row.id },
      data: { liftedAt: now },
    });
    await db.user.update({ where: { id: userId }, data: { isActive: true } });
    return "LIFTED" as const;
  }
  return row.id;
}
@Injectable()
export class PrismaSanctionsRepository extends SanctionsRepository {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {
    super();
  }
  suspension(userId: string) {
    return this.prisma.orm().$transaction(async (db) => {
      const id = await suspensionInForce(db, userId, await dbNow(db));
      if (!id) return null;
      if (id === "LIFTED") return "LIFTED" as const;
      const row = await db.accountSanction.findUniqueOrThrow({
        where: { id },
        select: {
          id: true,
          reasonCode: true,
          createdAt: true,
          endsAt: true,
          appeal: { select: { status: true, createdAt: true } },
        },
      });
      return {
        id: row.id,
        reason: row.reasonCode as SanctionReason,
        createdAt: row.createdAt,
        endsAt: row.endsAt,
        appeal: row.appeal
          ? {
              status: row.appeal.status as AppealStatus,
              createdAt: row.appeal.createdAt,
            }
          : null,
      };
    }, options);
  }
  async appeal(userId: string, sanctionId: string, message: string) {
    try {
      return await this.prisma.orm().$transaction(async (db) => {
        const id = await suspensionInForce(db, userId, await dbNow(db));
        if (
          !id ||
          id === "LIFTED" ||
          id.toLowerCase() !== sanctionId.toLowerCase()
        )
          return "UNAVAILABLE" as const;
        if (await db.sanctionAppeal.findUnique({ where: { sanctionId: id } }))
          return "EXISTS" as const;
        await db.sanctionAppeal.create({
          data: { sanctionId: id, userId, message },
          select: { id: true },
        });
        return "CREATED" as const;
      }, options);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      )
        return "EXISTS" as const;
      throw error;
    }
  }
  async notices(userId: string) {
    const rows = await this.prisma.orm().accountSanction.findMany({
      where: {
        userId,
        kind: "WARNING",
        acknowledgedAt: null,
        liftedAt: null,
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, reasonCode: true, createdAt: true },
    });
    return rows.map((row) => ({
      id: row.id,
      reason: row.reasonCode as SanctionReason,
      createdAt: row.createdAt.toISOString(),
    }));
  }
  async acknowledge(userId: string, sanctionId: string) {
    return this.prisma.orm().$transaction(async (db) => {
      const now = await dbNow(db);
      const result = await db.accountSanction.updateMany({
        where: {
          id: sanctionId,
          userId,
          kind: "WARNING",
          acknowledgedAt: null,
        },
        data: { acknowledgedAt: now },
      });
      return result.count === 1;
    });
  }
}

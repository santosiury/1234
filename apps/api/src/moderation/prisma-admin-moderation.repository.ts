import { Inject, Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import {
  normalizeAccountEmail,
  type AdminAuditAction,
  type AdminAuditTarget,
  type AdminSanctionView,
  type AdminUserSummary,
  type AppealStatus,
  type ReportReason,
  type ReportStatus,
  type ReportTarget,
  type SanctionKind,
  type SanctionReason,
} from "@omini/shared";
import { PrismaService } from "../persistence/prisma.service";
import {
  dbNow,
  suspensionInForce,
} from "../sanctions/prisma-sanctions.repository";
import {
  AdminModerationRepository,
  type DecisionCommand,
  type DecisionResult,
  type SanctionCommand,
} from "./admin-moderation.repository";
type Db = Prisma.TransactionClient;
const options = {
  isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
  maxWait: 5000,
  timeout: 15000,
};
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const DAY_MS = 24 * 60 * 60 * 1000;
/** Rolls the whole transaction back and reports why. */
class Abort<T> extends Error {
  constructor(readonly result: T) {
    super("moderation transaction aborted");
  }
}
const iso = (d: Date | null) => d?.toISOString() ?? null;
function audit(
  db: Db,
  actorId: string,
  action: AdminAuditAction,
  targetType: AdminAuditTarget,
  targetId: string,
  reason: string | null = null,
) {
  return db.adminAuditLog.create({
    data: { actorId, action, targetType, targetId, reason },
    select: { id: true },
  });
}
const sanctionSelect = {
  id: true,
  kind: true,
  reasonCode: true,
  note: true,
  createdAt: true,
  endsAt: true,
  acknowledgedAt: true,
  liftedAt: true,
  liftNote: true,
  reportId: true,
  appeal: {
    select: { id: true, status: true, message: true, createdAt: true },
  },
} as const;
type SanctionRow = Prisma.AccountSanctionGetPayload<{
  select: typeof sanctionSelect;
}>;
const sanctionView = (row: SanctionRow): AdminSanctionView => ({
  id: row.id,
  kind: row.kind as SanctionKind,
  reason: row.reasonCode as SanctionReason,
  note: row.note,
  createdAt: row.createdAt.toISOString(),
  endsAt: iso(row.endsAt),
  acknowledgedAt: iso(row.acknowledgedAt),
  liftedAt: iso(row.liftedAt),
  liftNote: row.liftNote,
  reportId: row.reportId,
  appeal: row.appeal
    ? {
        id: row.appeal.id,
        status: row.appeal.status as AppealStatus,
        message: row.appeal.message,
        createdAt: row.appeal.createdAt.toISOString(),
      }
    : null,
});
async function userSummary(
  db: Db,
  where: Prisma.UserWhereInput,
): Promise<AdminUserSummary | null> {
  const user = await db.user.findFirst({
    where,
    select: {
      id: true,
      displayName: true,
      email: true,
      isActive: true,
      createdAt: true,
      providerProfile: { select: { professionalName: true } },
    },
  });
  if (!user) return null;
  const [reportsReceived, sanctions] = await Promise.all([
    db.report.count({ where: { subjectUserId: user.id } }),
    db.accountSanction.findMany({
      where: { userId: user.id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: sanctionSelect,
    }),
  ]);
  return {
    id: user.id,
    displayName: user.displayName,
    email: user.email,
    isActive: user.isActive,
    createdAt: user.createdAt.toISOString(),
    providerName: user.providerProfile?.professionalName ?? null,
    reportsReceived,
    sanctions: sanctions.map(sanctionView),
  };
}
/** Warning, or suspension that deactivates the account and ends its sessions. */
async function applySanction(
  db: Db,
  userId: string,
  adminId: string,
  command: SanctionCommand,
  note: string,
  reportId: string | null,
  now: Date,
) {
  if (command.kind === "SUSPENSION") {
    const inForce = await suspensionInForce(db, userId, now);
    if (inForce && inForce !== "LIFTED")
      throw new Abort("ALREADY_SUSPENDED" as const);
  }
  const sanction = await db.accountSanction.create({
    data: {
      userId,
      kind: command.kind,
      reasonCode: command.reason,
      note,
      reportId,
      actorId: adminId,
      createdAt: now,
      endsAt:
        command.kind === "SUSPENSION" && command.days
          ? new Date(now.getTime() + command.days * DAY_MS)
          : null,
    },
    select: { id: true },
  });
  if (command.kind === "SUSPENSION") {
    await db.user.update({ where: { id: userId }, data: { isActive: false } });
    await db.authSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: now },
    });
  }
  await audit(db, adminId, "SANCTION_APPLIED", "SANCTION", sanction.id, note);
}
async function liftSanction(
  db: Db,
  sanction: { id: string; kind: string; userId: string },
  adminId: string,
  note: string,
  now: Date,
) {
  await db.accountSanction.update({
    where: { id: sanction.id },
    data: { liftedAt: now, liftedById: adminId, liftNote: note },
  });
  if (sanction.kind === "SUSPENSION")
    await db.user.update({
      where: { id: sanction.userId },
      data: { isActive: true },
    });
  await audit(db, adminId, "SANCTION_LIFTED", "SANCTION", sanction.id, note);
}
@Injectable()
export class PrismaAdminModerationRepository extends AdminModerationRepository {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {
    super();
  }
  private async tx<T>(run: (db: Db) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.orm().$transaction(run, options);
    } catch (error) {
      if (error instanceof Abort) return error.result as T;
      throw error;
    }
  }
  async reports(status: ReportStatus | null, page: number, pageSize: number) {
    const where = status ? { status } : {};
    const open = !status || status === "OPEN" || status === "IN_REVIEW";
    const [total, rows] = await Promise.all([
      this.prisma.orm().report.count({ where }),
      this.prisma.orm().report.findMany({
        where,
        // The queue is worked oldest first; resolved history newest first.
        orderBy: [
          { createdAt: open ? "asc" : "desc" },
          { id: open ? "asc" : "desc" },
        ],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          targetType: true,
          reason: true,
          status: true,
          createdAt: true,
          resolvedAt: true,
          subjectUserId: true,
          reporter: { select: { displayName: true } },
          subject: { select: { displayName: true } },
        },
      }),
    ]);
    return {
      total,
      page,
      pageSize,
      items: rows.map((row) => ({
        id: row.id,
        targetType: row.targetType as ReportTarget,
        reason: row.reason as ReportReason,
        status: row.status as ReportStatus,
        reporterName: row.reporter.displayName,
        subjectName: row.subject.displayName,
        subjectUserId: row.subjectUserId,
        createdAt: row.createdAt.toISOString(),
        resolvedAt: iso(row.resolvedAt),
      })),
    };
  }
  reportCase(reportId: string, adminId: string) {
    return this.tx(async (db) => {
      const r = await db.report.findUnique({
        where: { id: reportId },
        select: {
          id: true,
          reporterId: true,
          subjectUserId: true,
          targetType: true,
          targetId: true,
          reason: true,
          details: true,
          status: true,
          createdAt: true,
          resolvedAt: true,
          reporter: { select: { displayName: true } },
          subject: { select: { displayName: true } },
          events: {
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            select: {
              action: true,
              fromStatus: true,
              toStatus: true,
              note: true,
              createdAt: true,
              actor: { select: { displayName: true } },
            },
          },
        },
      });
      if (!r) return null;
      const subject = (await userSummary(db, { id: r.subjectUserId }))!;
      let request = null;
      if (r.targetType !== "PROVIDER") {
        const q = await db.serviceRequest.findUnique({
          where: { id: r.targetId },
          select: {
            id: true,
            status: true,
            serviceTitleSnapshot: true,
            createdAt: true,
            completedAt: true,
            clientUserId: true,
          },
        });
        if (q) {
          // The rating the reported party gave the reporter in this request.
          const direction = same(q.clientUserId, r.reporterId)
            ? "PROVIDER_TO_CLIENT"
            : "CLIENT_TO_PROVIDER";
          const key = { requestId_direction: { requestId: q.id, direction } };
          const [review, excluded] = await Promise.all([
            db.participantReview.findUnique({
              where: key,
              select: { rating: true, comment: true, authorUserId: true },
            }),
            db.reviewExclusion.findUnique({ where: key, select: { id: true } }),
          ]);
          request = {
            id: q.id,
            status: q.status,
            serviceTitle: q.serviceTitleSnapshot,
            createdAt: q.createdAt.toISOString(),
            completedAt: iso(q.completedAt),
            subjectRating:
              review && same(review.authorUserId, r.subjectUserId)
                ? { rating: review.rating, comment: review.comment }
                : null,
            excluded: !!excluded,
          };
        }
      }
      const bio = await db.providerProfile.findUnique({
        where: { userId: r.subjectUserId },
        select: { bio: true },
      });
      await audit(db, adminId, "REPORT_VIEWED", "REPORT", r.id);
      return {
        id: r.id,
        targetType: r.targetType as ReportTarget,
        targetId: r.targetId,
        reason: r.reason as ReportReason,
        details: r.details,
        status: r.status as ReportStatus,
        reporterName: r.reporter.displayName,
        subjectName: r.subject.displayName,
        subjectUserId: r.subjectUserId,
        createdAt: r.createdAt.toISOString(),
        resolvedAt: iso(r.resolvedAt),
        events: r.events.map((e) => ({
          action: e.action,
          fromStatus: e.fromStatus as ReportStatus | null,
          toStatus: e.toStatus as ReportStatus,
          note: e.note,
          actorName: e.actor.displayName,
          createdAt: e.createdAt.toISOString(),
        })),
        subject,
        request,
        subjectBio: bio?.bio ?? null,
      };
    });
  }
  private async lockReport(db: Db, reportId: string) {
    const [row] = await db.$queryRaw<
      {
        id: string;
        status: string;
        reporterId: string;
        subjectUserId: string;
        targetType: string;
        targetId: string;
      }[]
    >`SELECT [id],[status],[reporterId],[subjectUserId],[targetType],[targetId]
      FROM [dbo].[Report] WITH (UPDLOCK,HOLDLOCK) WHERE [id]=${reportId}`;
    return row ?? null;
  }
  claim(reportId: string, adminId: string) {
    return this.tx(async (db) => {
      const r = await this.lockReport(db, reportId);
      if (!r) return "NOT_FOUND" as const;
      if (r.status === "UPHELD" || r.status === "DISMISSED")
        return "RESOLVED" as const;
      if (same(r.reporterId, adminId) || same(r.subjectUserId, adminId))
        return "SELF" as const;
      if (r.status === "OPEN")
        await db.report.update({
          where: { id: r.id },
          data: { status: "IN_REVIEW" },
        });
      await db.reportEvent.create({
        data: {
          reportId: r.id,
          actorId: adminId,
          action: "CLAIMED",
          fromStatus: r.status,
          toStatus: "IN_REVIEW",
        },
        select: { id: true },
      });
      await audit(db, adminId, "REPORT_CLAIMED", "REPORT", r.id);
      return "OK" as const;
    });
  }
  decide(command: DecisionCommand): Promise<DecisionResult> {
    return this.tx(async (db) => {
      const r = await this.lockReport(db, command.reportId);
      if (!r) return "NOT_FOUND";
      if (r.status === "UPHELD" || r.status === "DISMISSED") return "RESOLVED";
      if (
        same(r.reporterId, command.adminId) ||
        same(r.subjectUserId, command.adminId)
      )
        return "SELF";
      const now = await dbNow(db);
      await db.report.update({
        where: { id: r.id },
        data: { status: command.outcome, resolvedAt: now },
      });
      await db.reportEvent.create({
        data: {
          reportId: r.id,
          actorId: command.adminId,
          action: "DECIDED",
          fromStatus: r.status,
          toStatus: command.outcome,
          note: command.note,
          createdAt: now,
        },
        select: { id: true },
      });
      await audit(
        db,
        command.adminId,
        "REPORT_DECIDED",
        "REPORT",
        r.id,
        command.note,
      );
      if (command.outcome === "UPHELD") {
        if (r.targetType !== "PROVIDER") {
          // Anti-retaliation: the reported party's rating of the reporter in
          // this request stops counting, now or whenever it is written.
          const q = await db.serviceRequest.findUnique({
            where: { id: r.targetId },
            select: { id: true, clientUserId: true },
          });
          if (q) {
            const direction = same(q.clientUserId, r.reporterId)
              ? "PROVIDER_TO_CLIENT"
              : "CLIENT_TO_PROVIDER";
            const exists = await db.reviewExclusion.findUnique({
              where: { requestId_direction: { requestId: q.id, direction } },
              select: { id: true },
            });
            if (!exists) {
              await db.reviewExclusion.create({
                data: { requestId: q.id, direction, reportId: r.id },
                select: { id: true },
              });
              await audit(
                db,
                command.adminId,
                "REVIEW_EXCLUDED",
                "REQUEST",
                q.id,
              );
            }
          }
        }
        if (command.sanction)
          await applySanction(
            db,
            r.subjectUserId,
            command.adminId,
            command.sanction,
            command.note,
            r.id,
            now,
          );
        if (command.removeBio) {
          const provider = await db.providerProfile.findUnique({
            where: { userId: r.subjectUserId },
            select: { id: true, bio: true },
          });
          if (!provider?.bio) throw new Abort("NO_BIO" as const);
          await db.profileContentRemoval.create({
            data: {
              providerProfileId: provider.id,
              field: "BIO",
              previousValue: provider.bio,
              reportId: r.id,
              actorId: command.adminId,
              note: command.note,
            },
            select: { id: true },
          });
          await db.providerProfile.update({
            where: { id: provider.id },
            data: { bio: null },
          });
          await audit(
            db,
            command.adminId,
            "BIO_REMOVED",
            "PROVIDER",
            provider.id,
            command.note,
          );
        }
      }
      return "OK";
    });
  }
  user(query: { id: string } | { email: string }, adminId: string) {
    return this.tx(async (db) => {
      const email =
        "email" in query ? normalizeAccountEmail(query.email) : null;
      if ("email" in query && !email) return null;
      const summary = await userSummary(
        db,
        "id" in query
          ? { id: query.id }
          : { authCredential: { is: { emailNormalized: email! } } },
      );
      if (summary) await audit(db, adminId, "USER_VIEWED", "USER", summary.id);
      return summary;
    });
  }
  sanction(
    userId: string,
    adminId: string,
    command: SanctionCommand & { note: string },
  ) {
    return this.tx(async (db) => {
      if (same(userId, adminId)) return "SELF" as const;
      const user = await db.user.findUnique({
        where: { id: userId },
        select: { id: true },
      });
      if (!user) return "NOT_FOUND" as const;
      await applySanction(
        db,
        user.id,
        adminId,
        command,
        command.note,
        null,
        await dbNow(db),
      );
      return "OK" as const;
    });
  }
  lift(sanctionId: string, adminId: string, note: string) {
    return this.tx(async (db) => {
      const s = await db.accountSanction.findUnique({
        where: { id: sanctionId },
        select: { id: true, kind: true, userId: true, liftedAt: true },
      });
      if (!s) return "NOT_FOUND" as const;
      if (s.liftedAt) return "LIFTED" as const;
      await liftSanction(db, s, adminId, note, await dbNow(db));
      return { userId: s.userId };
    });
  }
  async appeals(status: AppealStatus | null, page: number, pageSize: number) {
    const where = status ? { status } : {};
    const [total, rows] = await Promise.all([
      this.prisma.orm().sanctionAppeal.count({ where }),
      this.prisma.orm().sanctionAppeal.findMany({
        where,
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          sanctionId: true,
          userId: true,
          message: true,
          status: true,
          createdAt: true,
          user: { select: { displayName: true } },
          sanction: {
            select: {
              kind: true,
              reasonCode: true,
              note: true,
              createdAt: true,
              endsAt: true,
            },
          },
        },
      }),
    ]);
    return {
      total,
      page,
      pageSize,
      items: rows.map((row) => ({
        id: row.id,
        sanctionId: row.sanctionId,
        userId: row.userId,
        userName: row.user.displayName,
        message: row.message,
        status: row.status as AppealStatus,
        createdAt: row.createdAt.toISOString(),
        sanction: {
          kind: row.sanction.kind as SanctionKind,
          reason: row.sanction.reasonCode as SanctionReason,
          note: row.sanction.note,
          createdAt: row.sanction.createdAt.toISOString(),
          endsAt: iso(row.sanction.endsAt),
        },
      })),
    };
  }
  decideAppeal(
    appealId: string,
    adminId: string,
    accept: boolean,
    note: string,
  ) {
    return this.tx(async (db) => {
      const a = await db.sanctionAppeal.findUnique({
        where: { id: appealId },
        select: {
          id: true,
          status: true,
          userId: true,
          sanction: {
            select: { id: true, kind: true, userId: true, liftedAt: true },
          },
        },
      });
      if (!a) return "NOT_FOUND" as const;
      if (a.status !== "OPEN") return "DECIDED" as const;
      if (same(a.userId, adminId)) return "SELF" as const;
      const now = await dbNow(db);
      await db.sanctionAppeal.update({
        where: { id: a.id },
        data: {
          status: accept ? "ACCEPTED" : "REJECTED",
          decidedAt: now,
          decidedById: adminId,
          decisionNote: note,
        },
      });
      await audit(db, adminId, "APPEAL_DECIDED", "APPEAL", a.id, note);
      if (accept && !a.sanction.liftedAt)
        await liftSanction(db, a.sanction, adminId, note, now);
      return { userId: a.userId };
    });
  }
}

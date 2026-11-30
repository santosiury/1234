import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { PrismaService } from "../persistence/prisma.service";
export interface RecoveryJob {
  id: string;
  payload: string;
  recipientHash: string;
  leaseToken: string;
  attempts: number;
}
export abstract class RecoveryOutboxRepository {
  abstract enqueue(
    input: Pick<RecoveryJob, "id" | "payload" | "recipientHash">,
  ): Promise<void>;
  abstract claim(): Promise<RecoveryJob | null>;
  abstract finish(job: RecoveryJob, success: boolean): Promise<void>;
}
@Injectable()
export class PrismaRecoveryOutboxRepository extends RecoveryOutboxRepository {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {
    super();
  }
  async enqueue(input: Pick<RecoveryJob, "id" | "payload" | "recipientHash">) {
    // Identical durable write for every valid email; no account lookup here.
    await this.prisma.orm().$transaction(
      async (tx) => {
        const [{ now }] = await tx.$queryRaw<
          { now: Date }[]
        >`SELECT SYSUTCDATETIME() AS [now]`;
        const pending = await tx.recoveryOutbox.count({
          where: { completedAt: null, failedAt: null, expiresAt: { gt: now } },
        });
        if (pending >= 200) throw new Error("Recovery capacity unavailable");
        await tx.recoveryOutbox.create({
          data: {
            ...input,
            createdAt: now,
            availableAt: now,
            expiresAt: new Date(now.getTime() + 900000),
          },
        });
      },
      { isolationLevel: "Serializable" },
    );
  }
  claim() {
    return this.prisma.orm().$transaction(async (tx) => {
      const [{ now }] = await tx.$queryRaw<
        { now: Date }[]
      >`SELECT SYSUTCDATETIME() AS [now]`;
      await tx.recoveryOutbox.updateMany({
        where: {
          completedAt: null,
          failedAt: null,
          OR: [
            { expiresAt: { lte: now } },
            { attempts: { gte: 5 }, leaseUntil: { lte: now } },
          ],
        },
        data: {
          failedAt: now,
          payload: null,
          leaseUntil: null,
          leaseToken: null,
        },
      });
      const eligible = {
        completedAt: null,
        failedAt: null,
        expiresAt: { gt: now },
        availableAt: { lte: now },
        attempts: { lt: 5 },
        OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
      };
      const job = await tx.recoveryOutbox.findFirst({
        where: eligible,
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      if (!job?.payload) return null;
      const leaseToken = randomUUID();
      const changed = await tx.recoveryOutbox.updateMany({
        where: { ...eligible, id: job.id },
        data: {
          leaseToken,
          leaseUntil: new Date(now.getTime() + 60000),
          attempts: { increment: 1 },
        },
      });
      if (changed.count !== 1) return null;
      return {
        id: job.id,
        payload: job.payload,
        recipientHash: job.recipientHash,
        leaseToken,
        attempts: job.attempts + 1,
      };
    });
  }
  async finish(job: RecoveryJob, success: boolean) {
    await this.prisma.orm().$transaction(async (tx) => {
      const [{ now }] = await tx.$queryRaw<
        { now: Date }[]
      >`SELECT SYSUTCDATETIME() AS [now]`;
      const where = {
        id: job.id,
        leaseToken: job.leaseToken,
        completedAt: null,
        failedAt: null,
      };
      // Exhausted or expired leases are terminal, including after a process crash.
      if (success || job.attempts >= 5) {
        await tx.recoveryOutbox.updateMany({
          where,
          data: {
            payload: null,
            leaseToken: null,
            leaseUntil: null,
            ...(success ? { completedAt: now } : { failedAt: now }),
          },
        });
      } else {
        await tx.recoveryOutbox.updateMany({
          where,
          data: {
            leaseToken: null,
            leaseUntil: null,
            availableAt: new Date(now.getTime() + job.attempts * 60000),
          },
        });
      }
    });
  }
}

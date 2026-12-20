import { Inject, Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { timingSafeEqual } from "node:crypto";
import {
  IDENTITY_COOLDOWN_MS,
  IDENTITY_DAILY_MAX,
  IDENTITY_MAX_ATTEMPTS,
  IDENTITY_TTL_MS,
  normalizeBrazilMobile,
} from "@omini/shared";
import { PrismaService } from "../persistence/prisma.service";
import { IdentityRepository, type IdentityProof } from "./identity.repository";
const accountFields = { id: true, email: true, phone: true } as const;
const recipient = (
  row: { email: string; phone: string | null },
  purpose: string,
) =>
  purpose === "PHONE_VERIFY"
    ? row.phone
      ? normalizeBrazilMobile(row.phone)
      : null
    : row.email.trim().toLowerCase();
export function equalIdentityHash(a: string, b: string) {
  return (
    /^[a-f0-9]{64}$/.test(a) &&
    /^[a-f0-9]{64}$/.test(b) &&
    timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"))
  );
}
@Injectable()
export class PrismaIdentityRepository extends IdentityRepository {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {
    super();
  }
  private async transaction<T>(
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.prisma.orm().$transaction(fn, {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        });
      } catch (e) {
        if (
          attempt >= 2 ||
          !(e instanceof Prisma.PrismaClientKnownRequestError) ||
          e.code !== "P2034"
        )
          throw e;
      }
    }
  }
  async account(key: { email: string } | { id: string }) {
    const db = this.prisma.orm();
    const row =
      "email" in key
        ? (
            await db.authCredential.findUnique({
              where: { emailNormalized: key.email, user: { isActive: true } },
              select: { user: { select: accountFields } },
            })
          )?.user
        : await db.user.findFirst({
            where: {
              id: key.id,
              isActive: true,
              authCredential: { isNot: null },
            },
            select: accountFields,
          });
    return row
      ? { ...row, phone: row.phone ? normalizeBrazilMobile(row.phone) : null }
      : null;
  }
  private async lock(tx: Prisma.TransactionClient, input: IdentityProof) {
    const rows = await tx.$queryRaw<
      { id: string; email: string; phone: string | null }[]
    >`
      SELECT [id],[email],[phone] FROM [dbo].[User] WITH (UPDLOCK,HOLDLOCK)
      WHERE [id]=${input.userId} AND [isActive]=1`;
    if (!rows[0] || recipient(rows[0], input.purpose) !== input.recipient)
      return null;
    return (
      await tx.$queryRaw<{ now: Date }[]>`SELECT SYSUTCDATETIME() AS [now]`
    )[0].now;
  }
  issue(input: IdentityProof, operationId?: string) {
    return this.transaction(async (tx) => {
      const now = await this.lock(tx, input);
      if (!now) return null;
      // Lease retries reuse one proof and never restart its TTL or override a
      // consumed/superseded proof after reset/contact change.
      if (operationId) {
        const existing = await tx.identityChallenge.findUnique({
          where: { id: operationId },
        });
        if (existing) {
          if (
            existing.userId !== input.userId ||
            existing.purpose !== "PASSWORD_RESET" ||
            existing.secretHash !== input.secretHash ||
            existing.recipientHash !== input.recipientHash ||
            existing.consumedAt ||
            existing.expiresAt <= now ||
            existing.deliveryState !== "PENDING"
          )
            return null;
          return {
            id: existing.id,
            expiresInSeconds: Math.max(
              1,
              Math.floor((existing.expiresAt.getTime() - now.getTime()) / 1000),
            ),
          };
        }
      }
      const last = await tx.identityChallenge.findFirst({
        where: { userId: input.userId, purpose: input.purpose },
        orderBy: { createdAt: "desc" },
      });
      if (
        last &&
        now.getTime() - last.createdAt.getTime() < IDENTITY_COOLDOWN_MS
      )
        return null;
      const recent = await tx.identityChallenge.findMany({
        where: {
          recipientHash: input.recipientHash,
          purpose: input.purpose,
          createdAt: { gt: new Date(now.getTime() - 3600000) },
        },
        select: { createdAt: true },
        orderBy: { createdAt: "desc" },
        take: 10,
      });
      if (
        recent.length >= 10 ||
        (recent[0] &&
          now.getTime() - recent[0].createdAt.getTime() < IDENTITY_COOLDOWN_MS)
      )
        return null;
      // A daily cap bounds code guessing to IDENTITY_DAILY_MAX * attempts.
      const daily = await tx.identityChallenge.count({
        where: {
          recipientHash: input.recipientHash,
          purpose: input.purpose,
          createdAt: { gt: new Date(now.getTime() - 86400000) },
        },
      });
      if (daily >= IDENTITY_DAILY_MAX) return null;
      await tx.identityChallenge.updateMany({
        where: {
          userId: input.userId,
          purpose: input.purpose,
          consumedAt: null,
        },
        data: { consumedAt: now },
      });
      const row = await tx.identityChallenge.create({
        data: {
          ...(operationId ? { id: operationId } : {}),
          userId: input.userId,
          purpose: input.purpose,
          recipientHash: input.recipientHash,
          secretHash: input.secretHash,
          createdAt: now,
          expiresAt: new Date(now.getTime() + IDENTITY_TTL_MS),
        },
        select: { id: true },
      });
      return { id: row.id, expiresInSeconds: IDENTITY_TTL_MS / 1000 };
    });
  }
  async delivered(id: string, accepted: boolean) {
    await this.prisma.orm().identityChallenge.updateMany({
      where: { id, consumedAt: null, deliveryState: "PENDING" },
      data: { deliveryState: accepted ? "SENT" : "FAILED" },
    });
  }
  consume(input: IdentityProof, passwordHash?: () => Promise<string>) {
    return this.transaction(async (tx) => {
      const now = await this.lock(tx, input);
      if (!now) return false;
      const row = await tx.identityChallenge.findFirst({
        where: { userId: input.userId, purpose: input.purpose },
        orderBy: { createdAt: "desc" },
      });
      if (
        !row ||
        row.consumedAt ||
        row.deliveryState !== "SENT" ||
        row.expiresAt <= now ||
        row.attempts >= IDENTITY_MAX_ATTEMPTS
      )
        return false;
      const valid =
        equalIdentityHash(row.recipientHash, input.recipientHash) &&
        equalIdentityHash(row.secretHash, input.secretHash);
      if (!valid) {
        await tx.identityChallenge.update({
          where: { id: row.id },
          data: {
            attempts: { increment: 1 },
            ...(row.attempts + 1 >= IDENTITY_MAX_ATTEMPTS
              ? { consumedAt: now }
              : {}),
          },
        });
        return false;
      }
      const consumed = await tx.identityChallenge.updateMany({
        where: {
          id: row.id,
          consumedAt: null,
          attempts: { lt: IDENTITY_MAX_ATTEMPTS },
          expiresAt: { gt: now },
          deliveryState: "SENT",
        },
        data: { consumedAt: now },
      });
      if (consumed.count !== 1) return false;
      if (input.purpose === "PASSWORD_RESET") {
        if (!passwordHash) throw new Error("Password transition missing");
        // Only derive Argon2 after the proof passes, inside the same atomic unit.
        await tx.authCredential.update({
          where: { userId: input.userId },
          data: { passwordHash: await passwordHash() },
        });
        await tx.authSession.updateMany({
          where: { userId: input.userId, revokedAt: null },
          data: { revokedAt: now },
        });
        await tx.identityChallenge.updateMany({
          where: { userId: input.userId, consumedAt: null },
          data: { consumedAt: now },
        });
        // Cancel durable recovery jobs requested before this reset, including
        // leases in flight. New requests after commit remain possible.
        await tx.recoveryOutbox.updateMany({
          where: {
            recipientHash: input.recipientHash,
            completedAt: null,
            failedAt: null,
          },
          data: {
            failedAt: now,
            payload: null,
            leaseToken: null,
            leaseUntil: null,
          },
        });
      } else {
        await tx.contactVerification.upsert({
          where: {
            userId_purpose: { userId: input.userId, purpose: input.purpose },
          },
          create: {
            userId: input.userId,
            purpose: input.purpose,
            recipientHash: input.recipientHash,
            verifiedAt: now,
          },
          update: {
            recipientHash: input.recipientHash,
            verifiedAt: now,
            invalidatedAt: null,
          },
        });
      }
      return true;
    });
  }
  verified(userId: string) {
    return this.prisma.orm().contactVerification.findMany({
      where: { userId, invalidatedAt: null },
      select: { purpose: true, recipientHash: true },
    });
  }
}

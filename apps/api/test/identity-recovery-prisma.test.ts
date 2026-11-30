import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import type { PrismaClient } from "@prisma/client";
import { PrismaRecoveryOutboxRepository } from "../src/auth/identity-recovery.repository";
import { PrismaIdentityRepository } from "../src/auth/prisma-identity.repository";
import type { PrismaService } from "../src/persistence/prisma.service";
const now = new Date("2026-11-30T01:00:00Z");
const prisma = (db: unknown) =>
  ({ orm: () => db as PrismaClient }) as PrismaService;
test("outbox persistence uses SQL UTC, serializable capacity and no user/account query", async () => {
  const writes: unknown[] = [];
  let pending = 0;
  const tx = {
    $queryRaw: async (sql: TemplateStringsArray) => {
      assert.match(sql.join(""), /SYSUTCDATETIME/);
      return [{ now }];
    },
    recoveryOutbox: {
      count: async () => pending,
      create: async (input: unknown) => {
        writes.push(input);
      },
    },
  };
  const repo = new PrismaRecoveryOutboxRepository(
    prisma({
      $transaction: async (
        f: (x: typeof tx) => Promise<unknown>,
        opts: { isolationLevel: string },
      ) => {
        assert.equal(opts.isolationLevel, "Serializable");
        return f(tx);
      },
    }),
  );
  const job = {
    id: "10000000-0000-4000-8000-000000000001",
    payload: "ciphertext",
    recipientHash: "a".repeat(64),
  };
  await repo.enqueue(job);
  assert.deepEqual(writes, [
    {
      data: {
        ...job,
        createdAt: now,
        availableAt: now,
        expiresAt: new Date(now.getTime() + 900000),
      },
    },
  ]);
  pending = 200;
  await assert.rejects(repo.enqueue(job));
  assert.equal(writes.length, 1);
});
test("real outbox repository uses atomic lease CAS and rejects stale completion", async () => {
  let leaseToken: string | null = null,
    attempts = 0;
  const updates: Record<string, unknown>[] = [];
  const job = {
    id: "10000000-0000-4000-8000-000000000001",
    payload: "cipher",
    recipientHash: "a".repeat(64),
  };
  const tx = {
    $queryRaw: async () => [{ now }],
    recoveryOutbox: {
      findFirst: async () => ({ ...job, attempts }),
      updateMany: async (input: {
        where: { id?: string; leaseToken?: string };
        data: {
          leaseToken?: string | null;
          attempts?: { increment: number };
          completedAt?: Date;
          payload?: null;
        };
      }) => {
        updates.push(input as unknown as Record<string, unknown>);
        if (!input.where.id) return { count: 0 };
        if (input.data.attempts) {
          if (leaseToken) return { count: 0 };
          leaseToken = input.data.leaseToken!;
          attempts++;
          return { count: 1 };
        }
        if (input.where.leaseToken !== leaseToken) return { count: 0 };
        leaseToken = null;
        return { count: 1 };
      },
    },
  };
  const repo = new PrismaRecoveryOutboxRepository(
    prisma({
      $transaction: async (f: (x: typeof tx) => Promise<unknown>) => f(tx),
    }),
  );
  const claims = await Promise.all([repo.claim(), repo.claim()]);
  assert.equal(claims.filter(Boolean).length, 1);
  assert.equal(attempts, 1);
  const claimed = claims.find(Boolean)!;
  const leaseUpdates = updates.filter(
    (u) => (u.data as Record<string, unknown>).attempts,
  );
  for (const u of leaseUpdates) {
    assert.deepEqual((u.where as Record<string, unknown>).OR, [
      { leaseUntil: null },
      { leaseUntil: { lte: now } },
    ]);
    assert.equal((u.where as Record<string, unknown>).completedAt, null);
    assert.equal((u.where as Record<string, unknown>).failedAt, null);
  }
  await repo.finish({ ...claimed, leaseToken: "stale-owner" }, true);
  assert.equal(leaseToken, claimed.leaseToken);
  await repo.finish(claimed, true);
  assert.equal(leaseToken, null);
  assert.deepEqual(updates.at(-1), {
    where: {
      id: job.id,
      leaseToken: claimed.leaseToken,
      completedAt: null,
      failedAt: null,
    },
    data: {
      payload: null,
      leaseToken: null,
      leaseUntil: null,
      completedAt: now,
    },
  });
});
test("proof retries reuse existing PENDING proof, keep TTL and refuse consumed, mismatched, expired or already-sent proofs", async () => {
  const proof = {
    userId: "10000000-0000-4000-8000-000000000001",
    purpose: "PASSWORD_RESET" as const,
    recipient: "pessoa@example.test",
    recipientHash: "a".repeat(64),
    secretHash: "b".repeat(64),
  };
  const record = {
    ...proof,
    id: "20000000-0000-4000-8000-000000000001",
    expiresAt: new Date(now.getTime() + 300000),
    consumedAt: null as Date | null,
    deliveryState: "PENDING",
  };
  const tx = {
    $queryRaw: async (q: TemplateStringsArray) =>
      q.join("").includes("SYSUTCDATETIME")
        ? [{ now }]
        : [{ id: proof.userId, email: proof.recipient, phone: null }],
    identityChallenge: { findUnique: async () => record },
  };
  const repo = new PrismaIdentityRepository(
    prisma({
      $transaction: async (f: (x: typeof tx) => Promise<unknown>) => f(tx),
    }),
  );
  assert.deepEqual(await repo.issue(proof, record.id), {
    id: record.id,
    expiresInSeconds: 300,
  });
  for (const patch of [
    { consumedAt: now },
    { deliveryState: "SENT" },
    { deliveryState: "FAILED" },
    { expiresAt: now },
    { secretHash: "c".repeat(64) },
    { userId: "another" },
    { recipientHash: "d".repeat(64) },
  ]) {
    const saved = { ...record };
    Object.assign(record, patch);
    assert.equal(await repo.issue(proof, record.id), null);
    Object.assign(record, saved);
  }
});

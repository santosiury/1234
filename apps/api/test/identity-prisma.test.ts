import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import type { PrismaClient } from "@prisma/client";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { PrismaService } from "../src/persistence/prisma.service";
import { PrismaIdentityRepository } from "../src/auth/prisma-identity.repository";
import {
  PrismaAuthRepository,
  publicUser,
} from "../src/auth/prisma-auth.repository";
import { SanctionsRepository } from "../src/sanctions/sanctions.repository";
import { AuthService } from "../src/auth/auth.service";
import { PasswordService } from "../src/auth/password.service";
import { identityFixture, registration } from "./support/identity-fixture";
const now = new Date("2026-11-29T12:00:00Z");
function prisma(db: unknown) {
  return { orm: () => db as PrismaClient } as PrismaService;
}
function fixture(cas = 1) {
  const events: string[] = [],
    queries: { sql: string; values: unknown[] }[] = [];
  const proof = {
    userId: "10000000-0000-4000-8000-000000000001",
    purpose: "PASSWORD_RESET" as const,
    recipient: registration.email,
    recipientHash: "a".repeat(64),
    secretHash: "b".repeat(64),
  };
  const row = {
    id: "20000000-0000-4000-8000-000000000001",
    ...proof,
    createdAt: now,
    expiresAt: new Date(now.getTime() + 900000),
    consumedAt: null as Date | null,
    attempts: 0,
    deliveryState: "SENT",
  };
  const tx = {
    $queryRaw: async (q: TemplateStringsArray, ...values: unknown[]) => {
      const sql = q.join("?");
      queries.push({ sql, values });
      return sql.includes("SYSUTCDATETIME")
        ? [{ now }]
        : [
            {
              id: proof.userId,
              email: registration.email,
              phone: registration.contact.phone,
            },
          ];
    },
    identityChallenge: {
      findFirst: async () => row,
      updateMany: async (args: { data: { consumedAt?: Date } }) => {
        events.push("consume");
        if (cas && args.data.consumedAt) row.consumedAt = args.data.consumedAt;
        return { count: cas };
      },
      update: async () => {
        row.attempts++;
        events.push("attempt");
      },
      findMany: async () => [],
      create: async () => ({ id: row.id }),
    },
    recoveryOutbox: {
      updateMany: async () => {
        events.push("cancel-outbox");
        return { count: 1 };
      },
    },
    authCredential: {
      update: async (args: { data: { passwordHash: string } }) => {
        assert.match(args.data.passwordHash, /^\$argon2id/);
        events.push("password");
      },
    },
    authSession: {
      updateMany: async () => {
        events.push("revoke");
        return { count: 2 };
      },
    },
    contactVerification: {
      upsert: async () => {
        events.push("verify");
      },
    },
  };
  const db = {
    $transaction: async <T>(
      f: (x: typeof tx) => Promise<T>,
      opts: { isolationLevel: string },
    ) => {
      assert.equal(opts.isolationLevel, "Serializable");
      const saved = structuredClone(row);
      try {
        return await f(tx);
      } catch (e) {
        Object.assign(row, saved);
        events.push("rollback");
        throw e;
      }
    },
  };
  return {
    repo: new PrismaIdentityRepository(prisma(db)),
    proof,
    row,
    events,
    queries,
  };
}
test("Prisma reset binds actor values, locks the account, uses database UTC and commits proof/password/revocations together", async () => {
  const f = fixture();
  let hashes = 0;
  assert.equal(
    await f.repo.consume(f.proof, async () => {
      hashes++;
      return "$argon2id$fixture";
    }),
    true,
  );
  assert.equal(hashes, 1);
  assert.deepEqual(f.events, [
    "consume",
    "password",
    "revoke",
    "consume",
    "cancel-outbox",
  ]);
  assert.match(f.queries[0].sql, /UPDLOCK,HOLDLOCK/);
  assert.ok(!f.queries[0].sql.includes(f.proof.userId));
  assert.ok(f.queries[0].values.includes(f.proof.userId));
  assert.match(f.queries[1].sql, /SYSUTCDATETIME/);
});
test("Prisma refuses expired, exhausted, undelivered and consumed proofs before hashing or changing credentials", async () => {
  for (const patch of [
    { expiresAt: now },
    { attempts: 5 },
    { deliveryState: "FAILED" },
    { consumedAt: now },
  ]) {
    const f = fixture();
    Object.assign(f.row, patch);
    assert.equal(
      await f.repo.consume(f.proof, async () => {
        throw Error("must not hash");
      }),
      false,
    );
    assert.deepEqual(f.events, []);
  }
  const f = fixture(0);
  assert.equal(
    await f.repo.consume(f.proof, async () => {
      throw Error("CAS lost");
    }),
    false,
  );
  assert.deepEqual(f.events, ["consume"]);
});
test("Prisma rollback never consumes a valid proof when Argon2 derivation fails; wrong proof increments attempts", async () => {
  const f = fixture();
  await assert.rejects(
    f.repo.consume(f.proof, async () => {
      throw Error("hash unavailable");
    }),
  );
  assert.equal(f.row.consumedAt, null);
  assert.ok(f.events.includes("rollback"));
  const other = fixture();
  assert.equal(
    await other.repo.consume(
      { ...other.proof, secretHash: "c".repeat(64) },
      async () => {
        throw Error("must not hash");
      },
    ),
    false,
  );
  assert.equal(other.row.attempts, 1);
  assert.deepEqual(other.events, ["attempt"]);
});
test("Prisma login uses serializable credential CAS and refuses a changed password or deactivated account", async () => {
  for (const record of [
    { passwordHash: "new-hash", user: { isActive: true } },
    { passwordHash: "old-hash", user: { isActive: false } },
  ]) {
    const db = {
      $transaction: async (
        f: (tx: unknown) => Promise<unknown>,
        options: { isolationLevel: string },
      ) => {
        assert.equal(options.isolationLevel, "Serializable");
        return f({
          authCredential: { findUnique: async () => record },
          authSession: {
            create: async () => {
              throw Error("must not create session");
            },
          },
        });
      },
    };
    const repo = new PrismaAuthRepository(prisma(db));
    assert.equal(await repo.createSession("id", "hash", now, "old-hash"), null);
  }
});
test("login verified before a reset cannot create a surviving session after the reset changes the credential", async (t) => {
  const f = await identityFixture(),
    passwords = new PasswordService();
  let begin!: () => void, release!: () => void;
  const began = new Promise<void>((r) => {
      begin = r;
    }),
    gate = new Promise<void>((r) => {
      release = r;
    });
  t.mock.method(passwords, "verify", async () => {
    begin();
    await gate;
    return true;
  });
  const auth = new AuthService(
    f.auth,
    passwords,
    new JwtService(),
    new ConfigService({ JWT_ACCESS_SECRET: "fixture-only-".repeat(6) }),
    // Active account: the suspension lookup is never reached.
    { suspension: async () => null } as unknown as SanctionsRepository,
  );
  const login = auth.login(registration.email, registration.password);
  await began;
  f.auth.users.get(registration.email)!.passwordHash = "changed-by-reset";
  release();
  await assert.rejects(login, { code: "SESSION_EXPIRED" });
  assert.equal(f.auth.sessions.size, 0);
});
test("authenticated service existence projection counts inactive registered services and never authorizes an inactive provider", () => {
  for (const [isActive, services, expected] of [
    [true, [{ id: "id", isActive: false }], true],
    [true, [], false],
    [false, [{ id: "id" }], false],
  ] as const) {
    const user = {
      id: "id",
      email: registration.email,
      displayName: "Pessoa",
      phone: registration.contact.phone,
      phoneShareConsentedAt: now,
      clientProfile: { isActive: true },
      providerProfile: { isActive, services },
    } as unknown as Parameters<typeof publicUser>[0];
    assert.equal(publicUser(user).hasProviderServices, expected);
    assert.ok(
      !JSON.stringify(publicUser(user)).includes(registration.contact.phone),
    );
  }
});

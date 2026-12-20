import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { ConfigService } from "@nestjs/config";
import type { PrismaClient } from "@prisma/client";
import { PrismaAuthRepository } from "../src/auth/prisma-auth.repository";
import { PrismaService } from "../src/persistence/prisma.service";

const USER = "11111111-1111-4111-8111-111111111111";
const HASH = "argon2id$stored";

type PendingRow = {
  id: string;
  status: string;
  clientUserId: string;
  client: { displayName: string };
  providerUser: { displayName: string };
};

function fixture(options: {
  storedHash?: string | null;
  admin?: boolean;
  pending?: PendingRow[];
  provider?: boolean;
}) {
  const calls: string[] = [];
  let userData: Record<string, unknown> | null = null;
  let providerData: Record<string, unknown> | null = null;
  let financeSql: { text: string; values: unknown[] } | null = null;
  const tx = {
    $executeRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      calls.push("finance.purge");
      financeSql = { text: strings.join("?"), values };
      return 0;
    },
    authCredential: {
      findUnique: async () =>
        options.storedHash === null
          ? null
          : { passwordHash: options.storedHash ?? HASH },
      delete: async () => {
        calls.push("credential.delete");
        return {};
      },
    },
    adminGrant: {
      findFirst: async () => (options.admin ? { id: "grant" } : null),
    },
    serviceRequest: {
      findMany: async () => options.pending ?? [],
      // A hard delete of history would be a bug: fail loudly if ever called.
      delete: async () => {
        throw Error("history must never be deleted");
      },
      deleteMany: async () => {
        throw Error("history must never be deleted");
      },
    },
    authSession: {
      updateMany: async (input: { data: { revokedAt: unknown } }) => {
        calls.push("session.revoke");
        assert.ok(input.data.revokedAt instanceof Date);
        return { count: 1 };
      },
    },
    providerProfile: {
      findUnique: async () => (options.provider ? { id: "prov" } : null),
      update: async (input: { data: Record<string, unknown> }) => {
        calls.push("provider.scrub");
        providerData = input.data;
        return {};
      },
    },
    providerService: {
      updateMany: async () => {
        calls.push("service.hide");
        return { count: 1 };
      },
    },
    providerServiceArea: {
      updateMany: async () => {
        calls.push("area.hide");
        return { count: 1 };
      },
    },
    clientProfile: {
      updateMany: async () => {
        calls.push("client.deactivate");
        return { count: 1 };
      },
    },
    user: {
      update: async (input: { data: Record<string, unknown> }) => {
        calls.push("user.scrub");
        userData = input.data;
        return {};
      },
    },
  };
  const service = new PrismaService(
    new ConfigService({ PERSISTENCE_ENABLED: false }),
    () => {
      throw Error("No SQL");
    },
  );
  service.orm = () =>
    ({
      $transaction: async (operation: (value: typeof tx) => Promise<unknown>) =>
        operation(tx),
    }) as unknown as PrismaClient;
  return {
    repository: new PrismaAuthRepository(service),
    calls,
    user: () => userData,
    provider: () => providerData,
    finance: () => financeSql,
  };
}

test("deletion aborts when the password changed in-flight, writing nothing", async () => {
  const f = fixture({ storedHash: "a-different-hash" });
  const outcome = await f.repository.deleteAccount(USER, new Date(), HASH);
  assert.deepEqual(outcome, { status: "stale" });
  assert.deepEqual(f.calls, []);
});

test("deletion refuses an active administrator before touching anything", async () => {
  const f = fixture({ admin: true });
  const outcome = await f.repository.deleteAccount(USER, new Date(), HASH);
  assert.deepEqual(outcome, { status: "blocked-admin" });
  assert.deepEqual(f.calls, []);
});

test("deletion lists pending requests with the counterpart's name", async () => {
  const f = fixture({
    pending: [
      {
        id: "req-as-client",
        status: "IN_PROGRESS",
        clientUserId: USER,
        client: { displayName: "Eu" },
        providerUser: { displayName: "A Prestadora" },
      },
      {
        id: "req-as-provider",
        status: "ACCEPTED",
        clientUserId: "22222222-2222-4222-8222-222222222222",
        client: { displayName: "O Cliente" },
        providerUser: { displayName: "Eu" },
      },
    ],
  });
  const outcome = await f.repository.deleteAccount(USER, new Date(), HASH);
  assert.deepEqual(outcome, {
    status: "blocked-requests",
    pending: [
      { id: "req-as-client", status: "IN_PROGRESS", counterpart: "A Prestadora" },
      { id: "req-as-provider", status: "ACCEPTED", counterpart: "O Cliente" },
    ],
  });
  assert.deepEqual(f.calls, []);
});

test("deletion anonymises the user, revokes sessions and keeps history", async () => {
  const now = new Date("2026-12-13T12:00:00.000Z");
  const f = fixture({ provider: true });
  const outcome = await f.repository.deleteAccount(USER, now, HASH);
  assert.deepEqual(outcome, { status: "done" });
  // Credential dropped, sessions revoked, catalogue hidden, profiles cleared.
  assert.deepEqual(f.calls, [
    "credential.delete",
    "session.revoke",
    "service.hide",
    "area.hide",
    "provider.scrub",
    "client.deactivate",
    "user.scrub",
    "finance.purge",
  ]);
  // The ledger goes only after the account is marked deleted (purge-guard
  // triggers), receipts before revisions before entries before outside
  // services, clients and the receipt data, scoped to this user only.
  const finance = f.finance()!;
  assert.equal(
    finance.text,
    "IF OBJECT_ID(N'[dbo].[FinanceEntry]', N'U') IS NOT NULL BEGIN IF OBJECT_ID(N'[dbo].[FinanceReceipt]', N'U') IS NOT NULL DELETE FROM [dbo].[FinanceReceipt] WHERE [userId] = ?; DELETE FROM [dbo].[FinanceEntryRevision] WHERE [userId] = ?; DELETE FROM [dbo].[FinanceEntry] WHERE [userId] = ?; IF OBJECT_ID(N'[dbo].[FinanceJob]', N'U') IS NOT NULL DELETE FROM [dbo].[FinanceJob] WHERE [userId] = ?; IF OBJECT_ID(N'[dbo].[FinanceClient]', N'U') IS NOT NULL DELETE FROM [dbo].[FinanceClient] WHERE [userId] = ?; IF OBJECT_ID(N'[dbo].[FinanceIssuer]', N'U') IS NOT NULL DELETE FROM [dbo].[FinanceIssuer] WHERE [userId] = ?; END",
  );
  assert.deepEqual(finance.values, [USER, USER, USER, USER, USER, USER]);
  assert.deepEqual(f.user(), {
    email: `excluido-${USER}@removido.omini.invalid`,
    displayName: "Usuário removido",
    phone: null,
    hasWhatsapp: false,
    phoneShareConsentedAt: null,
    isActive: false,
    deletedAt: now,
  });
  assert.deepEqual(f.provider(), {
    isActive: false,
    professionalName: "Prestador removido",
    bio: null,
  });
});

test("deletion skips provider writes for a client-only account", async () => {
  const f = fixture({ provider: false });
  const outcome = await f.repository.deleteAccount(USER, new Date(), HASH);
  assert.deepEqual(outcome, { status: "done" });
  assert.ok(!f.calls.includes("provider.scrub"));
  assert.ok(!f.calls.includes("service.hide"));
  assert.deepEqual(f.calls, [
    "credential.delete",
    "session.revoke",
    "client.deactivate",
    "user.scrub",
    "finance.purge",
  ]);
});

test("prepared deletion permissions are port-guarded and minimally scoped", async () => {
  const sql = await readFile(
    "../../docs/sql/account-deletion-runtime-permissions.sql",
    "utf8",
  );
  assert.match(sql, /<> 15433 THROW/);
  assert.match(sql, /COL_LENGTH\('dbo\.User','deletedAt'\) IS NULL THROW/);
  // Credential removal plus the exact anonymisation columns, nothing broader.
  assert.match(
    sql,
    /^GRANT DELETE ON OBJECT::\[dbo\]\.\[AuthCredential\] TO \[omini_app\];$/m,
  );
  assert.match(
    sql,
    /^GRANT UPDATE \(\[email\], \[displayName\], \[isActive\], \[deletedAt\]\) ON OBJECT::\[dbo\]\.\[User\] TO \[omini_app\];$/m,
  );
  assert.match(
    sql,
    /^GRANT UPDATE \(\[isActive\], \[professionalName\], \[bio\]\) ON OBJECT::\[dbo\]\.\[ProviderProfile\] TO \[omini_app\];$/m,
  );
  // Never widens to broad roles, and never grants DELETE on history or the User.
  assert.doesNotMatch(sql, /ALTER ROLE|sp_addrolemember|GRANT CONTROL|GRANT ALTER/i);
  assert.doesNotMatch(sql, /DELETE ON OBJECT::\[dbo\]\.\[(User|ServiceRequest|ServiceReview|ParticipantReview)\]/);
  assert.ok(sql.indexOf("BEGIN TRANSACTION") < sql.indexOf("GRANT "));
});

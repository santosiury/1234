import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { ConfigService } from "@nestjs/config";
import { Prisma, type PrismaClient } from "@prisma/client";
import { PrismaService } from "../src/persistence/prisma.service";
import {
  PrismaFinanceRepository,
  cents,
} from "../src/finance/prisma-finance.repository";

const USER = "11111111-1111-4111-8111-111111111111";

/** Captures the SQL the repository would send; nothing reaches a database. */
function fixture(rows: Record<string, unknown>[] = []) {
  const raw: { kind: "query" | "execute"; sql: string; values: unknown[] }[] = [];
  const calls: { model: string; method: string; args: unknown }[] = [];
  const capture =
    (kind: "query" | "execute") =>
    async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = Prisma.sql(strings, ...values);
      raw.push({ kind, sql: sql.sql.replace(/\s+/g, " ").trim(), values: sql.values });
      return kind === "query" ? rows : 1;
    };
  const model = (name: string) =>
    new Proxy(
      {},
      {
        get: (_, method: string) => async (args: unknown) => {
          calls.push({ model: name, method, args });
          return method === "updateMany"
            ? { count: 0 }
            : method === "findMany"
              ? []
              : method.startsWith("find")
                ? null
                : {};
        },
      },
    );
  const db = {
    $queryRaw: capture("query"),
    $executeRaw: capture("execute"),
    financeEntry: model("financeEntry"),
    financeEntryRevision: model("financeEntryRevision"),
    financeJob: model("financeJob"),
    financeClient: model("financeClient"),
    financeIssuer: model("financeIssuer"),
    financeReceipt: model("financeReceipt"),
    providerProfile: model("providerProfile"),
    user: model("user"),
    serviceRequest: model("serviceRequest"),
  };
  const service = new PrismaService(new ConfigService({ PERSISTENCE_ENABLED: false }), () => {
    throw Error("No SQL");
  });
  service.orm = () =>
    ({ $transaction: async (run: (value: typeof db) => unknown) => run(db) }) as unknown as PrismaClient;
  return { repository: new PrismaFinanceRepository(service), raw, calls };
}

test("BIGINT sums are converted only when they are safe integers", () => {
  assert.equal(cents(null), 0);
  assert.equal(cents(2_499_999_975n), 2_499_999_975);
  assert.equal(cents("2499999975"), 2_499_999_975);
  assert.equal(cents(42), 42);
  assert.throws(() => cents(2n ** 60n));
  assert.throws(() => cents("1.5"));
});

test("totals are computed in SQL Server as BIGINT, scoped to the owner's active entries", async () => {
  const f = fixture([{ received: 2_499_999_975n, pendingCount: 2 }]);
  const totals = await f.repository.transaction((tx) =>
    tx.totals(USER, {
      month: { start: "2026-12-01", end: "2027-01-01" },
      previous: { start: "2026-11-01", end: "2026-12-01" },
      year: { start: "2026-01-01", end: "2027-01-01" },
      today: "2026-12-17",
    }),
  );
  assert.equal(totals.receivedCents, 2_499_999_975);
  assert.equal(totals.pendingCount, 2);
  assert.equal(totals.expenseCents, 0);
  const [query] = f.raw;
  assert.equal((query.sql.match(/CAST\(\[amountCents\] AS BIGINT\)/g) ?? []).length, 10);
  assert.doesNotMatch(query.sql, /SUM\(\[amountCents\]\)/);
  assert.match(query.sql, /WHERE \[userId\] = \? AND \[deletedAt\] IS NULL$/);
  assert.equal(query.values.at(-1), USER);
  // Received money counts by the date it came in (cash basis).
  assert.match(query.sql, /\[status\] = N'RECEIVED' AND \[receivedOn\] >= CAST\(\? AS DATE\)/);
  // Expenses count by the day they were paid; bills to pay are totalled apart.
  assert.match(query.sql, /\[kind\] = N'EXPENSE' AND \[status\] = N'PAID' AND \[paidOn\] >= CAST\(\? AS DATE\)/);
  assert.match(query.sql, /\[kind\] = N'EXPENSE' AND \[status\] = N'PENDING' AND \[dueOn\] < CAST\(\? AS DATE\)/);
  assert.doesNotMatch(query.sql, /N'EXPENSE' AND \[occurredOn\]/);
  assert.ok(query.values.includes("2026-12-17"));
});

test("category totals are BIGINT sums of the owner's expenses in the month", async () => {
  const f = fixture([{ category: "MATERIAL", cents: "5000" }]);
  const rows = await f.repository.transaction((tx) =>
    tx.expensesByCategory(USER, { start: "2026-12-01", end: "2027-01-01" }),
  );
  assert.deepEqual(rows, [{ category: "MATERIAL", cents: 5000 }]);
  assert.match(f.raw[0].sql, /SUM\(CAST\(\[amountCents\] AS BIGINT\)\)/);
  assert.match(f.raw[0].sql, /\[userId\] = \? AND \[deletedAt\] IS NULL AND \[kind\] = N'EXPENSE' AND \[status\] = N'PAID'/);
  assert.match(f.raw[0].sql, /\[paidOn\] >= CAST\(\? AS DATE\)/);
});

test("Serviços totals are BIGINT sums of the owner's active linked entries", async () => {
  const f = fixture([
    {
      requestId: "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA",
      jobId: null,
      income: 2_499_999_975n,
      expense: "1500",
      entries: 3,
      pending: 1,
      lastOn: new Date("2026-12-12T00:00:00.000Z"),
      firstAt: new Date("2026-12-10T15:30:00.000Z"),
    },
  ]);
  const rows = await f.repository.transaction((tx) => tx.linkTotals(USER, 200));
  assert.deepEqual(rows, [
    {
      requestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      jobId: null,
      incomeCents: 2_499_999_975,
      expenseCents: 1500,
      entries: 3,
      pending: 1,
      lastOn: "2026-12-12",
      createdAt: new Date("2026-12-10T15:30:00.000Z"),
    },
  ]);
  const [query] = f.raw;
  assert.equal((query.sql.match(/CAST\(\[amountCents\] AS BIGINT\)/g) ?? []).length, 2);
  assert.match(query.sql, /WHERE \[userId\] = \? AND \[deletedAt\] IS NULL AND \(\[requestId\] IS NOT NULL OR \[jobId\] IS NOT NULL\)/);
  assert.match(query.sql, /GROUP BY \[requestId\], \[jobId\]/);
  // The newest registered service first.
  assert.match(query.sql, /MIN\(\[createdAt\]\) AS \[firstAt\]/);
  assert.match(query.sql, /ORDER BY MIN\(\[createdAt\]\) DESC/);
  assert.deepEqual(query.values, [200, USER]);
});

test("a service's client comes from the owner's latest active income naming one", async () => {
  const f = fixture([{ jobId: "BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB", clientName: "Dona Maria" }]);
  const rows = await f.repository.transaction((tx) => tx.jobClients(USER, 200));
  assert.deepEqual(rows, [{ jobId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", clientName: "Dona Maria" }]);
  const [query] = f.raw;
  assert.match(query.sql, /COALESCE\(c\.\[name\], e\.\[clientName\]\)/);
  assert.match(query.sql, /PARTITION BY e\.\[jobId\]\s+ORDER BY e\.\[occurredOn\] DESC, e\.\[createdAt\] DESC, e\.\[id\] DESC/);
  assert.match(query.sql, /LEFT JOIN \[dbo\]\.\[FinanceClient\] c ON c\.\[id\] = e\.\[clientId\] AND c\.\[userId\] = e\.\[userId\]/);
  assert.match(query.sql, /WHERE e\.\[userId\] = \? AND e\.\[deletedAt\] IS NULL AND e\.\[kind\] = N'INCOME'/);
  assert.match(query.sql, /WHERE \[position\] = 1/);
  assert.deepEqual(query.values, [200, USER]);
});

test("expired trash is purged receipts and revisions first, with the trigger's 30-day threshold", async () => {
  const f = fixture();
  await f.repository.transaction((tx) => tx.purgeExpired(USER));
  assert.equal(f.raw.length, 3);
  assert.match(f.raw[0].sql, /^DELETE r FROM \[dbo\]\.\[FinanceReceipt\] r JOIN \[dbo\]\.\[FinanceEntry\] e/);
  assert.match(f.raw[1].sql, /^DELETE r FROM \[dbo\]\.\[FinanceEntryRevision\] r JOIN \[dbo\]\.\[FinanceEntry\] e/);
  assert.match(f.raw[2].sql, /^DELETE FROM \[dbo\]\.\[FinanceEntry\] WHERE \[userId\] = \?/);
  for (const { sql, values } of f.raw) {
    assert.match(sql, /\[deletedAt\] IS NOT NULL AND (?:e\.)?\[deletedAt\] <= DATEADD\(DAY, -30, SYSUTCDATETIME\(\)\)/);
    assert.deepEqual(values, [USER]);
  }
});

test("receipt numbers come from the owner's range, locked until commit", async () => {
  const f = fixture([{ next: 7 }]);
  assert.equal(await f.repository.transaction((tx) => tx.nextReceiptNumber(USER)), 7);
  assert.equal(f.raw.length, 1);
  assert.equal(
    f.raw[0].sql,
    "SELECT ISNULL(MAX([number]), 0) + 1 AS [next] FROM [dbo].[FinanceReceipt] WITH (UPDLOCK, HOLDLOCK) WHERE [userId] = ?",
  );
  assert.deepEqual(f.raw[0].values, [USER]);
});

test("a receipt is canceled only while active, by its owner; the issuer only at the expected version", async () => {
  const f = fixture();
  const at = new Date("2026-12-19T12:00:00.000Z");
  const ID = "33333333-3333-4333-8333-333333333333";
  assert.equal(await f.repository.transaction((tx) => tx.cancelReceipt(USER, ID, at, "Valor errado")), null);
  assert.deepEqual(f.calls.at(-1), {
    model: "financeReceipt",
    method: "updateMany",
    args: { where: { id: ID, userId: USER, canceledAt: null }, data: { canceledAt: at, cancelReason: "Valor errado" } },
  });
  const data = { name: "Ana Eletricista", document: null, city: "Florianópolis", state: "SC" };
  assert.equal(await f.repository.transaction((tx) => tx.updateIssuer(USER, 2, data)), null);
  assert.deepEqual(f.calls.at(-1), {
    model: "financeIssuer",
    method: "updateMany",
    args: { where: { userId: USER, version: 2 }, data: { ...data, version: { increment: 1 } } },
  });
  // Only active receipts of the given entries, and none for no entries.
  assert.deepEqual(await f.repository.transaction((tx) => tx.activeReceipts(USER, [])), []);
  const before = f.calls.length;
  await f.repository.transaction((tx) => tx.activeReceipts(USER, [ID]));
  assert.equal(f.calls.length, before + 1);
  assert.deepEqual((f.calls.at(-1)!.args as { where: unknown }).where, {
    userId: USER,
    entryId: { in: [ID] },
    canceledAt: null,
  });
});

test("updates match owner and expected version in the same statement", async () => {
  const f = fixture();
  const result = await f.repository.transaction((tx) =>
    tx.update(USER, "22222222-2222-4222-8222-222222222222", 3, {
      amountCents: 100,
      receivedOn: "2026-12-17",
    }),
  );
  assert.equal(result, null);
  const [call] = f.calls;
  assert.equal(call.method, "updateMany");
  const args = call.args as { where: unknown; data: Record<string, unknown> };
  assert.deepEqual(args.where, {
    id: "22222222-2222-4222-8222-222222222222",
    userId: USER,
    version: 3,
  });
  assert.deepEqual(args.data.version, { increment: 1 });
  assert.deepEqual(args.data.receivedOn, new Date("2026-12-17T00:00:00.000Z"));
});

test("reads never leave the owner's scope", async () => {
  const f = fixture();
  await f.repository.transaction(async (tx) => {
    await tx.find(USER, "x");
    await tx.activeByRequest(USER, "r");
    await tx.list(USER, { start: "2026-12-01", end: "2027-01-01" }, 0, 51);
    await tx.open(USER, "INCOME", 200);
    await tx.open(USER, "EXPENSE", 200);
    await tx.requestEntries(USER, "r", 200);
    await tx.revisions(USER, "x");
    await tx.provider(USER);
    await tx.completedRequest(USER, "r");
    await tx.completedRequests(USER, 200);
    await tx.requestsByIds(USER, ["r"]);
    await tx.findJob(USER, "j");
    await tx.jobs(USER, 200);
    await tx.jobEntries(USER, "j", 200);
  });
  assert.ok(f.calls.some((c) => c.model === "financeJob" && c.method === "findMany"));
  for (const call of f.calls) {
    const where = (call.args as { where: Record<string, unknown> }).where;
    if (call.model === "user") assert.equal(where.id, USER);
    else if (call.model === "serviceRequest") {
      assert.equal(where.providerUserId, USER);
      assert.equal(where.status, "COMPLETED");
    } else assert.equal(where.userId, USER, `${call.model}.${call.method}`);
  }
  const provider = f.calls.find((c) => c.model === "user")!.args as { where: Record<string, unknown> };
  assert.deepEqual(provider.where, {
    id: USER,
    isActive: true,
    deletedAt: null,
    providerProfile: { is: { isActive: true } },
  });
});

test("clients are read and edited only in the owner's scope, edits by version", async () => {
  const f = fixture();
  const ID = "22222222-2222-4222-8222-222222222222";
  const result = await f.repository.transaction(async (tx) => {
    await tx.clients(USER, 500);
    await tx.findClient(USER, ID);
    await tx.clientByDocument(USER, "52998224725");
    return tx.updateClient(USER, ID, 3, { name: "Maria", document: null });
  });
  assert.equal(result, null, "no row matched: stale or foreign");
  const calls = f.calls.filter((c) => c.model === "financeClient");
  assert.deepEqual(
    calls.map((c) => c.method),
    ["findMany", "findFirst", "findFirst", "updateMany"],
  );
  assert.deepEqual((calls[0].args as { where: unknown }).where, { userId: USER });
  assert.deepEqual((calls[1].args as { where: unknown }).where, { id: ID, userId: USER });
  assert.deepEqual((calls[2].args as { where: unknown }).where, { userId: USER, document: "52998224725" });
  assert.deepEqual(calls[3].args, {
    where: { id: ID, userId: USER, version: 3 },
    data: { name: "Maria", document: null, version: { increment: 1 } },
  });
});

import { Inject, Injectable } from "@nestjs/common";
import {
  Prisma,
  type FinanceClient,
  type FinanceEntry,
  type FinanceIssuer,
  type FinanceJob,
  type FinanceReceipt,
} from "@prisma/client";
import type { FinanceCategory } from "@omini/shared";
import { PrismaService } from "../persistence/prisma.service";
import {
  FinanceRepository,
  type DateRange,
  type ClientRecord,
  type CompletedRequest,
  type EntryRecord,
  type FinanceTx,
  type IssuerRecord,
  type JobRecord,
  type ReceiptRecord,
  type RevisionRecord,
  type Totals,
} from "./finance.repository";

/** A calendar date travels as "YYYY-MM-DD" and is stored as SQL DATE. */
const toDate = (value: string) => new Date(`${value}T00:00:00.000Z`);
const fromDate = (value: Date | string) =>
  typeof value === "string" ? value.slice(0, 10) : value.toISOString().slice(0, 10);
const maybeDate = (value: Date | string | null) =>
  value === null ? null : fromDate(value);

/** SQL Server BIGINT sums may arrive as bigint, string or number. */
export function cents(value: unknown): number {
  if (value === null || value === undefined) return 0;
  const number =
    typeof value === "bigint" ? Number(value) : typeof value === "string" ? Number(value) : (value as number);
  if (!Number.isSafeInteger(number))
    throw new RangeError("Finance total outside the safe integer range");
  return number;
}

function record(row: FinanceEntry): EntryRecord {
  return {
    id: row.id.toLowerCase(),
    userId: row.userId.toLowerCase(),
    kind: row.kind as EntryRecord["kind"],
    amountCents: row.amountCents,
    occurredOn: fromDate(row.occurredOn),
    description: row.description,
    category: row.category as EntryRecord["category"],
    paymentMethod: row.paymentMethod as EntryRecord["paymentMethod"],
    clientName: row.clientName,
    supplierName: row.supplierName,
    status: row.status as EntryRecord["status"],
    dueOn: maybeDate(row.dueOn),
    receivedOn: maybeDate(row.receivedOn),
    paidOn: maybeDate(row.paidOn),
    requestId: row.requestId?.toLowerCase() ?? null,
    jobId: row.jobId?.toLowerCase() ?? null,
    clientId: row.clientId?.toLowerCase() ?? null,
    groupId: row.groupId?.toLowerCase() ?? null,
    installment: row.installment,
    installments: row.installments,
    deletedAt: row.deletedAt,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function job(row: FinanceJob): JobRecord {
  return {
    id: row.id.toLowerCase(),
    userId: row.userId.toLowerCase(),
    name: row.name,
    idempotencyKey: row.idempotencyKey.toLowerCase(),
    payloadHash: row.payloadHash,
    createdAt: row.createdAt,
  };
}

function client(row: FinanceClient): ClientRecord {
  return {
    id: row.id.toLowerCase(),
    userId: row.userId.toLowerCase(),
    name: row.name,
    document: row.document,
    idempotencyKey: row.idempotencyKey.toLowerCase(),
    payloadHash: row.payloadHash,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function issuer(row: FinanceIssuer): IssuerRecord {
  return {
    userId: row.userId.toLowerCase(),
    name: row.name,
    document: row.document,
    city: row.city,
    state: row.state,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function receipt(row: FinanceReceipt): ReceiptRecord {
  return {
    id: row.id.toLowerCase(),
    userId: row.userId.toLowerCase(),
    entryId: row.entryId.toLowerCase(),
    number: row.number,
    code: row.code,
    amountCents: row.amountCents,
    paidOn: fromDate(row.paidOn),
    description: row.description,
    payerName: row.payerName,
    payerDocument: row.payerDocument,
    paymentMethod: row.paymentMethod as ReceiptRecord["paymentMethod"],
    issuerName: row.issuerName,
    issuerDocument: row.issuerDocument,
    city: row.city,
    state: row.state,
    issuedAt: row.issuedAt,
    canceledAt: row.canceledAt,
    cancelReason: row.cancelReason,
    idempotencyKey: row.idempotencyKey.toLowerCase(),
    payloadHash: row.payloadHash,
  };
}

const COMPLETED_REQUEST = {
  id: true,
  serviceTitleSnapshot: true,
  clientNameSnapshot: true,
  completedAt: true,
  updatedAt: true,
} as const;

function completed(row: {
  id: string;
  serviceTitleSnapshot: string;
  clientNameSnapshot: string;
  completedAt: Date | null;
  updatedAt: Date;
}): CompletedRequest {
  return {
    id: row.id.toLowerCase(),
    title: row.serviceTitleSnapshot,
    clientName: row.clientNameSnapshot,
    completedAt: row.completedAt ?? row.updatedAt,
  };
}

const content = (value: {
  occurredOn?: string;
  dueOn?: string | null;
  receivedOn?: string | null;
  paidOn?: string | null;
}) => ({
  ...(value.occurredOn !== undefined ? { occurredOn: toDate(value.occurredOn) } : {}),
  ...(value.dueOn !== undefined
    ? { dueOn: value.dueOn === null ? null : toDate(value.dueOn) }
    : {}),
  ...(value.receivedOn !== undefined
    ? { receivedOn: value.receivedOn === null ? null : toDate(value.receivedOn) }
    : {}),
  ...(value.paidOn !== undefined
    ? { paidOn: value.paidOn === null ? null : toDate(value.paidOn) }
    : {}),
});

const ACTIVE = { deletedAt: null };

@Injectable()
export class PrismaFinanceRepository extends FinanceRepository {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {
    super();
  }

  transaction<T>(run: (tx: FinanceTx) => Promise<T>): Promise<T> {
    return this.prisma.orm().$transaction(async (db) =>
      run({
        now: async () =>
          (await db.$queryRaw<{ now: Date }[]>`SELECT SYSUTCDATETIME() AS [now]`)[0].now,

        provider: async (userId) =>
          !!(await db.user.findFirst({
            where: {
              id: userId,
              isActive: true,
              deletedAt: null,
              providerProfile: { is: { isActive: true } },
            },
            select: { id: true },
          })),

        operation: async (userId, key) =>
          db.financeEntryRevision.findUnique({
            where: { userId_idempotencyKey: { userId, idempotencyKey: key } },
            select: { entryId: true, action: true, payloadHash: true },
          }) as ReturnType<FinanceTx["operation"]>,

        find: async (userId, id) => {
          const row = await db.financeEntry.findFirst({ where: { id, userId } });
          return row && record(row);
        },

        activeByRequest: async (userId, requestId) => {
          const row = await db.financeEntry.findFirst({
            where: { userId, requestId, kind: "INCOME", ...ACTIVE },
          });
          return row && record(row);
        },

        requestEntries: async (userId, requestId, take) =>
          (
            await db.financeEntry.findMany({
              where: { userId, requestId, ...ACTIVE },
              orderBy: [{ occurredOn: "asc" }, { createdAt: "asc" }, { id: "asc" }],
              take,
            })
          ).map(record),

        completedRequest: async (userId, requestId) =>
          !!(await db.serviceRequest.findFirst({
            where: { id: requestId, providerUserId: userId, status: "COMPLETED" },
            select: { id: true },
          })),

        completedRequests: async (userId, take) =>
          (
            await db.serviceRequest.findMany({
              where: { providerUserId: userId, status: "COMPLETED" },
              orderBy: [{ completedAt: "desc" }, { id: "desc" }],
              select: COMPLETED_REQUEST,
              take,
            })
          ).map(completed),

        requestsByIds: async (userId, ids) =>
          ids.length === 0
            ? []
            : (
                await db.serviceRequest.findMany({
                  where: { id: { in: ids }, providerUserId: userId, status: "COMPLETED" },
                  select: COMPLETED_REQUEST,
                })
              ).map(completed),

        jobByKey: async (userId, key) => {
          const row = await db.financeJob.findUnique({
            where: { userId_idempotencyKey: { userId, idempotencyKey: key } },
          });
          return row && job(row);
        },

        findJob: async (userId, id) => {
          const row = await db.financeJob.findFirst({ where: { id, userId } });
          return row && job(row);
        },

        insertJob: async (userId, data) =>
          job(await db.financeJob.create({ data: { ...data, userId } })),

        jobs: async (userId, take) =>
          (
            await db.financeJob.findMany({
              where: { userId },
              orderBy: [{ createdAt: "desc" }, { id: "desc" }],
              take,
            })
          ).map(job),

        clientByKey: async (userId, key) => {
          const row = await db.financeClient.findUnique({
            where: { userId_idempotencyKey: { userId, idempotencyKey: key } },
          });
          return row && client(row);
        },

        findClient: async (userId, id) => {
          const row = await db.financeClient.findFirst({ where: { id, userId } });
          return row && client(row);
        },

        clientByDocument: async (userId, document) => {
          const row = await db.financeClient.findFirst({ where: { userId, document } });
          return row && client(row);
        },

        insertClient: async (userId, data) =>
          client(await db.financeClient.create({ data: { ...data, userId } })),

        updateClient: async (userId, id, expectedVersion, patch) => {
          // Owner and version in the same WHERE: a stale or foreign write changes nothing.
          const { count } = await db.financeClient.updateMany({
            where: { id, userId, version: expectedVersion },
            data: { ...patch, version: { increment: 1 } },
          });
          if (count !== 1) return null;
          const row = await db.financeClient.findFirst({ where: { id, userId } });
          return row && client(row);
        },

        clients: async (userId, take) =>
          (
            await db.financeClient.findMany({
              where: { userId },
              orderBy: [{ name: "asc" }, { createdAt: "asc" }, { id: "asc" }],
              take,
            })
          ).map(client),

        jobEntries: async (userId, jobId, take) =>
          (
            await db.financeEntry.findMany({
              where: { userId, jobId, ...ACTIVE },
              orderBy: [{ occurredOn: "asc" }, { createdAt: "asc" }, { id: "asc" }],
              take,
            })
          ).map(record),

        jobClients: async (userId, take) =>
          (
            await db.$queryRaw<Record<string, unknown>[]>`
              SELECT TOP (${take}) [jobId], [clientName] FROM (
                SELECT e.[jobId], COALESCE(c.[name], e.[clientName]) AS [clientName],
                  ROW_NUMBER() OVER (
                    PARTITION BY e.[jobId]
                    ORDER BY e.[occurredOn] DESC, e.[createdAt] DESC, e.[id] DESC
                  ) AS [position]
                FROM [dbo].[FinanceEntry] e
                LEFT JOIN [dbo].[FinanceClient] c ON c.[id] = e.[clientId] AND c.[userId] = e.[userId]
                WHERE e.[userId] = ${userId} AND e.[deletedAt] IS NULL AND e.[kind] = N'INCOME'
                  AND e.[jobId] IS NOT NULL
                  AND (e.[clientName] IS NOT NULL OR e.[clientId] IS NOT NULL)
              ) AS [latest]
              WHERE [position] = 1 AND [clientName] IS NOT NULL
              ORDER BY [jobId]`
          ).map((row) => ({
            jobId: String(row.jobId).toLowerCase(),
            clientName: String(row.clientName),
          })),

        linkTotals: async (userId, take) =>
          (
            await db.$queryRaw<Record<string, unknown>[]>`
              SELECT TOP (${take}) [requestId], [jobId],
                SUM(CASE WHEN [kind] = N'INCOME' THEN CAST([amountCents] AS BIGINT) ELSE 0 END) AS [income],
                SUM(CASE WHEN [kind] = N'EXPENSE' THEN CAST([amountCents] AS BIGINT) ELSE 0 END) AS [expense],
                COUNT(*) AS [entries],
                SUM(CASE WHEN [status] = N'PENDING' THEN 1 ELSE 0 END) AS [pending],
                MAX([occurredOn]) AS [lastOn],
                MIN([createdAt]) AS [firstAt]
              FROM [dbo].[FinanceEntry]
              WHERE [userId] = ${userId} AND [deletedAt] IS NULL
                AND ([requestId] IS NOT NULL OR [jobId] IS NOT NULL)
              GROUP BY [requestId], [jobId]
              ORDER BY MIN([createdAt]) DESC`
          ).map((row) => ({
            requestId: typeof row.requestId === "string" ? row.requestId.toLowerCase() : null,
            jobId: typeof row.jobId === "string" ? row.jobId.toLowerCase() : null,
            incomeCents: cents(row.income),
            expenseCents: cents(row.expense),
            entries: cents(row.entries),
            pending: cents(row.pending),
            lastOn: fromDate(row.lastOn as Date | string),
            createdAt: new Date(row.firstAt as Date | string),
          })),

        insert: async (userId, entry) =>
          record(
            await db.financeEntry.create({
              data: { ...entry, ...content(entry), userId },
            }),
          ),

        update: async (userId, id, expectedVersion, patch) => {
          // Owner and version in the same WHERE: a stale or foreign write changes nothing.
          const { count } = await db.financeEntry.updateMany({
            where: { id, userId, version: expectedVersion },
            data: { ...patch, ...content(patch), version: { increment: 1 } },
          });
          if (count !== 1) return null;
          const row = await db.financeEntry.findFirst({ where: { id, userId } });
          return row && record(row);
        },

        append: async (revision) => {
          await db.financeEntryRevision.create({
            data: { ...revision, ...content(revision) },
          });
        },

        revisions: async (userId, entryId) =>
          (
            await db.financeEntryRevision.findMany({
              where: { userId, entryId },
              orderBy: { version: "asc" },
            })
          ).map(
            (row): RevisionRecord => ({
              entryId: row.entryId.toLowerCase(),
              userId: row.userId.toLowerCase(),
              action: row.action as RevisionRecord["action"],
              version: row.version,
              amountCents: row.amountCents,
              occurredOn: fromDate(row.occurredOn),
              description: row.description,
              category: row.category as RevisionRecord["category"],
              paymentMethod: row.paymentMethod as RevisionRecord["paymentMethod"],
              clientName: row.clientName,
              clientId: row.clientId?.toLowerCase() ?? null,
              supplierName: row.supplierName,
              status: row.status as RevisionRecord["status"],
              dueOn: maybeDate(row.dueOn),
              receivedOn: maybeDate(row.receivedOn),
              paidOn: maybeDate(row.paidOn),
              idempotencyKey: row.idempotencyKey.toLowerCase(),
              payloadHash: row.payloadHash,
              createdAt: row.createdAt,
            }),
          ),

        list: async (userId, range, skip, take) =>
          (
            await db.financeEntry.findMany({
              where: {
                userId,
                ...ACTIVE,
                occurredOn: { gte: toDate(range.start), lt: toDate(range.end) },
              },
              orderBy: [{ occurredOn: "desc" }, { createdAt: "desc" }, { id: "desc" }],
              skip,
              take,
            })
          ).map(record),

        open: async (userId, kind, take) =>
          (
            await db.financeEntry.findMany({
              where: { userId, ...ACTIVE, kind, status: "PENDING" },
              orderBy: [{ dueOn: "asc" }, { createdAt: "asc" }],
              take,
            })
          ).map(record),

        trash: async (userId, take) => {
          const rows = await db.$queryRaw<FinanceEntry[]>`
            SELECT TOP (${take}) * FROM [dbo].[FinanceEntry]
            WHERE [userId] = ${userId} AND [deletedAt] IS NOT NULL
              AND [deletedAt] > DATEADD(DAY, -30, SYSUTCDATETIME())
            ORDER BY [deletedAt] DESC`;
          return rows.map(record);
        },

        totals: async (userId, q) => {
          const sum = (condition: Prisma.Sql) =>
            Prisma.sql`SUM(CASE WHEN ${condition} THEN CAST([amountCents] AS BIGINT) ELSE 0 END)`;
          const received = (r: DateRange) =>
            Prisma.sql`[kind] = N'INCOME' AND [status] = N'RECEIVED' AND [receivedOn] >= CAST(${r.start} AS DATE) AND [receivedOn] < CAST(${r.end} AS DATE)`;
          // Cash basis on both sides: money counts on the day it moved.
          const spent = (r: DateRange) =>
            Prisma.sql`[kind] = N'EXPENSE' AND [status] = N'PAID' AND [paidOn] >= CAST(${r.start} AS DATE) AND [paidOn] < CAST(${r.end} AS DATE)`;
          const pending = Prisma.sql`[kind] = N'INCOME' AND [status] = N'PENDING'`;
          const overdue = Prisma.sql`${pending} AND [dueOn] < CAST(${q.today} AS DATE)`;
          const payable = Prisma.sql`[kind] = N'EXPENSE' AND [status] = N'PENDING'`;
          const overduePayable = Prisma.sql`${payable} AND [dueOn] < CAST(${q.today} AS DATE)`;
          const [row] = await db.$queryRaw<Record<string, unknown>[]>`
            SELECT
              ${sum(received(q.month))} AS [received],
              ${sum(spent(q.month))} AS [expense],
              ${sum(received(q.previous))} AS [previousReceived],
              ${sum(spent(q.previous))} AS [previousExpense],
              ${sum(received(q.year))} AS [yearReceived],
              ${sum(spent(q.year))} AS [yearExpense],
              ${sum(pending)} AS [pending],
              SUM(CASE WHEN ${pending} THEN 1 ELSE 0 END) AS [pendingCount],
              ${sum(overdue)} AS [overdue],
              SUM(CASE WHEN ${overdue} THEN 1 ELSE 0 END) AS [overdueCount],
              ${sum(payable)} AS [payable],
              SUM(CASE WHEN ${payable} THEN 1 ELSE 0 END) AS [payableCount],
              ${sum(overduePayable)} AS [overduePayable],
              SUM(CASE WHEN ${overduePayable} THEN 1 ELSE 0 END) AS [overduePayableCount]
            FROM [dbo].[FinanceEntry]
            WHERE [userId] = ${userId} AND [deletedAt] IS NULL`;
          const totals: Totals = {
            receivedCents: cents(row?.received),
            expenseCents: cents(row?.expense),
            previousReceivedCents: cents(row?.previousReceived),
            previousExpenseCents: cents(row?.previousExpense),
            yearReceivedCents: cents(row?.yearReceived),
            yearExpenseCents: cents(row?.yearExpense),
            pendingCents: cents(row?.pending),
            pendingCount: cents(row?.pendingCount),
            overdueCents: cents(row?.overdue),
            overdueCount: cents(row?.overdueCount),
            payableCents: cents(row?.payable),
            payableCount: cents(row?.payableCount),
            overduePayableCents: cents(row?.overduePayable),
            overduePayableCount: cents(row?.overduePayableCount),
          };
          return totals;
        },

        expensesByCategory: async (userId, range) =>
          (
            await db.$queryRaw<{ category: string; cents: unknown }[]>`
              SELECT [category], SUM(CAST([amountCents] AS BIGINT)) AS [cents]
              FROM [dbo].[FinanceEntry]
              WHERE [userId] = ${userId} AND [deletedAt] IS NULL AND [kind] = N'EXPENSE' AND [status] = N'PAID'
                AND [paidOn] >= CAST(${range.start} AS DATE) AND [paidOn] < CAST(${range.end} AS DATE)
              GROUP BY [category]
              ORDER BY SUM(CAST([amountCents] AS BIGINT)) DESC, [category]`
          ).map((row) => ({
            category: row.category as FinanceCategory,
            cents: cents(row.cents),
          })),

        purgeExpired: async (userId) => {
          // Same threshold as the purge-guard triggers; receipts (always
          // canceled: an income with an active one never reaches the trash)
          // and revisions first (FK).
          await db.$executeRaw`
            DELETE r FROM [dbo].[FinanceReceipt] r
            JOIN [dbo].[FinanceEntry] e ON e.[id] = r.[entryId]
            WHERE e.[userId] = ${userId} AND e.[deletedAt] IS NOT NULL
              AND e.[deletedAt] <= DATEADD(DAY, -30, SYSUTCDATETIME())`;
          await db.$executeRaw`
            DELETE r FROM [dbo].[FinanceEntryRevision] r
            JOIN [dbo].[FinanceEntry] e ON e.[id] = r.[entryId]
            WHERE e.[userId] = ${userId} AND e.[deletedAt] IS NOT NULL
              AND e.[deletedAt] <= DATEADD(DAY, -30, SYSUTCDATETIME())`;
          await db.$executeRaw`
            DELETE FROM [dbo].[FinanceEntry]
            WHERE [userId] = ${userId} AND [deletedAt] IS NOT NULL
              AND [deletedAt] <= DATEADD(DAY, -30, SYSUTCDATETIME())`;
        },

        issuer: async (userId) => {
          const row = await db.financeIssuer.findUnique({ where: { userId } });
          return row && issuer(row);
        },

        issuerSuggestion: async (userId) => {
          const profile = await db.providerProfile.findUnique({
            where: { userId },
            select: {
              professionalName: true,
              serviceAreas: {
                where: { isActive: true },
                orderBy: [{ createdAt: "asc" }, { id: "asc" }],
                select: { city: true, state: true },
                take: 1,
              },
            },
          });
          const area = profile?.serviceAreas[0];
          return {
            name: profile?.professionalName ?? null,
            city: area?.city ?? null,
            state: area?.state ?? null,
          };
        },

        insertIssuer: async (userId, data) =>
          issuer(await db.financeIssuer.create({ data: { ...data, userId } })),

        updateIssuer: async (userId, expectedVersion, data) => {
          // Owner and version in the same WHERE: a stale write changes nothing.
          const { count } = await db.financeIssuer.updateMany({
            where: { userId, version: expectedVersion },
            data: { ...data, version: { increment: 1 } },
          });
          if (count !== 1) return null;
          const row = await db.financeIssuer.findUnique({ where: { userId } });
          return row && issuer(row);
        },

        receiptByKey: async (userId, key) => {
          const row = await db.financeReceipt.findUnique({
            where: { userId_idempotencyKey: { userId, idempotencyKey: key } },
          });
          return row && receipt(row);
        },

        findReceipt: async (userId, id) => {
          const row = await db.financeReceipt.findFirst({ where: { id, userId } });
          return row && receipt(row);
        },

        entryReceipts: async (userId, entryId) =>
          (
            await db.financeReceipt.findMany({
              where: { userId, entryId },
              orderBy: [{ number: "desc" }],
            })
          ).map(receipt),

        activeReceipts: async (userId, entryIds) =>
          entryIds.length === 0
            ? []
            : (
                await db.financeReceipt.findMany({
                  where: { userId, entryId: { in: entryIds }, canceledAt: null },
                  orderBy: [{ number: "asc" }],
                })
              ).map(receipt),

        nextReceiptNumber: async (userId) => {
          // UPDLOCK + HOLDLOCK keep the provider's range locked until commit,
          // so two receipts issued at once never take the same number (the
          // unique (userId, number) index and the retry are the backstop).
          const [row] = await db.$queryRaw<{ next: unknown }[]>`
            SELECT ISNULL(MAX([number]), 0) + 1 AS [next]
            FROM [dbo].[FinanceReceipt] WITH (UPDLOCK, HOLDLOCK)
            WHERE [userId] = ${userId}`;
          return cents(row?.next ?? 1);
        },

        insertReceipt: async (userId, data) =>
          receipt(
            await db.financeReceipt.create({
              data: { ...data, paidOn: toDate(data.paidOn), userId },
            }),
          ),

        cancelReceipt: async (userId, id, at, reason) => {
          const { count } = await db.financeReceipt.updateMany({
            where: { id, userId, canceledAt: null },
            data: { canceledAt: at, cancelReason: reason },
          });
          if (count !== 1) return null;
          const row = await db.financeReceipt.findFirst({ where: { id, userId } });
          return row && receipt(row);
        },
      }),
    );
  }
}

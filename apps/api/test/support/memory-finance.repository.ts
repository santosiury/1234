import { randomUUID } from "node:crypto";
import { FINANCE_TRASH_DAYS } from "@omini/shared";
import {
  FinanceRepository,
  type ClientRecord,
  type CompletedRequest,
  type EntryRecord,
  type FinanceTx,
  type IssuerRecord,
  type IssuerSuggestion,
  type JobRecord,
  type ReceiptRecord,
  type RevisionRecord,
} from "../../src/finance/finance.repository";
import type { MemoryAuthRepository } from "./memory-auth.repository";

const unique = () => Object.assign(new Error("Unique constraint"), { code: "P2002" });

/** FinanceEntry_status_check, _installment_check, _supplier_check and _client_check. */
function checkRow(e: Pick<EntryRecord, "kind" | "status" | "dueOn" | "receivedOn" | "paidOn" | "clientName" | "clientId" | "supplierName" | "groupId" | "installment" | "installments">) {
  const ok =
    e.kind === "EXPENSE"
      ? e.receivedOn === null &&
        e.clientName === null &&
        ((e.status === "PAID" && e.paidOn !== null) ||
          (e.status === "PENDING" && e.dueOn !== null && e.paidOn === null))
      : e.paidOn === null &&
        ((e.status === "RECEIVED" && e.receivedOn !== null) ||
          (e.status === "PENDING" && e.dueOn !== null && e.receivedOn === null));
  const group =
    (e.groupId === null && e.installment === null && e.installments === null) ||
    (e.groupId !== null &&
      e.kind === "EXPENSE" &&
      e.installments! >= 2 &&
      e.installments! <= 12 &&
      e.installment! >= 1 &&
      e.installment! <= e.installments!);
  const supplier =
    e.supplierName === null ||
    (e.kind === "EXPENSE" && e.supplierName.length >= 1 && !/[\r\n]/.test(e.supplierName));
  const client = e.clientId === null || e.kind === "INCOME";
  if (!ok || !group || !supplier || !client) throw new Error("CHECK constraint violated");
}
/** FinanceClient_name_check and _document_check. */
function checkClient(c: Pick<ClientRecord, "name" | "document">) {
  const name = c.name.length >= 1 && c.name.length <= 80 && !/[\r\n]/.test(c.name);
  const document =
    c.document === null || /^\d{11}$/.test(c.document) || /^[0-9A-Z]{12}\d{2}$/.test(c.document);
  if (!name || !document) throw new Error("CHECK constraint violated");
}
/** FinanceIssuer checks. */
function checkIssuer(i: Pick<IssuerRecord, "name" | "document" | "city" | "state">) {
  const line = (v: string, max: number) => v.length >= 1 && v.length <= max && !/[\r\n]/.test(v);
  const document = i.document === null || /^\d{11}$/.test(i.document) || /^[0-9A-Z]{12}\d{2}$/.test(i.document);
  if (!line(i.name, 120) || !line(i.city, 100) || !/^[A-Z]{2}$/.test(i.state) || !document)
    throw new Error("CHECK constraint violated");
}
const DAY = 86_400_000;
/** Fields FinanceEntry_ReceiptLock keeps while a receipt is active. */
const RECEIPT_LOCKED = ["amountCents", "status", "receivedOn", "description", "paymentMethod", "clientName", "clientId"] as const;

/**
 * Test double only: production uses SQL Server through PrismaFinanceRepository.
 * It mirrors the database rules the service relies on: owner scoping, the
 * version check in UPDATE, unique (userId, idempotencyKey), unique
 * (entryId, version), one active income per request (filtered unique index),
 * the CHECK on status × dates, the immutable installment group, the
 * request-or-outside-service link (FinanceEntry_link_check and the
 * FinanceEntry_JobOwner trigger), unique (userId, idempotencyKey) of outside
 * services, BIGINT-safe sums and an all-or-nothing transaction (state is
 * restored on throw).
 */
export class MemoryFinanceRepository extends FinanceRepository {
  entries = new Map<string, EntryRecord>();
  revisionRows: RevisionRecord[] = [];
  /** requestId → provider user id, for requests that are COMPLETED. */
  completed = new Map<string, string>();
  /** Optional title, client and completion of a completed request. */
  requestInfo = new Map<string, Omit<CompletedRequest, "id">>();
  jobRows = new Map<string, JobRecord>();
  clientRows = new Map<string, ClientRecord>();
  issuerRows = new Map<string, IssuerRecord>();
  receiptRows: ReceiptRecord[] = [];
  /** What the provider profile and service areas would suggest, per user. */
  issuerHints = new Map<string, IssuerSuggestion>();
  clock = new Date("2026-12-17T15:00:00.000Z");
  transactions = 0;
  /** Test hook: the next revision insert fails, as a database error would. */
  failNextAppend = false;

  constructor(private readonly auth: MemoryAuthRepository) {
    super();
  }

  async transaction<T>(run: (tx: FinanceTx) => Promise<T>): Promise<T> {
    this.transactions++;
    const saved = {
      entries: new Map([...this.entries].map(([k, v]) => [k, { ...v }])),
      revisions: [...this.revisionRows],
      jobs: new Map(this.jobRows),
      clients: new Map([...this.clientRows].map(([k, v]) => [k, { ...v }])),
      issuers: new Map([...this.issuerRows].map(([k, v]) => [k, { ...v }])),
      receipts: this.receiptRows.map((r) => ({ ...r })),
    };
    try {
      return await run(this.tx());
    } catch (error) {
      this.entries = saved.entries;
      this.revisionRows = saved.revisions;
      this.jobRows = saved.jobs;
      this.clientRows = saved.clients;
      this.issuerRows = saved.issuers;
      this.receiptRows = saved.receipts;
      throw error;
    }
  }

  private request(id: string): CompletedRequest {
    return {
      id,
      ...(this.requestInfo.get(id) ?? {
        title: "Serviço do app",
        clientName: "Cliente",
        completedAt: new Date(this.clock),
      }),
    };
  }

  private own(userId: string) {
    return [...this.entries.values()].filter((e) => e.userId === userId);
  }

  private tx(): FinanceTx {
    const now = () => new Date(this.clock);
    return {
      now: async () => now(),
      provider: async (userId) =>
        [...this.auth.users.values()].some(
          (r) => r.user.id === userId && r.active && r.user.profiles.provider,
        ),
      operation: async (userId, key) => {
        const r = this.revisionRows.find(
          (x) => x.userId === userId && x.idempotencyKey === key,
        );
        return r ? { entryId: r.entryId, action: r.action, payloadHash: r.payloadHash } : null;
      },
      find: async (userId, id) => {
        const e = this.entries.get(id);
        return e && e.userId === userId ? { ...e } : null;
      },
      activeByRequest: async (userId, requestId) => {
        const e = this.own(userId).find(
          (x) => x.requestId === requestId && x.kind === "INCOME" && !x.deletedAt,
        );
        return e ? { ...e } : null;
      },
      requestEntries: async (userId, requestId, take) =>
        this.own(userId)
          .filter((e) => e.requestId === requestId && !e.deletedAt)
          .sort(
            (a, b) =>
              a.occurredOn.localeCompare(b.occurredOn) ||
              a.createdAt.getTime() - b.createdAt.getTime() ||
              a.id.localeCompare(b.id),
          )
          .slice(0, take)
          .map((e) => ({ ...e })),
      completedRequest: async (userId, requestId) =>
        this.completed.get(requestId) === userId,
      completedRequests: async (userId, take) =>
        [...this.completed]
          .filter(([, owner]) => owner === userId)
          .map(([id]) => this.request(id))
          .sort((a, b) => b.completedAt.getTime() - a.completedAt.getTime() || b.id.localeCompare(a.id))
          .slice(0, take),
      requestsByIds: async (userId, ids) =>
        ids.filter((id) => this.completed.get(id) === userId).map((id) => this.request(id)),
      jobByKey: async (userId, key) => {
        const job = [...this.jobRows.values()].find(
          (j) => j.userId === userId && j.idempotencyKey === key,
        );
        return job ? { ...job } : null;
      },
      findJob: async (userId, id) => {
        const job = this.jobRows.get(id);
        return job && job.userId === userId ? { ...job } : null;
      },
      insertJob: async (userId, data) => {
        if ([...this.jobRows.values()].some((j) => j.userId === userId && j.idempotencyKey === data.idempotencyKey))
          throw unique();
        // FinanceJob_name_check.
        if (!data.name || /[\r\n]/.test(data.name) || data.name.length > 80)
          throw new Error("CHECK constraint violated");
        const job: JobRecord = { ...data, id: randomUUID(), userId, createdAt: now() };
        this.jobRows.set(job.id, job);
        return { ...job };
      },
      jobs: async (userId, take) =>
        [...this.jobRows.values()]
          .filter((j) => j.userId === userId)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id))
          .slice(0, take)
          .map((j) => ({ ...j })),
      clientByKey: async (userId, key) => {
        const c = [...this.clientRows.values()].find(
          (x) => x.userId === userId && x.idempotencyKey === key,
        );
        return c ? { ...c } : null;
      },
      findClient: async (userId, id) => {
        const c = this.clientRows.get(id);
        return c && c.userId === userId ? { ...c } : null;
      },
      clientByDocument: async (userId, document) => {
        const c = [...this.clientRows.values()].find(
          (x) => x.userId === userId && x.document === document,
        );
        return c ? { ...c } : null;
      },
      insertClient: async (userId, data) => {
        if ([...this.clientRows.values()].some((c) => c.userId === userId && c.idempotencyKey === data.idempotencyKey))
          throw unique();
        checkClient(data);
        const at = now();
        const c: ClientRecord = { ...data, id: randomUUID(), userId, version: 1, createdAt: at, updatedAt: at };
        this.clientRows.set(c.id, c);
        return { ...c };
      },
      updateClient: async (userId, id, expectedVersion, patch) => {
        const c = this.clientRows.get(id);
        if (!c || c.userId !== userId || c.version !== expectedVersion) return null;
        const next = { ...c, ...patch, version: c.version + 1, updatedAt: now() };
        checkClient(next);
        this.clientRows.set(id, next);
        return { ...next };
      },
      clients: async (userId, take) =>
        [...this.clientRows.values()]
          .filter((c) => c.userId === userId)
          .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.createdAt.getTime() - b.createdAt.getTime()))
          .slice(0, take)
          .map((c) => ({ ...c })),
      jobEntries: async (userId, jobId, take) =>
        this.own(userId)
          .filter((e) => e.jobId === jobId && !e.deletedAt)
          .sort(
            (a, b) =>
              a.occurredOn.localeCompare(b.occurredOn) ||
              a.createdAt.getTime() - b.createdAt.getTime() ||
              a.id.localeCompare(b.id),
          )
          .slice(0, take)
          .map((e) => ({ ...e })),
      jobClients: async (userId, take) => {
        const latest = new Map<string, EntryRecord>();
        for (const e of this.own(userId)) {
          if (e.deletedAt || e.kind !== "INCOME" || !e.jobId || !(e.clientName || e.clientId)) continue;
          const seen = latest.get(e.jobId);
          if (
            !seen ||
            e.occurredOn > seen.occurredOn ||
            (e.occurredOn === seen.occurredOn &&
              (e.createdAt.getTime() > seen.createdAt.getTime() ||
                (e.createdAt.getTime() === seen.createdAt.getTime() && e.id > seen.id)))
          )
            latest.set(e.jobId, e);
        }
        return [...latest.values()]
          .map((e) => {
            const c = e.clientId ? this.clientRows.get(e.clientId) : undefined;
            return { jobId: e.jobId!, clientName: (c && c.userId === userId ? c.name : e.clientName) ?? "" };
          })
          .filter((row) => row.clientName)
          .sort((a, b) => a.jobId.localeCompare(b.jobId))
          .slice(0, take);
      },
      linkTotals: async (userId, take) => {
        const groups = new Map<string, EntryRecord[]>();
        for (const e of this.own(userId))
          if (!e.deletedAt && (e.requestId || e.jobId)) {
            const key = `${e.requestId ?? ""}|${e.jobId ?? ""}`;
            groups.set(key, [...(groups.get(key) ?? []), e]);
          }
        const sum = (rows: EntryRecord[]) => {
          const value = Number(rows.reduce((total, e) => total + BigInt(e.amountCents), 0n));
          if (!Number.isSafeInteger(value)) throw new RangeError("unsafe");
          return value;
        };
        return [...groups.values()]
          .map((rows) => ({
            requestId: rows[0].requestId,
            jobId: rows[0].jobId,
            incomeCents: sum(rows.filter((e) => e.kind === "INCOME")),
            expenseCents: sum(rows.filter((e) => e.kind === "EXPENSE")),
            entries: rows.length,
            pending: rows.filter((e) => e.status === "PENDING").length,
            lastOn: rows.map((e) => e.occurredOn).sort().at(-1)!,
            createdAt: new Date(Math.min(...rows.map((e) => e.createdAt.getTime()))),
          }))
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .slice(0, take);
      },
      insert: async (userId, entry) => {
        checkRow(entry);
        // FinanceEntry_link_check and the FinanceEntry_JobOwner trigger.
        if (entry.requestId && entry.jobId) throw new Error("CHECK constraint violated");
        if (entry.jobId && this.jobRows.get(entry.jobId)?.userId !== userId)
          throw new Error("An outside service must belong to the same provider.");
        // FinanceEntry_ClientOwner trigger.
        if (entry.clientId && this.clientRows.get(entry.clientId)?.userId !== userId)
          throw new Error("A client must belong to the same provider.");
        if (
          entry.requestId &&
          entry.kind === "INCOME" &&
          [...this.entries.values()].some(
            (x) => x.requestId === entry.requestId && x.kind === "INCOME" && !x.deletedAt,
          )
        )
          throw unique();
        const at = now();
        const row: EntryRecord = {
          ...entry,
          id: randomUUID(),
          userId,
          deletedAt: null,
          version: 1,
          createdAt: at,
          updatedAt: at,
        };
        this.entries.set(row.id, row);
        return { ...row };
      },
      update: async (userId, id, expectedVersion, patch) => {
        const e = this.entries.get(id);
        if (!e || e.userId !== userId || e.version !== expectedVersion) return null;
        const next = { ...e, ...patch, version: e.version + 1, updatedAt: now() };
        checkRow(next);
        // FinanceEntry_ReceiptLock trigger.
        if (
          this.receiptRows.some((r) => r.entryId === id && !r.canceledAt) &&
          (next.deletedAt || RECEIPT_LOCKED.some((field) => (next[field] ?? null) !== (e[field] ?? null)))
        )
          throw new Error("An income with an active receipt keeps what the receipt says.");
        if (next.clientId && this.clientRows.get(next.clientId)?.userId !== userId)
          throw new Error("A client must belong to the same provider.");
        if (
          next.requestId &&
          next.kind === "INCOME" &&
          !next.deletedAt &&
          [...this.entries.values()].some(
            (x) =>
              x.id !== id && x.requestId === next.requestId && x.kind === "INCOME" && !x.deletedAt,
          )
        )
          throw unique();
        this.entries.set(id, next);
        return { ...next };
      },
      append: async (revision) => {
        if (this.failNextAppend) {
          this.failNextAppend = false;
          throw new Error("simulated database failure");
        }
        if (
          this.revisionRows.some(
            (r) =>
              (r.userId === revision.userId && r.idempotencyKey === revision.idempotencyKey) ||
              (r.entryId === revision.entryId && r.version === revision.version),
          )
        )
          throw unique();
        const entry = this.entries.get(revision.entryId);
        // FinanceRevision_Consistent trigger.
        if (!entry || entry.userId !== revision.userId || entry.version !== revision.version)
          throw new Error("Revision does not match its entry");
        this.revisionRows.push({ ...revision, createdAt: now() });
      },
      revisions: async (userId, entryId) =>
        this.revisionRows
          .filter((r) => r.userId === userId && r.entryId === entryId)
          .sort((a, b) => a.version - b.version)
          .map((r) => ({ ...r })),
      list: async (userId, range, skip, take) =>
        this.own(userId)
          .filter((e) => !e.deletedAt && e.occurredOn >= range.start && e.occurredOn < range.end)
          .sort(
            (a, b) =>
              b.occurredOn.localeCompare(a.occurredOn) ||
              b.createdAt.getTime() - a.createdAt.getTime() ||
              b.id.localeCompare(a.id),
          )
          .slice(skip, skip + take)
          .map((e) => ({ ...e })),
      open: async (userId, kind, take) =>
        this.own(userId)
          .filter((e) => !e.deletedAt && e.kind === kind && e.status === "PENDING")
          .sort(
            (a, b) =>
              a.dueOn!.localeCompare(b.dueOn!) || a.createdAt.getTime() - b.createdAt.getTime(),
          )
          .slice(0, take)
          .map((e) => ({ ...e })),
      trash: async (userId, take) => {
        const limit = now().getTime() - FINANCE_TRASH_DAYS * DAY;
        return this.own(userId)
          .filter((e) => e.deletedAt && e.deletedAt.getTime() > limit)
          .sort((a, b) => b.deletedAt!.getTime() - a.deletedAt!.getTime())
          .slice(0, take)
          .map((e) => ({ ...e }));
      },
      totals: async (userId, q) => {
        const active = this.own(userId).filter((e) => !e.deletedAt);
        const sum = (rows: EntryRecord[]) =>
          rows.reduce((total, e) => total + BigInt(e.amountCents), 0n);
        const received = (r: { start: string; end: string }) =>
          active.filter(
            (e) =>
              e.kind === "INCOME" &&
              e.status === "RECEIVED" &&
              e.receivedOn! >= r.start &&
              e.receivedOn! < r.end,
          );
        const spent = (r: { start: string; end: string }) =>
          active.filter(
            (e) =>
              e.kind === "EXPENSE" &&
              e.status === "PAID" &&
              e.paidOn! >= r.start &&
              e.paidOn! < r.end,
          );
        const pending = active.filter((e) => e.kind === "INCOME" && e.status === "PENDING");
        const overdue = pending.filter((e) => e.dueOn! < q.today);
        const payable = active.filter((e) => e.kind === "EXPENSE" && e.status === "PENDING");
        const overduePayable = payable.filter((e) => e.dueOn! < q.today);
        const n = (v: bigint) => {
          const value = Number(v);
          if (!Number.isSafeInteger(value)) throw new RangeError("unsafe");
          return value;
        };
        return {
          receivedCents: n(sum(received(q.month))),
          expenseCents: n(sum(spent(q.month))),
          previousReceivedCents: n(sum(received(q.previous))),
          previousExpenseCents: n(sum(spent(q.previous))),
          yearReceivedCents: n(sum(received(q.year))),
          yearExpenseCents: n(sum(spent(q.year))),
          pendingCents: n(sum(pending)),
          pendingCount: pending.length,
          overdueCents: n(sum(overdue)),
          overdueCount: overdue.length,
          payableCents: n(sum(payable)),
          payableCount: payable.length,
          overduePayableCents: n(sum(overduePayable)),
          overduePayableCount: overduePayable.length,
        };
      },
      expensesByCategory: async (userId, range) => {
        const totals = new Map<string, number>();
        for (const e of this.own(userId))
          if (
            !e.deletedAt &&
            e.kind === "EXPENSE" &&
            e.status === "PAID" &&
            e.paidOn! >= range.start &&
            e.paidOn! < range.end
          )
            totals.set(e.category, (totals.get(e.category) ?? 0) + e.amountCents);
        return [...totals]
          .map(([category, cents]) => ({ category: category as EntryRecord["category"], cents }))
          .sort((a, b) => b.cents - a.cents || a.category.localeCompare(b.category));
      },
      purgeExpired: async (userId) => {
        const limit = now().getTime() - FINANCE_TRASH_DAYS * DAY;
        const expired = new Set(
          this.own(userId)
            .filter((e) => e.deletedAt && e.deletedAt.getTime() <= limit)
            .map((e) => e.id),
        );
        // FinanceReceipt_PurgeGuard: only canceled receipts go with the income.
        if (this.receiptRows.some((r) => expired.has(r.entryId) && !r.canceledAt))
          throw new Error("Receipts are only purged canceled.");
        this.receiptRows = this.receiptRows.filter((r) => !expired.has(r.entryId));
        this.revisionRows = this.revisionRows.filter((r) => !expired.has(r.entryId));
        for (const id of expired) this.entries.delete(id);
      },
      issuer: async (userId) => {
        const row = this.issuerRows.get(userId);
        return row ? { ...row } : null;
      },
      issuerSuggestion: async (userId) =>
        this.issuerHints.get(userId) ?? { name: null, city: null, state: null },
      insertIssuer: async (userId, data) => {
        if (this.issuerRows.has(userId)) throw unique();
        checkIssuer(data);
        const at = now();
        const row: IssuerRecord = { ...data, userId, version: 1, createdAt: at, updatedAt: at };
        this.issuerRows.set(userId, row);
        return { ...row };
      },
      updateIssuer: async (userId, expectedVersion, data) => {
        const row = this.issuerRows.get(userId);
        if (!row || row.version !== expectedVersion) return null;
        checkIssuer(data);
        const next = { ...row, ...data, version: row.version + 1, updatedAt: now() };
        this.issuerRows.set(userId, next);
        return { ...next };
      },
      receiptByKey: async (userId, key) => {
        const r = this.receiptRows.find((x) => x.userId === userId && x.idempotencyKey === key);
        return r ? { ...r } : null;
      },
      findReceipt: async (userId, id) => {
        const r = this.receiptRows.find((x) => x.id === id && x.userId === userId);
        return r ? { ...r } : null;
      },
      entryReceipts: async (userId, entryId) =>
        this.receiptRows
          .filter((r) => r.userId === userId && r.entryId === entryId)
          .sort((a, b) => b.number - a.number)
          .map((r) => ({ ...r })),
      activeReceipts: async (userId, entryIds) =>
        this.receiptRows
          .filter((r) => r.userId === userId && entryIds.includes(r.entryId) && !r.canceledAt)
          .sort((a, b) => a.number - b.number)
          .map((r) => ({ ...r })),
      nextReceiptNumber: async (userId) =>
        Math.max(0, ...this.receiptRows.filter((r) => r.userId === userId).map((r) => r.number)) + 1,
      insertReceipt: async (userId, data) => {
        // Unique (userId, number), (userId, idempotencyKey), (code) and one active per entry.
        if (
          this.receiptRows.some(
            (r) =>
              (r.userId === userId && (r.number === data.number || r.idempotencyKey === data.idempotencyKey)) ||
              r.code === data.code ||
              (r.entryId === data.entryId && !r.canceledAt),
          )
        )
          throw unique();
        if (!/^[0-9A-Z]{10}$/.test(data.code) || data.number < 1) throw new Error("CHECK constraint violated");
        // FinanceReceipt_Consistent trigger.
        const e = this.entries.get(data.entryId);
        if (
          !e ||
          e.userId !== userId ||
          e.kind !== "INCOME" ||
          e.status !== "RECEIVED" ||
          e.deletedAt ||
          e.amountCents !== data.amountCents ||
          e.receivedOn !== data.paidOn
        )
          throw new Error("A receipt is issued only for a received income with its amount and date.");
        const row: ReceiptRecord = {
          ...data,
          id: randomUUID(),
          userId,
          issuedAt: now(),
          canceledAt: null,
          cancelReason: null,
        };
        this.receiptRows.push(row);
        return { ...row };
      },
      cancelReceipt: async (userId, id, at, reason) => {
        const r = this.receiptRows.find((x) => x.id === id && x.userId === userId);
        // FinanceReceipt_Immutable: canceled once.
        if (!r || r.canceledAt) return null;
        r.canceledAt = at;
        r.cancelReason = reason;
        return { ...r };
      },
    };
  }
}

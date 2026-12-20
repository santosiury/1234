import type {
  FinanceAction,
  FinanceCategory,
  FinanceIssuerInput,
  FinanceKind,
  FinancePaymentMethod,
  FinanceStatus,
} from "@omini/shared";

/** One ledger entry as the service sees it: calendar dates as "YYYY-MM-DD". */
export type EntryRecord = {
  id: string;
  userId: string;
  kind: FinanceKind;
  amountCents: number;
  occurredOn: string;
  description: string;
  category: FinanceCategory;
  paymentMethod: FinancePaymentMethod | null;
  clientName: string | null;
  supplierName: string | null;
  status: FinanceStatus;
  dueOn: string | null;
  receivedOn: string | null;
  paidOn: string | null;
  requestId: string | null;
  jobId: string | null;
  /** Incomes only: a registered client (editable). */
  clientId: string | null;
  groupId: string | null;
  installment: number | null;
  installments: number | null;
  deletedAt: Date | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
};

/** The editable financial content of an entry. */
export type EntryContent = Pick<
  EntryRecord,
  | "amountCents"
  | "occurredOn"
  | "description"
  | "category"
  | "paymentMethod"
  | "clientName"
  | "clientId"
  | "supplierName"
  | "status"
  | "dueOn"
  | "receivedOn"
  | "paidOn"
>;

export type NewEntry = EntryContent &
  Pick<EntryRecord, "kind" | "requestId" | "jobId" | "groupId" | "installment" | "installments">;

export type EntryPatch = Partial<EntryContent> & {
  deletedAt?: Date | null;
};

export type RevisionRecord = EntryContent & {
  entryId: string;
  userId: string;
  action: FinanceAction;
  version: number;
  idempotencyKey: string;
  payloadHash: string;
  createdAt: Date;
};

export type NewRevision = Omit<RevisionRecord, "createdAt">;

export type DateRange = { start: string; end: string };

/** A service the provider did outside the app. */
export type JobRecord = {
  id: string;
  userId: string;
  name: string;
  idempotencyKey: string;
  payloadHash: string;
  createdAt: Date;
};

/** Who an outside service was for, taken from its incomes. */
export type JobClient = { jobId: string; clientName: string };

/** A client the provider registered: name and optional CPF/CNPJ, never a phone. */
export type ClientRecord = {
  id: string;
  userId: string;
  name: string;
  document: string | null;
  idempotencyKey: string;
  payloadHash: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
};

/** "Dados do recibo" of a provider (one row per provider). */
export type IssuerRecord = FinanceIssuerInput & {
  userId: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
};

/** A receipt as stored: a copy of what it says; only canceledAt/cancelReason ever change. */
export type ReceiptRecord = {
  id: string;
  userId: string;
  entryId: string;
  number: number;
  code: string;
  amountCents: number;
  paidOn: string;
  description: string;
  payerName: string;
  payerDocument: string | null;
  paymentMethod: FinancePaymentMethod | null;
  issuerName: string;
  issuerDocument: string | null;
  city: string;
  state: string;
  issuedAt: Date;
  canceledAt: Date | null;
  cancelReason: string | null;
  idempotencyKey: string;
  payloadHash: string;
};

export type NewReceipt = Omit<ReceiptRecord, "id" | "userId" | "issuedAt" | "canceledAt" | "cancelReason">;

/** What the app already knows to fill "Dados do recibo" the first time. */
export type IssuerSuggestion = { name: string | null; city: string | null; state: string | null };

/** Active entries grouped by what they are linked to (request or outside service). */
export type LinkTotals = {
  requestId: string | null;
  jobId: string | null;
  incomeCents: number;
  expenseCents: number;
  entries: number;
  pending: number;
  lastOn: string;
  /** When its first active entry was registered: the service entered Serviços then. */
  createdAt: Date;
};

/** A completed request of this provider, as the finance screens show it. */
export type CompletedRequest = {
  id: string;
  title: string;
  clientName: string;
  completedAt: Date;
};

export type TotalsQuery = {
  month: DateRange;
  previous: DateRange;
  year: DateRange;
  today: string;
};

/** Sums in centavos, computed in SQL Server as BIGINT. */
export type Totals = {
  receivedCents: number;
  expenseCents: number;
  previousReceivedCents: number;
  previousExpenseCents: number;
  yearReceivedCents: number;
  yearExpenseCents: number;
  pendingCents: number;
  pendingCount: number;
  overdueCents: number;
  overdueCount: number;
  payableCents: number;
  payableCount: number;
  overduePayableCents: number;
  overduePayableCount: number;
};

/**
 * Every method is scoped by the owner: an entry of another account is simply
 * not found. Writes return null when the expected version did not match.
 */
export interface FinanceTx {
  /** Database clock (UTC). */
  now(): Promise<Date>;
  /** Active, non-deleted account with an active provider profile. */
  provider(userId: string): Promise<boolean>;
  /** The revision written with this idempotency key, if any. */
  operation(
    userId: string,
    key: string,
  ): Promise<Pick<RevisionRecord, "entryId" | "action" | "payloadHash"> | null>;
  find(userId: string, id: string): Promise<EntryRecord | null>;
  /** The active income linked to the request (at most one). */
  activeByRequest(userId: string, requestId: string): Promise<EntryRecord | null>;
  /** Active entries (income and expenses) linked to the request, oldest first. */
  requestEntries(userId: string, requestId: string, take: number): Promise<EntryRecord[]>;
  /** True when the request belongs to this provider and is COMPLETED. */
  completedRequest(userId: string, requestId: string): Promise<boolean>;
  /** This provider's completed requests, most recently completed first. */
  completedRequests(userId: string, take: number): Promise<CompletedRequest[]>;
  /** Completed requests of this provider among the given ids. */
  requestsByIds(userId: string, ids: string[]): Promise<CompletedRequest[]>;
  /** The outside service created with this idempotency key, if any. */
  jobByKey(userId: string, key: string): Promise<JobRecord | null>;
  findJob(userId: string, id: string): Promise<JobRecord | null>;
  insertJob(
    userId: string,
    job: Pick<JobRecord, "name" | "idempotencyKey" | "payloadHash">,
  ): Promise<JobRecord>;
  /** Outside services, newest first. */
  jobs(userId: string, take: number): Promise<JobRecord[]>;
  /** Active entries linked to the outside service, oldest first. */
  jobEntries(userId: string, jobId: string, take: number): Promise<EntryRecord[]>;
  /**
   * Per outside service, the client of its latest active income that names
   * one (a registered client by its current name, otherwise the typed name).
   */
  jobClients(userId: string, take: number): Promise<JobClient[]>;
  /** The client created with this idempotency key, if any. */
  clientByKey(userId: string, key: string): Promise<ClientRecord | null>;
  findClient(userId: string, id: string): Promise<ClientRecord | null>;
  /** This provider's client with this CPF/CNPJ, if any. */
  clientByDocument(userId: string, document: string): Promise<ClientRecord | null>;
  insertClient(
    userId: string,
    client: Pick<ClientRecord, "name" | "document" | "idempotencyKey" | "payloadHash">,
  ): Promise<ClientRecord>;
  /** Null when the expected version did not match. */
  updateClient(
    userId: string,
    id: string,
    expectedVersion: number,
    patch: Pick<ClientRecord, "name" | "document">,
  ): Promise<ClientRecord | null>;
  /** Clients by name (A–Z). */
  clients(userId: string, take: number): Promise<ClientRecord[]>;
  /** Sums of active linked entries per request / outside service (BIGINT). */
  linkTotals(userId: string, take: number): Promise<LinkTotals[]>;
  insert(userId: string, entry: NewEntry): Promise<EntryRecord>;
  update(
    userId: string,
    id: string,
    expectedVersion: number,
    patch: EntryPatch,
  ): Promise<EntryRecord | null>;
  append(revision: NewRevision): Promise<void>;
  revisions(userId: string, entryId: string): Promise<RevisionRecord[]>;
  /** Active entries whose occurredOn is in the range, newest first. */
  list(
    userId: string,
    range: DateRange,
    skip: number,
    take: number,
  ): Promise<EntryRecord[]>;
  /** Active PENDING entries of one kind, earliest due date first. */
  open(userId: string, kind: FinanceKind, take: number): Promise<EntryRecord[]>;
  /** Entries trashed less than FINANCE_TRASH_DAYS ago, newest first. */
  trash(userId: string, take: number): Promise<EntryRecord[]>;
  totals(userId: string, query: TotalsQuery): Promise<Totals>;
  expensesByCategory(
    userId: string,
    range: DateRange,
  ): Promise<{ category: FinanceCategory; cents: number }[]>;
  /** Physically removes entries (their canceled receipts and revisions first) trashed over 30 days ago. */
  purgeExpired(userId: string): Promise<void>;
  /** "Dados do recibo", or null before the provider fills them. */
  issuer(userId: string): Promise<IssuerRecord | null>;
  /** Professional name and the first city served, to fill the form. */
  issuerSuggestion(userId: string): Promise<IssuerSuggestion>;
  insertIssuer(userId: string, data: FinanceIssuerInput): Promise<IssuerRecord>;
  /** Null when the expected version did not match. */
  updateIssuer(userId: string, expectedVersion: number, data: FinanceIssuerInput): Promise<IssuerRecord | null>;
  /** The receipt issued with this idempotency key, if any. */
  receiptByKey(userId: string, key: string): Promise<ReceiptRecord | null>;
  findReceipt(userId: string, id: string): Promise<ReceiptRecord | null>;
  /** Every receipt of the entry, newest first. */
  entryReceipts(userId: string, entryId: string): Promise<ReceiptRecord[]>;
  /** The active (not canceled) receipts of these entries. */
  activeReceipts(userId: string, entryIds: string[]): Promise<ReceiptRecord[]>;
  /** The next receipt number of the provider; locks the range until commit. */
  nextReceiptNumber(userId: string): Promise<number>;
  insertReceipt(userId: string, receipt: NewReceipt): Promise<ReceiptRecord>;
  /** Cancels an active receipt; null when not found or already canceled. */
  cancelReceipt(userId: string, id: string, at: Date, reason: string | null): Promise<ReceiptRecord | null>;
}

export abstract class FinanceRepository {
  abstract transaction<T>(run: (tx: FinanceTx) => Promise<T>): Promise<T>;
}

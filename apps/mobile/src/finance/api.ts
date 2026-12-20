import {
  FINANCE_ACTIONS,
  FINANCE_BATCH_MAX,
  FINANCE_CANCEL_REASON_MAX,
  FINANCE_CATEGORIES,
  FINANCE_CITY_MAX,
  FINANCE_CLIENT_NAME_MAX,
  FINANCE_CLIENTS_MAX,
  FINANCE_DESCRIPTION_MAX,
  FINANCE_INSTALLMENTS_MAX,
  FINANCE_INSTALLMENTS_MIN,
  FINANCE_ISSUER_NAME_MAX,
  FINANCE_JOB_NAME_MAX,
  FINANCE_KINDS,
  FINANCE_PAYMENT_METHODS,
  FINANCE_RECEIVE_MANY_MAX,
  FINANCE_STATUSES,
  FINANCE_SUPPLIER_NAME_MAX,
  isCalendarDate,
  isFinanceAmount,
  isFinanceMonth,
  isValidCnpj,
  isValidCpf,
  type FinanceBatchResult,
  type FinanceCategory,
  type FinanceClient,
  type FinanceEntry,
  type FinanceEntryDetail,
  type FinanceEntryInput,
  type FinanceIssuer,
  type FinanceIssuerInput,
  type FinanceIssuerView,
  type FinanceJob,
  type FinanceJobLedger,
  type FinanceKind,
  type FinanceLinkableRequest,
  type FinancePage,
  type FinanceReceipt,
  type FinanceReceiptRef,
  type FinanceReceiveManyResult,
  type FinanceRequestLedger,
  type FinanceRevision,
  type FinanceServiceSummary,
  type FinanceSummary,
} from "@omini/shared";
import { MarketplaceHttp } from "../marketplace/api";
import { AuthFailure } from "../auth/api";
import type { SessionManager } from "../auth/session-manager";

const http = new MarketplaceHttp(undefined, "finance");

/** What each API code means to the person using the app. */
const messages: Record<string, string> = {
  NOT_FOUND:
    "O controle financeiro ainda não está disponível. Tente novamente mais tarde.",
  FINANCE_NOT_FOUND:
    "Este lançamento não existe mais. Volte para a lista e atualize.",
  VERSION_CONFLICT:
    "Este lançamento foi alterado em outro aparelho. Atualize para ver a versão mais recente.",
  IDEMPOTENCY_KEY_REUSED:
    "Não foi possível confirmar o envio anterior. Toque em Salvar de novo.",
  REQUEST_NOT_ELIGIBLE:
    "Só é possível registrar valor de uma solicitação sua já concluída.",
  REQUEST_ALREADY_REGISTERED: "Esta solicitação já tem um valor registrado.",
  JOB_NOT_FOUND: "Este serviço de fora do app não foi encontrado. Escolha outro.",
  CLIENT_NOT_FOUND: "Este cliente não foi encontrado. Escolha outro.",
  RECEIPT_NOT_FOUND: "Este recibo não foi encontrado. Volte e atualize.",
  ENTRY_DELETED: "Este lançamento está na lixeira. Restaure antes de alterar.",
  NOT_PENDING: "Este valor já foi marcado como recebido.",
  NOT_PAYABLE: "Este gasto já foi marcado como pago.",
  ENTRY_NOT_DELETED: "Este lançamento já foi restaurado.",
  VALIDATION_ERROR: "Confira os campos destacados.",
  PROVIDER_REQUIRED:
    "O controle financeiro é exclusivo do perfil profissional. Ative-o em Minha conta.",
  CONCURRENT_UPDATE: "Outra alteração estava em andamento. Tente novamente.",
  FINANCE_UNAVAILABLE:
    "O controle financeiro está temporariamente indisponível. Tente novamente.",
  TOO_MANY_ATTEMPTS: "Muitas operações seguidas. Aguarde um minuto.",
};

const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const uuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
const instant = (v: unknown) =>
  typeof v === "string" && Number.isFinite(Date.parse(v));
const one = <T extends string>(list: readonly T[], v: unknown): v is T =>
  list.some((item) => item === v);
const optionalDate = (v: unknown) => v === null || isCalendarDate(v);
const text = (v: unknown, max: number) =>
  typeof v === "string" && v.length > 0 && v.length <= max;
const total = (v: unknown) => Number.isSafeInteger(v);
const count = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0;
/** "Parcela i de n": all three set together, or none. */
const installment = (i: unknown, n: unknown, group: unknown) =>
  (i === null && n === null && group === null) ||
  (Number.isInteger(n) &&
    Number(n) >= FINANCE_INSTALLMENTS_MIN &&
    Number(n) <= FINANCE_INSTALLMENTS_MAX &&
    Number.isInteger(i) &&
    Number(i) >= 1 &&
    Number(i) <= Number(n) &&
    group !== null);

export function isFinanceEntry(v: unknown): v is FinanceEntry {
  if (!object(v) || !one(FINANCE_KINDS, v.kind)) return false;
  const kind = v.kind as FinanceKind;
  return (
    uuid(v.id) &&
    isFinanceAmount(v.amountCents) &&
    isCalendarDate(v.occurredOn) &&
    text(v.description, FINANCE_DESCRIPTION_MAX) &&
    one(FINANCE_CATEGORIES[kind] as readonly FinanceCategory[], v.category) &&
    (v.paymentMethod === null || one(FINANCE_PAYMENT_METHODS, v.paymentMethod)) &&
    (v.clientName === null || text(v.clientName, FINANCE_CLIENT_NAME_MAX)) &&
    // "Onde comprou?": expenses only; older API answers have no such field.
    (v.supplierName === undefined ||
      v.supplierName === null ||
      (kind === "EXPENSE" && text(v.supplierName, FINANCE_SUPPLIER_NAME_MAX))) &&
    one(FINANCE_STATUSES, v.status) &&
    (kind === "EXPENSE" ? v.status !== "RECEIVED" : v.status !== "PAID") &&
    optionalDate(v.dueOn) &&
    optionalDate(v.receivedOn) &&
    optionalDate(v.paidOn) &&
    (v.requestId === null || uuid(v.requestId)) &&
    // Older API answers have no jobId: treat it as not linked.
    (v.jobId === undefined || v.jobId === null || uuid(v.jobId)) &&
    // Registered client: incomes only; older API answers have no such field.
    (v.clientId === undefined || v.clientId === null || (kind === "INCOME" && uuid(v.clientId))) &&
    !(v.requestId && v.jobId) &&
    (v.groupId === null || uuid(v.groupId)) &&
    installment(v.installment, v.installments, v.groupId) &&
    Number.isSafeInteger(v.version) &&
    Number(v.version) > 0 &&
    (v.deletedAt === null || instant(v.deletedAt)) &&
    instant(v.createdAt) &&
    instant(v.updatedAt)
  );
}
function revision(v: unknown): v is FinanceRevision {
  return (
    object(v) &&
    one(FINANCE_ACTIONS, v.action) &&
    Number.isSafeInteger(v.version) &&
    isFinanceAmount(v.amountCents) &&
    one(FINANCE_STATUSES, v.status) &&
    instant(v.createdAt)
  );
}
export function isFinanceDetail(v: unknown): v is FinanceEntryDetail {
  if (!isFinanceEntry(v)) return false;
  const list: unknown = (v as { revisions?: unknown }).revisions;
  // Older API answers have no receipts: treat as none.
  const receipts: unknown = (v as { receipts?: unknown }).receipts;
  return (
    Array.isArray(list) &&
    list.length <= 1000 &&
    list.every(revision) &&
    (receipts === undefined ||
      (Array.isArray(receipts) &&
        receipts.length <= 1000 &&
        receipts.every((r) => isFinanceReceipt(r) && r.entryId === v.id) &&
        receipts.filter((r) => !(r as FinanceReceipt).canceledAt).length <= 1))
  );
}
const document = (v: unknown) =>
  v === null || (typeof v === "string" && (isValidCpf(v) || isValidCnpj(v)));
const UF = /^[A-Z]{2}$/;
const CODE = /^[0-9A-Z]{10}$/;
/** A receipt as issued (a copy of what it says). */
export const isFinanceReceipt = (v: unknown): v is FinanceReceipt =>
  object(v) &&
  uuid(v.id) &&
  uuid(v.entryId) &&
  Number.isSafeInteger(v.number) &&
  Number(v.number) >= 1 &&
  typeof v.code === "string" &&
  CODE.test(v.code) &&
  isFinanceAmount(v.amountCents) &&
  isCalendarDate(v.paidOn) &&
  text(v.description, FINANCE_DESCRIPTION_MAX) &&
  text(v.payerName, FINANCE_CLIENT_NAME_MAX) &&
  document(v.payerDocument) &&
  (v.paymentMethod === null || one(FINANCE_PAYMENT_METHODS, v.paymentMethod)) &&
  text(v.issuerName, FINANCE_ISSUER_NAME_MAX) &&
  document(v.issuerDocument) &&
  text(v.city, FINANCE_CITY_MAX) &&
  typeof v.state === "string" &&
  UF.test(v.state) &&
  instant(v.issuedAt) &&
  (v.canceledAt === null || instant(v.canceledAt)) &&
  (v.cancelReason === null || (v.canceledAt !== null && text(v.cancelReason, FINANCE_CANCEL_REASON_MAX)));
const receiptRefs = (v: unknown): v is FinanceReceiptRef[] =>
  Array.isArray(v) &&
  v.length <= 200 &&
  v.every((r) => object(r) && uuid(r.id) && uuid(r.entryId) && Number.isSafeInteger(r.number) && Number(r.number) >= 1);
export const isFinanceIssuer = (v: unknown): v is FinanceIssuer =>
  object(v) &&
  text(v.name, FINANCE_ISSUER_NAME_MAX) &&
  document(v.document) &&
  text(v.city, FINANCE_CITY_MAX) &&
  typeof v.state === "string" &&
  UF.test(v.state) &&
  Number.isSafeInteger(v.version) &&
  Number(v.version) > 0 &&
  instant(v.updatedAt);
const maybeText = (v: unknown, max: number) => v === null || (typeof v === "string" && v.length <= max);
const isIssuerView = (v: unknown): v is FinanceIssuerView =>
  object(v) &&
  (v.issuer === null || isFinanceIssuer(v.issuer)) &&
  object(v.suggestion) &&
  maybeText(v.suggestion.name, 200) &&
  maybeText(v.suggestion.city, FINANCE_CITY_MAX) &&
  maybeText(v.suggestion.state, 2);
const entries = (v: unknown): v is FinanceEntry[] =>
  Array.isArray(v) && v.length <= 200 && v.every(isFinanceEntry);
const batch = (v: unknown): v is FinanceBatchResult =>
  object(v) &&
  Array.isArray(v.items) &&
  v.items.length >= 1 &&
  v.items.length <= Math.max(FINANCE_BATCH_MAX, FINANCE_INSTALLMENTS_MAX) &&
  v.items.every(isFinanceEntry);
export const isRequestLedger = (v: unknown): v is FinanceRequestLedger =>
  object(v) &&
  (v.income === null || (isFinanceEntry(v.income) && v.income.kind === "INCOME")) &&
  entries(v.expenses) &&
  v.expenses.every((e) => e.kind === "EXPENSE") &&
  (v.receipts === undefined || receiptRefs(v.receipts));
export const isFinanceJob = (v: unknown): v is FinanceJob =>
  object(v) &&
  uuid(v.id) &&
  text(v.name, FINANCE_JOB_NAME_MAX) &&
  instant(v.createdAt) &&
  (v.clientName === null || text(v.clientName, FINANCE_CLIENT_NAME_MAX));
const jobs = (v: unknown): v is FinanceJob[] =>
  Array.isArray(v) && v.length <= 200 && v.every(isFinanceJob);
export const isJobLedger = (v: unknown): v is FinanceJobLedger =>
  object(v) &&
  isFinanceJob(v.job) &&
  entries(v.incomes) &&
  v.incomes.every((e) => e.kind === "INCOME") &&
  entries(v.expenses) &&
  v.expenses.every((e) => e.kind === "EXPENSE") &&
  (v.receipts === undefined || receiptRefs(v.receipts));
export const isFinanceClient = (v: unknown): v is FinanceClient =>
  object(v) &&
  uuid(v.id) &&
  text(v.name, FINANCE_CLIENT_NAME_MAX) &&
  (v.document === null ||
    (typeof v.document === "string" && (isValidCpf(v.document) || isValidCnpj(v.document)))) &&
  Number.isSafeInteger(v.version) &&
  Number(v.version) > 0 &&
  instant(v.createdAt) &&
  instant(v.updatedAt);
const clients = (v: unknown): v is FinanceClient[] =>
  Array.isArray(v) && v.length <= FINANCE_CLIENTS_MAX && v.every(isFinanceClient);
const received = (v: unknown): v is FinanceReceiveManyResult =>
  object(v) &&
  Array.isArray(v.items) &&
  v.items.length >= 1 &&
  v.items.length <= FINANCE_RECEIVE_MANY_MAX &&
  v.items.every((e) => isFinanceEntry(e) && e.kind === "INCOME" && e.status === "RECEIVED");
const linkable = (v: unknown): v is FinanceLinkableRequest[] =>
  Array.isArray(v) &&
  v.length <= 200 &&
  v.every(
    (r) =>
      object(r) &&
      uuid(r.id) &&
      typeof r.title === "string" &&
      typeof r.clientName === "string" &&
      isCalendarDate(r.completedOn),
  );
const services = (v: unknown): v is FinanceServiceSummary[] =>
  Array.isArray(v) &&
  v.length <= 400 &&
  v.every(
    (s) =>
      object(s) &&
      (s.type === "REQUEST" || s.type === "JOB") &&
      uuid(s.id) &&
      typeof s.title === "string" &&
      s.title.length > 0 &&
      (s.clientName === null || (typeof s.clientName === "string" && s.clientName.length > 0)) &&
      isCalendarDate(s.lastOn) &&
      count(s.incomeCents) &&
      count(s.expenseCents) &&
      total(s.balanceCents) &&
      Number(s.balanceCents) === Number(s.incomeCents) - Number(s.expenseCents) &&
      count(s.entries) &&
      typeof s.pending === "boolean",
  );
function page(v: unknown): v is FinancePage {
  return (
    object(v) &&
    Array.isArray(v.items) &&
    v.items.length <= 50 &&
    v.items.every(isFinanceEntry) &&
    (v.nextPage === null ||
      (Number.isSafeInteger(v.nextPage) && Number(v.nextPage) > 1))
  );
}
export function isFinanceSummary(v: unknown): v is FinanceSummary {
  if (!object(v) || !object(v.previous) || !object(v.yearToDate)) return false;
  const p = v.previous,
    y = v.yearToDate;
  return (
    isFinanceMonth(v.month) &&
    isCalendarDate(v.today) &&
    [
      v.receivedCents,
      v.expenseCents,
      v.pendingCents,
      v.overdueCents,
      v.payableCents,
      v.overduePayableCents,
    ].every(count) &&
    total(v.balanceCents) &&
    count(v.pendingCount) &&
    count(v.overdueCount) &&
    count(v.payableCount) &&
    count(v.overduePayableCount) &&
    Array.isArray(v.expensesByCategory) &&
    v.expensesByCategory.every(
      (row) =>
        object(row) &&
        one(FINANCE_CATEGORIES.EXPENSE, row.category) &&
        count(row.cents),
    ) &&
    isFinanceMonth(p.month) &&
    count(p.receivedCents) &&
    count(p.expenseCents) &&
    total(p.balanceCents) &&
    count(y.receivedCents) &&
    count(y.expenseCents) &&
    total(y.balanceCents)
  );
}

export type EntryContent = Omit<FinanceEntryInput, "kind" | "requestId" | "jobId">;

/** One purchase split in monthly installments; `dueOn` is the first one. */
export type InstallmentsInput = Pick<
  FinanceEntryInput,
  | "amountCents"
  | "occurredOn"
  | "description"
  | "category"
  | "paymentMethod"
  | "supplierName"
  | "requestId"
  | "jobId"
> & { dueOn: string; installments: number };

/**
 * The provider's own ledger. Every call is bound to the account that opened
 * it: a response that arrives after the session changed is discarded.
 */
export class FinanceApi {
  constructor(
    private readonly manager: SessionManager,
    private readonly ownerId = manager.state.user?.id,
    private readonly generation = manager.state.entryRevision ?? 0,
  ) {}
  private call<T>(
    path: string,
    check: (v: unknown) => v is T,
    method = "GET",
    body?: unknown,
  ): Promise<T> {
    return this.manager
      .request(async (access) => {
        const same = () => {
          if (
            this.manager.state.user?.id !== this.ownerId ||
            (this.manager.state.entryRevision ?? 0) !== this.generation
          )
            throw new AuthFailure(
              403,
              "ACCOUNT_CHANGED",
              "A conta mudou. Abra as finanças novamente.",
            );
        };
        same();
        const response = await http.request(`finance/${path}`, method, body, access);
        same();
        if (!check(response))
          throw new AuthFailure(
            502,
            "INVALID_RESPONSE",
            "Resposta inesperada das finanças. Tente novamente.",
          );
        return response;
      })
      .catch((error: unknown) => {
        if (error instanceof AuthFailure && messages[error.code])
          throw new AuthFailure(
            error.status,
            error.code,
            messages[error.code],
            error.retryAfterSeconds,
            error.details,
          );
        throw error;
      });
  }
  summary(month: string) {
    return this.call(`summary?month=${encodeURIComponent(month)}`, isFinanceSummary);
  }
  list(month: string, pageNumber = 1) {
    return this.call(
      `entries?month=${encodeURIComponent(month)}&page=${pageNumber}`,
      page,
    );
  }
  receivables() {
    return this.call("receivables", entries);
  }
  payables() {
    return this.call("payables", entries);
  }
  /** Income and expenses linked to one completed request. */
  requestLedger(requestId: string) {
    return this.call(`requests/${encodeURIComponent(requestId)}`, isRequestLedger);
  }
  /** "Serviços": app requests and outside services with what was left in each. */
  services() {
    return this.call("services", services);
  }
  /** Completed requests of the app that income or expenses can be linked to. */
  linkableRequests() {
    return this.call("requests", linkable);
  }
  /** Services done outside the app, newest first. */
  jobs() {
    return this.call("jobs", jobs);
  }
  /** Everything noted for one outside service. */
  jobLedger(jobId: string) {
    return this.call(`jobs/${encodeURIComponent(jobId)}`, isJobLedger);
  }
  /** Creates a service done outside the app; a retry with the same key returns it. */
  createJob(idempotencyKey: string, name: string) {
    return this.call("jobs", isFinanceJob, "POST", { idempotencyKey, name });
  }
  /** Registered clients, A–Z. */
  clients() {
    return this.call("clients", clients);
  }
  /** Registers a client; a retry with the same key returns it. */
  createClient(idempotencyKey: string, name: string, document: string | null) {
    return this.call("clients", isFinanceClient, "POST", { idempotencyKey, name, document });
  }
  /** Fixes a client's name or CPF/CNPJ. */
  updateClient(id: string, version: number, name: string, document: string | null) {
    return this.call(`clients/${encodeURIComponent(id)}`, isFinanceClient, "PATCH", {
      version,
      name,
      document,
    });
  }
  /** "Cliente pagou": several incomes received on the same day, all or none. */
  receiveMany(idempotencyKey: string, items: { id: string; version: number }[], receivedOn?: string) {
    return this.call("entries/receive-many", received, "POST", {
      idempotencyKey,
      ...(receivedOn ? { receivedOn } : {}),
      items,
    });
  }
  /** One expense divided among several reasons: all parts are saved or none. */
  createBatch(idempotencyKey: string, items: FinanceEntryInput[]) {
    return this.call("entries/batch", batch, "POST", { idempotencyKey, items });
  }
  /** A purchase split into monthly installments: all are saved or none. */
  createInstallments(idempotencyKey: string, input: InstallmentsInput) {
    return this.call("entries/installments", batch, "POST", { idempotencyKey, ...input });
  }
  pay(id: string, idempotencyKey: string, version: number) {
    return this.call(
      `entries/${encodeURIComponent(id)}/pay`,
      isFinanceDetail,
      "POST",
      { idempotencyKey, version },
    );
  }
  trash() {
    return this.call("trash", entries);
  }
  get(id: string) {
    return this.call(`entries/${encodeURIComponent(id)}`, isFinanceDetail);
  }
  byRequest(requestId: string) {
    return this.call(
      `entries/by-request/${encodeURIComponent(requestId)}`,
      isFinanceDetail,
    );
  }
  create(idempotencyKey: string, input: FinanceEntryInput) {
    return this.call("entries", isFinanceDetail, "POST", {
      idempotencyKey,
      ...input,
    });
  }
  update(id: string, idempotencyKey: string, version: number, content: EntryContent) {
    return this.call(`entries/${encodeURIComponent(id)}`, isFinanceDetail, "PATCH", {
      idempotencyKey,
      version,
      ...content,
    });
  }
  receive(id: string, idempotencyKey: string, version: number) {
    return this.call(
      `entries/${encodeURIComponent(id)}/receive`,
      isFinanceDetail,
      "POST",
      { idempotencyKey, version },
    );
  }
  remove(id: string, idempotencyKey: string, version: number) {
    return this.call(
      `entries/${encodeURIComponent(id)}/delete`,
      isFinanceDetail,
      "POST",
      { idempotencyKey, version },
    );
  }
  /** "Dados do recibo" and a suggestion to fill them the first time. */
  issuer() {
    return this.call("issuer", isIssuerView);
  }
  /** Saves "Dados do recibo": version null the first time. */
  saveIssuer(version: number | null, input: FinanceIssuerInput) {
    return this.call("issuer", isFinanceIssuer, "PUT", { version, ...input });
  }
  /**
   * Issues the receipt of a received income. Who paid comes from its
   * registered client; otherwise from `payer` (or the name on the income).
   */
  issueReceipt(entryId: string, idempotencyKey: string, payer?: { name: string; document: string | null }) {
    return this.call(`entries/${encodeURIComponent(entryId)}/receipt`, isFinanceReceipt, "POST", {
      idempotencyKey,
      ...(payer ? { payerName: payer.name, payerDocument: payer.document } : {}),
    });
  }
  receipt(id: string) {
    return this.call(`receipts/${encodeURIComponent(id)}`, isFinanceReceipt);
  }
  cancelReceipt(id: string, reason: string | null) {
    return this.call(`receipts/${encodeURIComponent(id)}/cancel`, isFinanceReceipt, "POST", { reason });
  }
  restore(id: string, idempotencyKey: string, version: number) {
    return this.call(
      `entries/${encodeURIComponent(id)}/restore`,
      isFinanceDetail,
      "POST",
      { idempotencyKey, version },
    );
  }
}

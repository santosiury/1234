/**
 * Phase 3.4 — provider's private finance ledger.
 *
 * Money is always an integer number of centavos (never floating point).
 * Calendar dates are "YYYY-MM-DD" strings (no time, no zone); "today" and
 * "overdue" are decided by the server in America/Sao_Paulo. The same rules
 * here are used by the API (authoritative) and by the app (early feedback).
 */
import { BRAZIL_STATES } from "./location";

export const FINANCE_KINDS = ["INCOME", "EXPENSE"] as const;
export type FinanceKind = (typeof FINANCE_KINDS)[number];
export const FINANCE_KIND_LABELS: Record<FinanceKind, string> = {
  INCOME: "Ganho",
  EXPENSE: "Gasto",
};

/** Category codes are unique across both kinds, so one column holds both. */
export const INCOME_CATEGORIES = ["SERVICE", "OTHER_INCOME"] as const;
export const EXPENSE_CATEGORIES = [
  "MATERIAL",
  "TRANSPORT",
  "TOOLS",
  "FOOD",
  "TAXES",
  "OTHER_EXPENSE",
] as const;
export type IncomeCategory = (typeof INCOME_CATEGORIES)[number];
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];
export type FinanceCategory = IncomeCategory | ExpenseCategory;
export const FINANCE_CATEGORIES: Record<FinanceKind, readonly FinanceCategory[]> = {
  INCOME: INCOME_CATEGORIES,
  EXPENSE: EXPENSE_CATEGORIES,
};
export const FINANCE_CATEGORY_LABELS: Record<FinanceCategory, string> = {
  SERVICE: "Serviço",
  OTHER_INCOME: "Outros",
  MATERIAL: "Material",
  TRANSPORT: "Deslocamento e combustível",
  TOOLS: "Ferramentas e equipamentos",
  FOOD: "Alimentação",
  TAXES: "Impostos e taxas",
  OTHER_EXPENSE: "Outros",
};

export const FINANCE_PAYMENT_METHODS = [
  "PIX",
  "CASH",
  "CARD",
  "TRANSFER",
  "OTHER",
] as const;
export type FinancePaymentMethod = (typeof FINANCE_PAYMENT_METHODS)[number];
export const FINANCE_PAYMENT_METHOD_LABELS: Record<FinancePaymentMethod, string> = {
  PIX: "Pix",
  CASH: "Dinheiro",
  CARD: "Cartão",
  TRANSFER: "Transferência",
  OTHER: "Outro",
};

/** Income is RECEIVED or PENDING (a receber); an expense is PAID or PENDING (a pagar). */
export const FINANCE_STATUSES = ["RECEIVED", "PENDING", "PAID"] as const;
export type FinanceStatus = (typeof FINANCE_STATUSES)[number];
export const FINANCE_STATUS_LABELS: Record<FinanceStatus, string> = {
  RECEIVED: "Recebido",
  PENDING: "A receber",
  PAID: "Pago",
};
/** "A receber" for income, "A pagar" for an expense. */
export function financeStatusLabel(kind: FinanceKind, status: FinanceStatus): string {
  if (status === "PENDING") return kind === "EXPENSE" ? "A pagar" : "A receber";
  return FINANCE_STATUS_LABELS[status];
}

/** Every change to an entry leaves one immutable revision. */
export const FINANCE_ACTIONS = [
  "CREATE",
  "UPDATE",
  "RECEIVE",
  "PAY",
  "DELETE",
  "RESTORE",
] as const;
export type FinanceAction = (typeof FINANCE_ACTIONS)[number];
export const FINANCE_ACTION_LABELS: Record<FinanceAction, string> = {
  CREATE: "Criado",
  UPDATE: "Alterado",
  RECEIVE: "Marcado como recebido",
  PAY: "Marcado como pago",
  DELETE: "Excluído",
  RESTORE: "Restaurado",
};

export const FINANCE_AMOUNT_MIN_CENTS = 1;
/** R$ 999.999,99 per entry. */
export const FINANCE_AMOUNT_MAX_CENTS = 99_999_999;
export const FINANCE_DESCRIPTION_MAX = 120;
export const FINANCE_CLIENT_NAME_MAX = 80;
/** Expenses: where it was bought or who will be paid ("Onde comprou?"). */
export const FINANCE_SUPPLIER_NAME_MAX = 80;
/** Name of a service done outside the app ("Reforma do banheiro – Dona Maria"). */
export const FINANCE_JOB_NAME_MAX = 80;
export const FINANCE_MIN_DATE = "2000-01-01";
export const FINANCE_MAX_DATE = "2099-12-31";
export const FINANCE_TRASH_DAYS = 30;
export const FINANCE_TIME_ZONE = "America/Sao_Paulo";
export const FINANCE_PAGE_SIZE = 50;
/** One expense divided among several reasons, saved together. */
export const FINANCE_BATCH_MAX = 10;
/** A purchase split into monthly payables. */
export const FINANCE_INSTALLMENTS_MIN = 2;
export const FINANCE_INSTALLMENTS_MAX = 12;
/** "Cliente pagou": incomes of one client marked as received together. */
export const FINANCE_RECEIVE_MANY_MAX = 50;
/** Registered clients listed at once (the app filters them by name). */
export const FINANCE_CLIENTS_MAX = 500;

// ---------------------------------------------------------------- money

const BRL_PATTERN =
  /^(?:R\$\s*)?(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?$/;

/**
 * Parses what a person types ("1.234,56", "1234,5", "R$ 80") into centavos.
 * Returns null for anything ambiguous: negative numbers, a dot as decimal
 * separator, more than two decimals or misplaced thousand separators.
 */
export function parseBrl(input: string): number | null {
  const text = input.trim().replace(/ /g, " ");
  const match = BRL_PATTERN.exec(text);
  if (!match) return null;
  const reais = match[1].replaceAll(".", "");
  if (reais.length > 12) return null;
  const cents = (match[2] ?? "").padEnd(2, "0");
  return Number(reais) * 100 + Number(cents);
}

/**
 * Keypad mask: digits fill from the cents to the left, so typing "1500"
 * means R$ 15,00. Non-digits are ignored and the value is capped at the
 * per-entry maximum.
 */
export function centsFromDigits(input: string): number {
  const digits = input.replace(/\D/g, "").replace(/^0+/, "");
  if (!digits) return 0;
  const value = Number(digits.slice(0, 9));
  return Math.min(value, FINANCE_AMOUNT_MAX_CENTS);
}

/** "R$ 1.234,56" (or "-R$ 1.234,56"); deterministic, no device Intl. */
export function formatBrl(cents: number, options: { sign?: boolean } = {}): string {
  if (!Number.isSafeInteger(cents)) throw new RangeError("cents must be a safe integer");
  const negative = cents < 0;
  const abs = Math.abs(cents);
  const reais = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const decimals = String(abs % 100).padStart(2, "0");
  const prefix = negative ? "-" : options.sign && abs > 0 ? "+" : "";
  return `${prefix}R$ ${reais},${decimals}`;
}

export function isFinanceAmount(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= FINANCE_AMOUNT_MIN_CENTS &&
    value <= FINANCE_AMOUNT_MAX_CENTS
  );
}

/**
 * Month-over-month change in whole percent, for display only. Null when there
 * is nothing to compare with.
 */
export function percentChange(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return Math.round(((current - previous) / Math.abs(previous)) * 100);
}

// ---------------------------------------------------------------- dates

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_PATTERN = /^(\d{4})-(\d{2})$/;

export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = DATE_PATTERN.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (month < 1 || month > 12 || day < 1) return false;
  return day <= daysInMonth(year, month);
}

export function isFinanceMonth(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = MONTH_PATTERN.exec(value);
  if (!match) return false;
  const month = Number(match[2]);
  return month >= 1 && month <= 12 && value >= FINANCE_MIN_DATE.slice(0, 7) && value <= FINANCE_MAX_DATE.slice(0, 7);
}

function daysInMonth(year: number, month: number): number {
  return [31, isLeap(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

function isLeap(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** "YYYY-MM" of a "YYYY-MM-DD". */
export function monthOf(date: string): string {
  return date.slice(0, 7);
}

/** Shifts a "YYYY-MM" by whole months. */
export function addMonths(month: string, delta: number): string {
  const [year, m] = month.split("-").map(Number);
  const index = year * 12 + (m - 1) + delta;
  const y = Math.floor(index / 12);
  return `${String(y).padStart(4, "0")}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/** First day of the month and first day of the next one (exclusive end). */
export function monthBounds(month: string): { start: string; end: string } {
  return { start: `${month}-01`, end: `${addMonths(month, 1)}-01` };
}

/**
 * Same day `delta` months later; a day that does not exist in the target
 * month becomes its last day (31/01 + 1 month = 28/02 or 29/02).
 */
export function addMonthsToDate(date: string, delta: number): string {
  const month = addMonths(date.slice(0, 7), delta);
  const [y, m] = month.split("-").map(Number);
  const day = Math.min(Number(date.slice(8, 10)), daysInMonth(y, m));
  return `${month}-${String(day).padStart(2, "0")}`;
}

/**
 * Splits a total into `count` installments of whole centavos that add up to
 * the total exactly; the first installment absorbs the remainder.
 */
export function splitInstallments(totalCents: number, count: number): number[] {
  if (!Number.isSafeInteger(totalCents) || !Number.isSafeInteger(count) || count < 1 || totalCents < count)
    throw new RangeError("invalid installment split");
  const base = Math.floor(totalCents / count);
  return Array.from({ length: count }, (_, i) => (i === 0 ? base + (totalCents - base * count) : base));
}

/** Due dates of each installment, one month apart from the first. */
export function installmentDueDates(firstDueOn: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => addMonthsToDate(firstDueOn, i));
}

/** Shifts a "YYYY-MM-DD" by whole days (UTC arithmetic on a pure date). */
export function addDays(date: string, delta: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const value = new Date(Date.UTC(y, m - 1, d + delta));
  return value.toISOString().slice(0, 10);
}

/** Today's calendar date in Brasília for the given instant (server side). */
export function financeToday(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: FINANCE_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

const MONTH_NAMES = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
];

/** "17/12/2026". */
export function formatFinanceDate(date: string): string {
  const [y, m, d] = date.split("-");
  return `${d}/${m}/${y}`;
}

/** "dezembro de 2026". */
export function formatFinanceMonth(month: string): string {
  const [y, m] = month.split("-");
  return `${MONTH_NAMES[Number(m) - 1]} de ${y}`;
}

// ---------------------------------------------------------------- entries

/** Trims, collapses whitespace and normalises Unicode; control chars are kept so validation can refuse them. */
export function normalizeFinanceText(value: string): string {
  return value.normalize("NFC").replace(/[ \t]+/g, " ").trim();
}

export type FinanceEntryInput = {
  kind: FinanceKind;
  amountCents: number;
  occurredOn: string;
  description: string;
  category: FinanceCategory;
  paymentMethod: FinancePaymentMethod | null;
  clientName: string | null;
  /** Expenses only: where it was bought or who will be paid (optional). */
  supplierName: string | null;
  status: FinanceStatus;
  dueOn: string | null;
  receivedOn: string | null;
  /** Expenses only: the day it was paid. */
  paidOn: string | null;
  /** A completed request of the app this entry belongs to. */
  requestId: string | null;
  /** Or a service done outside the app (never both). */
  jobId: string | null;
  /**
   * Incomes only: a registered client. When set, clientName keeps the name as
   * it was on that day. Optional so callers that predate clients still work.
   */
  clientId?: string | null;
};

export type FinanceEntryField = keyof FinanceEntryInput;
export type FinanceProblems = Partial<Record<FinanceEntryField, string>>;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

function inRange(date: string): boolean {
  return date >= FINANCE_MIN_DATE && date <= FINANCE_MAX_DATE;
}

/**
 * Every business rule of an entry, with messages for the form. An empty
 * object means valid. `today` is the Brasília date decided by the server.
 * Text must already be normalised with normalizeFinanceText.
 */
export function financeEntryProblems(
  input: FinanceEntryInput,
  today: string,
): FinanceProblems {
  const problems: FinanceProblems = {};
  const income = input.kind === "INCOME";
  if (!(FINANCE_KINDS as readonly string[]).includes(input.kind)) {
    problems.kind = "Escolha se é um ganho ou um gasto.";
    return problems;
  }
  if (!isFinanceAmount(input.amountCents))
    problems.amountCents =
      input.amountCents === 0
        ? "Informe o valor."
        : "O valor deve ficar entre R$ 0,01 e R$ 999.999,99.";
  if (!isCalendarDate(input.occurredOn) || !inRange(input.occurredOn))
    problems.occurredOn = "Informe uma data válida.";
  else if (input.occurredOn > today)
    problems.occurredOn = "A data não pode ser no futuro.";
  if (typeof input.description !== "string" || !input.description)
    problems.description = "Escreva uma descrição curta.";
  else if (CONTROL.test(input.description))
    problems.description = "A descrição deve ficar em uma linha.";
  else if (input.description.length > FINANCE_DESCRIPTION_MAX)
    problems.description = `Use até ${FINANCE_DESCRIPTION_MAX} caracteres.`;
  if (!FINANCE_CATEGORIES[input.kind].includes(input.category))
    problems.category = "Escolha uma categoria.";
  if (
    input.paymentMethod !== null &&
    !(FINANCE_PAYMENT_METHODS as readonly string[]).includes(input.paymentMethod)
  )
    problems.paymentMethod = "Forma de pagamento inválida.";
  if (input.clientName !== null) {
    if (!income) problems.clientName = "Cliente só vale para ganhos.";
    else if (
      typeof input.clientName !== "string" ||
      !input.clientName ||
      CONTROL.test(input.clientName)
    )
      problems.clientName = "Nome do cliente inválido.";
    else if (input.clientName.length > FINANCE_CLIENT_NAME_MAX)
      problems.clientName = `Use até ${FINANCE_CLIENT_NAME_MAX} caracteres.`;
  }
  if (input.supplierName !== null) {
    if (income) problems.supplierName = "Onde comprou só vale para gastos.";
    else if (
      typeof input.supplierName !== "string" ||
      !input.supplierName ||
      CONTROL.test(input.supplierName)
    )
      problems.supplierName = "Escreva o nome da loja em uma linha.";
    else if (input.supplierName.length > FINANCE_SUPPLIER_NAME_MAX)
      problems.supplierName = `Use até ${FINANCE_SUPPLIER_NAME_MAX} caracteres.`;
  }
  if (
    input.requestId !== null &&
    (typeof input.requestId !== "string" || !UUID_PATTERN.test(input.requestId))
  )
    problems.requestId = "Solicitação inválida.";
  if (input.jobId !== null && (typeof input.jobId !== "string" || !UUID_PATTERN.test(input.jobId)))
    problems.jobId = "Serviço inválido.";
  else if (input.jobId !== null && input.requestId !== null)
    problems.jobId = "Escolha um atendimento do app ou um serviço de fora, não os dois.";
  if (input.clientId !== undefined && input.clientId !== null) {
    if (!income) problems.clientId = "Cliente só vale para ganhos.";
    else if (typeof input.clientId !== "string" || !UUID_PATTERN.test(input.clientId))
      problems.clientId = "Cliente inválido.";
  }
  const dateOk = (value: string | null) =>
    value !== null && isCalendarDate(value) && inRange(value);
  if (!income) {
    if (input.receivedOn !== null) problems.receivedOn = "Gasto não tem data de recebimento.";
    if (input.status === "PAID") {
      if (input.dueOn !== null && !dateOk(input.dueOn))
        problems.dueOn = "Informe uma data válida.";
      if (!dateOk(input.paidOn)) problems.paidOn = "Informe quando pagou.";
      else if (input.paidOn! > today)
        problems.paidOn = "A data do pagamento não pode ser no futuro.";
    } else if (input.status === "PENDING") {
      if (!dateOk(input.dueOn)) problems.dueOn = "Informe quando vence.";
      if (input.paidOn !== null) problems.paidOn = "Conta a pagar ainda não tem data de pagamento.";
    } else problems.status = "Escolha se já pagou ou se vai pagar.";
    return problems;
  }
  if (input.paidOn !== null) problems.paidOn = "Ganho não tem data de pagamento.";
  if (input.status === "PENDING") {
    if (!dateOk(input.dueOn)) problems.dueOn = "Informe quando você espera receber.";
    if (input.receivedOn !== null)
      problems.receivedOn = "Valor a receber ainda não tem data de recebimento.";
  } else if (input.status === "RECEIVED") {
    if (input.dueOn !== null && !dateOk(input.dueOn))
      problems.dueOn = "Informe uma data válida.";
    if (!dateOk(input.receivedOn)) problems.receivedOn = "Informe quando recebeu.";
    else if (input.receivedOn! > today)
      problems.receivedOn = "A data de recebimento não pode ser no futuro.";
  } else problems.status = "Escolha se já recebeu ou se vai receber.";
  return problems;
}

/** Message for an outside service name, or null when it is fine (normalised text). */
export function financeJobNameProblem(name: string): string | null {
  if (typeof name !== "string" || !name) return "Dê um nome ao serviço.";
  if (CONTROL.test(name)) return "O nome deve ficar em uma linha.";
  if (name.length > FINANCE_JOB_NAME_MAX) return `Use até ${FINANCE_JOB_NAME_MAX} caracteres.`;
  return null;
}

// ---------------------------------------------------------------- clients

/**
 * CPF or CNPJ as stored: upper case, letters and digits only
 * ("123.456.789-09" → "12345678909"; "12.abc.345/01de-35" → "12ABC34501DE35").
 */
export function cleanFinanceDocument(value: string): string {
  return value.toUpperCase().replace(/[^0-9A-Z]/g, "");
}

/** Modulo 11 check digit used by CPF and CNPJ. */
function checkDigit(values: number[], weights: number[]): number {
  const rest = values.reduce((sum, value, i) => sum + value * weights[i], 0) % 11;
  return rest < 2 ? 0 : 11 - rest;
}

/** A valid CPF: 11 digits with both check digits right (not all equal). */
export function isValidCpf(document: string): boolean {
  if (!/^\d{11}$/.test(document) || /^(\d)\1{10}$/.test(document)) return false;
  const digits = [...document].map(Number);
  const first = checkDigit(digits.slice(0, 9), [10, 9, 8, 7, 6, 5, 4, 3, 2]);
  const second = checkDigit(digits.slice(0, 10), [11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
  return digits[9] === first && digits[10] === second;
}

/**
 * A valid CNPJ, numeric or alphanumeric (Receita Federal, from July 2026):
 * 12 letters or digits and 2 check digits. Each character counts as its
 * ASCII code minus 48, so digits keep their value and A = 17 … Z = 42.
 */
export function isValidCnpj(document: string): boolean {
  if (!/^[0-9A-Z]{12}\d{2}$/.test(document) || /^(\w)\1{13}$/.test(document)) return false;
  const values = [...document].map((char) => char.charCodeAt(0) - 48);
  const first = checkDigit(values.slice(0, 12), [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  const second = checkDigit(values.slice(0, 13), [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return values[12] === first && values[13] === second;
}

export type FinanceDocumentKind = "CPF" | "CNPJ";

/** Which document a cleaned value is, by its length. */
export function financeDocumentKind(document: string): FinanceDocumentKind | null {
  return document.length === 11 ? "CPF" : document.length === 14 ? "CNPJ" : null;
}

/** "12345678909" → "123.456.789-09"; "12ABC34501DE35" → "12.ABC.345/01DE-35". Partial values are masked as far as they go. */
export function formatFinanceDocument(document: string, kind?: FinanceDocumentKind): string {
  const value = cleanFinanceDocument(document);
  const type = kind ?? financeDocumentKind(value) ?? "CPF";
  const marks: [number, string][] =
    type === "CPF"
      ? [[3, "."], [6, "."], [9, "-"]]
      : [[2, "."], [5, "."], [8, "/"], [12, "-"]];
  let out = "";
  for (const [i, char] of [...value.slice(0, type === "CPF" ? 11 : 14)].entries()) {
    const mark = marks.find(([at]) => at === i);
    out += (mark ? mark[1] : "") + char;
  }
  return out;
}

/**
 * Message for a document, or null when it is fine. A blank value is fine
 * (the document is optional). `kind` is what the person chose in the form.
 */
export function financeDocumentProblem(document: string, kind?: FinanceDocumentKind): string | null {
  const value = cleanFinanceDocument(document);
  if (!value) return null;
  const type = kind ?? financeDocumentKind(value);
  if (type === "CPF")
    return value.length !== 11
      ? "O CPF tem 11 números."
      : isValidCpf(value)
        ? null
        : "Este CPF não existe. Confira os números.";
  if (type === "CNPJ")
    return value.length !== 14
      ? "O CNPJ tem 14 caracteres."
      : isValidCnpj(value)
        ? null
        : "Este CNPJ não existe. Confira.";
  return "Digite o CPF (11 números) ou o CNPJ (14 caracteres).";
}

export type FinanceClientInput = {
  /** Normalised with normalizeFinanceText. */
  name: string;
  /** Cleaned with cleanFinanceDocument; null when not informed. */
  document: string | null;
};

export type FinanceClientProblems = Partial<Record<keyof FinanceClientInput, string>>;

/** Every rule of a client, with messages for the form; empty means valid. */
export function financeClientProblems(input: FinanceClientInput): FinanceClientProblems {
  const problems: FinanceClientProblems = {};
  if (typeof input.name !== "string" || !input.name) problems.name = "Escreva o nome do cliente.";
  else if (CONTROL.test(input.name)) problems.name = "O nome deve ficar em uma linha.";
  else if (input.name.length > FINANCE_CLIENT_NAME_MAX)
    problems.name = `Use até ${FINANCE_CLIENT_NAME_MAX} caracteres.`;
  if (input.document !== null) {
    if (typeof input.document !== "string" || input.document !== cleanFinanceDocument(input.document))
      problems.document = "Digite o CPF (11 números) ou o CNPJ (14 caracteres).";
    else {
      const problem = financeDocumentProblem(input.document);
      if (problem) problems.document = problem;
      else if (!input.document) problems.document = "Digite o CPF (11 números) ou o CNPJ (14 caracteres).";
    }
  }
  return problems;
}

// ---------------------------------------------------------------- API shapes

export type FinanceEntry = FinanceEntryInput & {
  id: string;
  /** Installments of one purchase share a group (null otherwise). */
  groupId: string | null;
  installment: number | null;
  installments: number | null;
  version: number;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type FinanceRevision = {
  action: FinanceAction;
  version: number;
  amountCents: number;
  status: FinanceStatus;
  createdAt: string;
};

export type FinanceEntryDetail = FinanceEntry & {
  revisions: FinanceRevision[];
  /**
   * Receipts given for this income, newest first; at most one is active
   * (canceledAt null). Always sent by the API; optional for older callers.
   */
  receipts?: FinanceReceipt[];
};

export type FinanceCategoryTotal = { category: FinanceCategory; cents: number };

export type FinanceSummary = {
  month: string;
  /** Brasília date the server used for "today" and "overdue". */
  today: string;
  receivedCents: number;
  expenseCents: number;
  balanceCents: number;
  /** All open receivables, whatever their month. */
  pendingCents: number;
  pendingCount: number;
  overdueCents: number;
  overdueCount: number;
  /** All open payables (a pagar), whatever their month. */
  payableCents: number;
  payableCount: number;
  overduePayableCents: number;
  overduePayableCount: number;
  /** Expenses paid in the month, by category (cash basis). */
  expensesByCategory: FinanceCategoryTotal[];
  previous: { month: string; receivedCents: number; expenseCents: number; balanceCents: number };
  /** January up to and including the summary month. */
  yearToDate: { receivedCents: number; expenseCents: number; balanceCents: number };
};

export type FinancePage = { items: FinanceEntry[]; nextPage: number | null };

/** Several entries saved together; all or none. */
export type FinanceBatchResult = { items: FinanceEntry[] };

/** Everything noted for one completed request ("lucro por serviço"). */
export type FinanceRequestLedger = {
  income: FinanceEntry | null;
  expenses: FinanceEntry[];
  /** Active receipts of these incomes (always sent by the API). */
  receipts?: FinanceReceiptRef[];
};

/**
 * A service the provider did outside the app. `name` says what was done;
 * `clientName` is the client of its latest income that has one (a registered
 * client by its current name), or null while no income names a client.
 */
export type FinanceJob = {
  id: string;
  name: string;
  createdAt: string;
  clientName: string | null;
};

/** Everything noted for one outside service; it may have several incomes. */
export type FinanceJobLedger = {
  job: FinanceJob;
  incomes: FinanceEntry[];
  expenses: FinanceEntry[];
  /** Active receipts of these incomes (always sent by the API). */
  receipts?: FinanceReceiptRef[];
};

/** A completed request of the app that income or expenses can be linked to. */
export type FinanceLinkableRequest = {
  id: string;
  title: string;
  clientName: string;
  /** Brasília date the request was completed. */
  completedOn: string;
};

/**
 * One line of "Serviços": a completed request of the app or a service done
 * outside it, with what came in, what went out and what was left. Totals
 * include amounts still to receive or to pay (`pending`).
 */
export type FinanceServiceSummary = {
  type: "REQUEST" | "JOB";
  id: string;
  /** What was done: the request's title or the outside service's name. */
  title: string;
  /**
   * Who it was for: the request's client, or the client of the outside
   * service's latest income that has one. Null while nobody is named.
   */
  clientName: string | null;
  /** Latest date noted for it (or the day an empty outside service was created). */
  lastOn: string;
  incomeCents: number;
  expenseCents: number;
  balanceCents: number;
  entries: number;
  pending: boolean;
};

/** A client the provider registered ("Clientes"). Never a phone number. */
export type FinanceClient = {
  id: string;
  name: string;
  /** CPF (11 digits) or CNPJ (14 characters), without punctuation. */
  document: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
};

/** "Cliente pagou": the incomes now marked as received. */
export type FinanceReceiveManyResult = { items: FinanceEntry[] };

// ---------------------------------------------------------------- receipts

/**
 * Round 6: the receipt ("recibo") the provider gives the client for money
 * received (Código Civil, art. 320). It is not a fiscal invoice (nota fiscal).
 */
export const FINANCE_ISSUER_NAME_MAX = 120;
export const FINANCE_CITY_MAX = 100;
export const FINANCE_CANCEL_REASON_MAX = 120;

/** Who gives the receipts ("Dados do recibo"): never a phone or an address. */
export type FinanceIssuerInput = {
  /** Normalised with normalizeFinanceText. */
  name: string;
  /** Cleaned with cleanFinanceDocument; null when not informed. */
  document: string | null;
  city: string;
  /** Two-letter UF, upper case. */
  state: string;
};

export type FinanceIssuerProblems = Partial<Record<keyof FinanceIssuerInput, string>>;

/** Every rule of the receipt data, with messages for the form; empty means valid. */
export function financeIssuerProblems(input: FinanceIssuerInput): FinanceIssuerProblems {
  const problems: FinanceIssuerProblems = {};
  if (typeof input.name !== "string" || !input.name) problems.name = "Escreva o seu nome ou o da sua empresa.";
  else if (CONTROL.test(input.name)) problems.name = "O nome deve ficar em uma linha.";
  else if (input.name.length > FINANCE_ISSUER_NAME_MAX)
    problems.name = `Use até ${FINANCE_ISSUER_NAME_MAX} caracteres.`;
  const document = financeClientProblems({ name: "x", document: input.document }).document;
  if (document) problems.document = document;
  if (typeof input.city !== "string" || input.city.length < 2) problems.city = "Escreva a sua cidade.";
  else if (CONTROL.test(input.city)) problems.city = "A cidade deve ficar em uma linha.";
  else if (input.city.length > FINANCE_CITY_MAX) problems.city = `Use até ${FINANCE_CITY_MAX} caracteres.`;
  if (typeof input.state !== "string" || !BRAZIL_STATES.test(input.state))
    problems.state = "Escolha o estado (UF).";
  return problems;
}

/** The saved receipt data. */
export type FinanceIssuer = FinanceIssuerInput & { version: number; updatedAt: string };

/**
 * "Dados do recibo": what is saved (null before the first receipt) and what
 * the app already knows to fill the form the first time (professional name
 * and the first city served). Any suggestion may be null.
 */
export type FinanceIssuerView = {
  issuer: FinanceIssuer | null;
  suggestion: { name: string | null; city: string | null; state: string | null };
};

/** A receipt as issued: a copy of what it says, never changed, only canceled. */
export type FinanceReceipt = {
  id: string;
  entryId: string;
  /** Sequential per provider, never reused (shown as "Nº 0001"). */
  number: number;
  /** 10 letters and digits to check it (shown as "ABCDE-FGHJK"). */
  code: string;
  amountCents: number;
  /** The day the money was received. */
  paidOn: string;
  /** What was done ("referente a"). */
  description: string;
  payerName: string;
  payerDocument: string | null;
  paymentMethod: FinancePaymentMethod | null;
  issuerName: string;
  issuerDocument: string | null;
  city: string;
  state: string;
  issuedAt: string;
  canceledAt: string | null;
  cancelReason: string | null;
};

/** Which incomes of a service already have an active receipt. */
export type FinanceReceiptRef = { id: string; entryId: string; number: number };

/** 7 → "0007"; numbers above 9999 keep all their digits. */
export function formatReceiptNumber(number: number): string {
  return String(number).padStart(4, "0");
}

/** "ABCDE12345" → "ABCDE-12345". */
export function formatReceiptCode(code: string): string {
  return code.length === 10 ? `${code.slice(0, 5)}-${code.slice(5)}` : code;
}

const UNITS = [
  "zero", "um", "dois", "três", "quatro", "cinco", "seis", "sete", "oito", "nove",
  "dez", "onze", "doze", "treze", "quatorze", "quinze", "dezesseis", "dezessete", "dezoito", "dezenove",
];
const TENS = ["", "", "vinte", "trinta", "quarenta", "cinquenta", "sessenta", "setenta", "oitenta", "noventa"];
const HUNDREDS = [
  "", "cento", "duzentos", "trezentos", "quatrocentos", "quinhentos",
  "seiscentos", "setecentos", "oitocentos", "novecentos",
];

/** 1–999 in words ("cento e vinte e três"); 100 is "cem". */
function hundredsInWords(n: number): string {
  if (n === 100) return "cem";
  const parts: string[] = [];
  const h = Math.floor(n / 100);
  const rest = n % 100;
  if (h) parts.push(HUNDREDS[h]);
  if (rest >= 20) {
    parts.push(TENS[Math.floor(rest / 10)]);
    if (rest % 10) parts.push(UNITS[rest % 10]);
  } else if (rest) parts.push(UNITS[rest]);
  return parts.join(" e ");
}

/** Whole number up to 999.999 in words, Brazilian style ("mil e duzentos", "mil duzentos e trinta"). */
function integerInWords(n: number): string {
  if (n === 0) return "zero";
  const groups: { value: number; words: string }[] = [];
  const thousands = Math.floor(n / 1000);
  const units = n % 1000;
  if (thousands) groups.push({ value: thousands, words: thousands === 1 ? "mil" : `${hundredsInWords(thousands)} mil` });
  if (units) groups.push({ value: units, words: hundredsInWords(units) });
  // "e" before the last group when it is below 100 or a round hundred.
  return groups
    .map((group, i) =>
      i === 0 ? group.words : `${i === groups.length - 1 && (group.value < 100 || group.value % 100 === 0) ? "e " : ""}${group.words}`,
    )
    .join(" ");
}

/**
 * Money in words for the receipt, as Brazilian receipts and checks write it:
 * 15000 → "cento e cinquenta reais"; 1 → "um centavo";
 * 123456 → "mil duzentos e trinta e quatro reais e cinquenta e seis centavos".
 * Accepts 1 to FINANCE_AMOUNT_MAX_CENTS (R$ 999.999,99).
 */
export function brlInWords(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents < 1 || cents > FINANCE_AMOUNT_MAX_CENTS)
    throw new RangeError("Amount out of range");
  const reais = Math.floor(cents / 100);
  const centavos = cents % 100;
  const parts: string[] = [];
  if (reais) parts.push(`${integerInWords(reais)} ${reais === 1 ? "real" : "reais"}`);
  if (centavos) parts.push(`${hundredsInWords(centavos)} ${centavos === 1 ? "centavo" : "centavos"}`);
  return parts.join(" e ");
}

import { z } from "zod";
import {
  FINANCE_BATCH_MAX,
  FINANCE_INSTALLMENTS_MAX,
  FINANCE_INSTALLMENTS_MIN,
  FINANCE_KINDS,
  FINANCE_RECEIVE_MANY_MAX,
  FINANCE_STATUSES,
  cleanFinanceDocument,
  isFinanceMonth,
  normalizeFinanceText,
} from "@omini/shared";

/**
 * Shape-only parsing. Business rules (ranges, category × kind, status × dates,
 * "not in the future") live in financeEntryProblems so the API and the app
 * apply exactly the same rules; the service runs them after this parse.
 */
const uuid = z
  .string()
  .uuid()
  .transform((v) => v.toLowerCase());
const version = z.number().int().min(1).max(2147483646);
// Generous caps only bound the work; the real limits are in the shared rules.
const date = z.string().max(10);
const optionalDate = date.nullable().default(null);
const text = (max: number) =>
  z.string().max(max).transform(normalizeFinanceText);

const content = {
  amountCents: z.number().int().min(-2147483648).max(2147483647),
  occurredOn: date,
  description: text(400),
  category: z.string().max(32),
  paymentMethod: z.string().max(16).nullable().default(null),
  clientName: text(200)
    .nullable()
    .default(null)
    .transform((v) => (v === "" ? null : v)),
  // Expenses only ("Onde comprou?"); blank means not informed.
  supplierName: text(200)
    .nullable()
    .default(null)
    .transform((v) => (v === "" ? null : v)),
  // Incomes only: a registered client; the server copies its name to clientName.
  clientId: uuid.nullable().default(null),
  status: z.enum(FINANCE_STATUSES),
  dueOn: optionalDate,
  receivedOn: optionalDate,
  paidOn: optionalDate,
};

export const financeIdSchema = uuid;

/** Links are set on creation only: a completed request or an outside service. */
const links = {
  requestId: uuid.nullable().default(null),
  jobId: uuid.nullable().default(null),
};

const newEntry = {
  kind: z.enum(FINANCE_KINDS),
  ...links,
  ...content,
};

export const createEntrySchema = z
  .object({ idempotencyKey: uuid, ...newEntry })
  .strict();

/** One expense divided among several reasons; all parts or none. */
export const batchSchema = z
  .object({
    idempotencyKey: uuid,
    items: z.array(z.object(newEntry).strict()).min(1).max(FINANCE_BATCH_MAX),
  })
  .strict();

/** One purchase paid in monthly installments; `dueOn` is the first one. */
export const installmentsSchema = z
  .object({
    idempotencyKey: uuid,
    installments: z.number().int().min(FINANCE_INSTALLMENTS_MIN).max(FINANCE_INSTALLMENTS_MAX),
    ...links,
    amountCents: content.amountCents,
    occurredOn: date,
    description: content.description,
    category: content.category,
    paymentMethod: content.paymentMethod,
    clientName: z.null().default(null),
    clientId: z.null().default(null),
    supplierName: content.supplierName,
    dueOn: date,
  })
  .strict();

/** Kind and the linked request or outside service never change after creation. */
export const updateEntrySchema = z
  .object({ idempotencyKey: uuid, version, ...content })
  .strict();

export const receiveEntrySchema = z
  .object({
    idempotencyKey: uuid,
    version,
    receivedOn: date.optional(),
  })
  .strict();

export const payEntrySchema = z
  .object({
    idempotencyKey: uuid,
    version,
    paidOn: date.optional(),
  })
  .strict();

/** "Cliente pagou": several incomes received on the same day, all or none. */
export const receiveManySchema = z
  .object({
    idempotencyKey: uuid,
    receivedOn: date.optional(),
    items: z
      .array(z.object({ id: uuid, version }).strict())
      .min(1)
      .max(FINANCE_RECEIVE_MANY_MAX),
  })
  .strict();

/** CPF or CNPJ typed with or without punctuation; blank means not informed. */
const document = z
  .string()
  .max(40)
  .nullable()
  .default(null)
  .transform((v) => (v === null ? null : cleanFinanceDocument(v) || null));

/** A client of the provider: name and, optionally, CPF or CNPJ. */
export const createClientSchema = z
  .object({ idempotencyKey: uuid, name: text(200), document })
  .strict();

export const updateClientSchema = z
  .object({ version, name: text(200), document })
  .strict();

/** "Dados do recibo"; version is null the first time they are saved. */
export const issuerSchema = z
  .object({
    version: version.nullable(),
    name: text(400),
    document,
    city: text(400),
    state: z
      .string()
      .max(4)
      .transform((v) => v.trim().toUpperCase()),
  })
  .strict();

/**
 * Issues the receipt of a received income. The payer comes from the income's
 * registered client; otherwise from these fields, or the name typed on the income.
 */
export const issueReceiptSchema = z
  .object({
    idempotencyKey: uuid,
    payerName: text(400)
      .nullable()
      .default(null)
      .transform((v) => (v === "" ? null : v)),
    payerDocument: document,
  })
  .strict();

export const cancelReceiptSchema = z
  .object({
    reason: text(400)
      .nullable()
      .default(null)
      .transform((v) => (v === "" ? null : v)),
  })
  .strict();

/** A service done outside the app; only its name. */
export const createJobSchema = z
  .object({ idempotencyKey: uuid, name: text(200) })
  .strict();

export const versionedSchema = z
  .object({ idempotencyKey: uuid, version })
  .strict();

const month = z.string().refine(isFinanceMonth);

export const summaryQuerySchema = z.object({ month }).strict();

export const listQuerySchema = z
  .object({
    month,
    page: z.coerce.number().int().min(1).max(200).default(1),
  })
  .strict();

export type CreateEntryBody = z.infer<typeof createEntrySchema>;
export type UpdateEntryBody = z.infer<typeof updateEntrySchema>;
export type ReceiveEntryBody = z.infer<typeof receiveEntrySchema>;
export type PayEntryBody = z.infer<typeof payEntrySchema>;
export type BatchBody = z.infer<typeof batchSchema>;
export type InstallmentsBody = z.infer<typeof installmentsSchema>;
export type VersionedBody = z.infer<typeof versionedSchema>;
export type CreateJobBody = z.infer<typeof createJobSchema>;
export type ReceiveManyBody = z.infer<typeof receiveManySchema>;
export type CreateClientBody = z.infer<typeof createClientSchema>;
export type UpdateClientBody = z.infer<typeof updateClientSchema>;
export type IssuerBody = z.infer<typeof issuerSchema>;
export type IssueReceiptBody = z.infer<typeof issueReceiptSchema>;
export type CancelReceiptBody = z.infer<typeof cancelReceiptSchema>;

import { Inject, Injectable } from "@nestjs/common";
import { createHash, randomInt, randomUUID } from "node:crypto";
import {
  FINANCE_CANCEL_REASON_MAX,
  FINANCE_CLIENTS_MAX,
  FINANCE_MIN_DATE,
  FINANCE_PAGE_SIZE,
  addMonths,
  installmentDueDates,
  splitInstallments,
  financeClientProblems,
  financeEntryProblems,
  financeIssuerProblems,
  formatReceiptNumber,
  financeJobNameProblem,
  financeToday,
  isCalendarDate,
  monthBounds,
  type FinanceAction,
  type FinanceBatchResult,
  type FinanceClient,
  type FinanceEntry,
  type FinanceEntryDetail,
  type FinanceEntryInput,
  type FinanceIssuer,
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
  type FinanceServiceSummary,
  type FinanceSummary,
} from "@omini/shared";
import { ApiError } from "../api-error";
import {
  FinanceRepository,
  type ClientRecord,
  type EntryContent,
  type EntryRecord,
  type FinanceTx,
  type IssuerRecord,
  type JobRecord,
  type NewEntry,
  type ReceiptRecord,
} from "./finance.repository";
import type {
  BatchBody,
  CancelReceiptBody,
  CreateClientBody,
  CreateEntryBody,
  CreateJobBody,
  InstallmentsBody,
  IssueReceiptBody,
  IssuerBody,
  PayEntryBody,
  ReceiveEntryBody,
  ReceiveManyBody,
  UpdateClientBody,
  UpdateEntryBody,
  VersionedBody,
} from "./finance.validation";

const LIST_LIMIT = 200;

const notFound = () =>
  new ApiError(404, "FINANCE_NOT_FOUND", "Lançamento não encontrado.");
const versionConflict = (version: number) =>
  new ApiError(
    409,
    "VERSION_CONFLICT",
    "Este lançamento foi alterado em outro lugar. Atualize e tente de novo.",
  ).withDetails({ version });
const keyReused = () =>
  new ApiError(
    409,
    "IDEMPOTENCY_KEY_REUSED",
    "Esta operação já foi usada com outros dados. Tente de novo.",
  );

const fingerprint = (data: unknown) =>
  createHash("sha256").update(JSON.stringify(data)).digest("hex");

/**
 * Payload of an entry for its fingerprint. Fields added after the first
 * release (`jobId`, `supplierName`, `clientId`) only count when set, so a
 * retry from a client that predates them keeps the same hash.
 */
const linked = <
  T extends { jobId?: string | null; supplierName?: string | null; clientId?: string | null },
>({
  jobId,
  supplierName,
  clientId,
  ...rest
}: T) => ({
  ...rest,
  ...(jobId ? { jobId } : {}),
  ...(supplierName ? { supplierName } : {}),
  ...(clientId ? { clientId } : {}),
});

/**
 * Several entries written by one request: entry i is recorded under a key
 * derived from the client's key, so the whole write replays as a unit.
 */
function derivedKey(key: string, index: number) {
  const hex = createHash("sha256").update(`${key}:${index}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

const jobNotFound = () =>
  new ApiError(
    422,
    "JOB_NOT_FOUND",
    "Este serviço de fora do app não foi encontrado. Escolha outro.",
    ["jobId"],
  );

function jobDto(row: JobRecord, clientName: string | null = null): FinanceJob {
  return { id: row.id, name: row.name, createdAt: row.createdAt.toISOString(), clientName };
}

/** Who each outside service was for, from its latest income naming a client. */
async function jobClientNames(tx: FinanceTx, userId: string): Promise<Map<string, string>> {
  return new Map(
    (await tx.jobClients(userId, LIST_LIMIT)).map((row) => [row.jobId, row.clientName]),
  );
}

const clientNotFound = () =>
  new ApiError(
    422,
    "CLIENT_NOT_FOUND",
    "Este cliente não foi encontrado. Escolha outro.",
    ["clientId"],
  );

function clientDto(row: ClientRecord): FinanceClient {
  return {
    id: row.id,
    name: row.name,
    document: row.document,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function clientProblems(input: { name: string; document: string | null }) {
  const problems = financeClientProblems(input);
  const fields = Object.keys(problems);
  if (fields.length)
    throw new ApiError(400, "VALIDATION_ERROR", "Confira os dados informados.", fields).withDetails({
      problems,
    });
}

// ---------------------------------------------------------------- receipts

/** Receipt codes avoid 0/O and 1/I so they are easy to read aloud and type. */
const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const receiptCode = () =>
  Array.from({ length: 10 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");

const receiptNotFound = () =>
  new ApiError(404, "RECEIPT_NOT_FOUND", "Recibo não encontrado.");

/** Fields an active receipt keeps as they were (FinanceEntry_ReceiptLock trigger). */
const LOCKED = [
  "amountCents",
  "status",
  "receivedOn",
  "description",
  "paymentMethod",
  "clientName",
  "clientId",
] as const;

const receiptActive = (receipt: ReceiptRecord, doing: string) =>
  new ApiError(
    409,
    "RECEIPT_ACTIVE",
    `Este valor tem o recibo Nº ${formatReceiptNumber(receipt.number)}. Para ${doing}, cancele o recibo antes.`,
  ).withDetails({ receiptId: receipt.id });

function receiptDto(row: ReceiptRecord): FinanceReceipt {
  return {
    id: row.id,
    entryId: row.entryId,
    number: row.number,
    code: row.code,
    amountCents: row.amountCents,
    paidOn: row.paidOn,
    description: row.description,
    payerName: row.payerName,
    payerDocument: row.payerDocument,
    paymentMethod: row.paymentMethod,
    issuerName: row.issuerName,
    issuerDocument: row.issuerDocument,
    city: row.city,
    state: row.state,
    issuedAt: row.issuedAt.toISOString(),
    canceledAt: row.canceledAt?.toISOString() ?? null,
    cancelReason: row.cancelReason,
  };
}

const receiptRef = (row: ReceiptRecord): FinanceReceiptRef => ({
  id: row.id,
  entryId: row.entryId,
  number: row.number,
});

function issuerDto(row: IssuerRecord): FinanceIssuer {
  return {
    name: row.name,
    document: row.document,
    city: row.city,
    state: row.state,
    version: row.version,
    updatedAt: row.updatedAt.toISOString(),
  };
}

const notEligible = () =>
  new ApiError(
    422,
    "REQUEST_NOT_ELIGIBLE",
    "Só é possível registrar valor de uma solicitação sua já concluída.",
    ["requestId"],
  );

function dto(row: EntryRecord): FinanceEntry {
  return {
    id: row.id,
    kind: row.kind,
    amountCents: row.amountCents,
    occurredOn: row.occurredOn,
    description: row.description,
    category: row.category,
    paymentMethod: row.paymentMethod,
    clientName: row.clientName,
    supplierName: row.supplierName,
    status: row.status,
    dueOn: row.dueOn,
    receivedOn: row.receivedOn,
    paidOn: row.paidOn,
    requestId: row.requestId,
    jobId: row.jobId,
    clientId: row.clientId,
    groupId: row.groupId,
    installment: row.installment,
    installments: row.installments,
    version: row.version,
    deletedAt: row.deletedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function contentOf(row: EntryRecord): EntryContent {
  return {
    amountCents: row.amountCents,
    occurredOn: row.occurredOn,
    description: row.description,
    category: row.category,
    paymentMethod: row.paymentMethod,
    clientName: row.clientName,
    clientId: row.clientId,
    supplierName: row.supplierName,
    status: row.status,
    dueOn: row.dueOn,
    receivedOn: row.receivedOn,
    paidOn: row.paidOn,
  };
}

/** Business validation shared with the app; reports every offending field. */
function validate(input: FinanceEntryInput, today: string) {
  const problems = financeEntryProblems(input, today);
  const fields = Object.keys(problems);
  if (fields.length)
    throw new ApiError(
      400,
      "VALIDATION_ERROR",
      "Confira os dados informados.",
      fields,
    ).withDetails({ problems });
}

@Injectable()
export class FinanceService {
  constructor(
    @Inject(FinanceRepository) private readonly repository: FinanceRepository,
  ) {}

  /**
   * Every call is one short transaction. Unique-key races (idempotency key,
   * one active income per request) are retried so the loser sees the winner's
   * result; anything unexpected becomes a generic 503 without details.
   */
  private async run<T>(
    userId: string,
    operation: (tx: FinanceTx, today: string) => Promise<T>,
    purge = false,
  ): Promise<T> {
    for (let attempt = 0; ; attempt++)
      try {
        // Expired trash is purged in its own transaction, so it is removed even
        // when the operation that follows is refused and rolled back.
        if (purge) await this.repository.transaction((tx) => tx.purgeExpired(userId));
        return await this.repository.transaction(async (tx) => {
          if (!(await tx.provider(userId)))
            throw new ApiError(
              403,
              "PROVIDER_REQUIRED",
              "O controle financeiro é exclusivo do perfil profissional.",
            );
          return operation(tx, financeToday(await tx.now()));
        });
      } catch (error) {
        if (error instanceof ApiError) throw error;
        const code =
          error && typeof error === "object" && "code" in error ? error.code : null;
        if ((code === "P2034" || code === "P2002") && attempt < 2) continue;
        if (code === "P2034" || code === "P2002")
          throw new ApiError(
            409,
            "CONCURRENT_UPDATE",
            "Houve uma alteração ao mesmo tempo. Atualize e tente de novo.",
          );
        throw new ApiError(
          503,
          "FINANCE_UNAVAILABLE",
          "O controle financeiro está temporariamente indisponível. Tente novamente.",
        );
      }
  }

  /**
   * Replays a write that already happened with the same key (same content):
   * returns the entry instead of applying it twice.
   */
  private async replay(
    tx: FinanceTx,
    userId: string,
    key: string,
    action: FinanceAction,
    hash: string,
  ): Promise<FinanceEntryDetail | null> {
    const previous = await tx.operation(userId, key);
    if (!previous) return null;
    if (previous.action !== action || previous.payloadHash !== hash) throw keyReused();
    const row = await tx.find(userId, previous.entryId);
    if (!row) throw keyReused();
    return this.detail(tx, userId, row);
  }

  private async detail(tx: FinanceTx, userId: string, row: EntryRecord): Promise<FinanceEntryDetail> {
    return {
      ...dto(row),
      receipts:
        row.kind === "INCOME" ? (await tx.entryReceipts(userId, row.id)).map(receiptDto) : [],
      revisions: (await tx.revisions(userId, row.id)).map((r) => ({
        action: r.action,
        version: r.version,
        amountCents: r.amountCents,
        status: r.status,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }

  /** Loads an entry the caller owns at the expected version. */
  private async current(tx: FinanceTx, userId: string, id: string, version: number) {
    const row = await tx.find(userId, id);
    if (!row) throw notFound();
    if (row.version !== version) throw versionConflict(row.version);
    return row;
  }

  private async write(
    tx: FinanceTx,
    userId: string,
    row: EntryRecord,
    action: FinanceAction,
    key: string,
    hash: string,
    patch: Parameters<FinanceTx["update"]>[3],
  ): Promise<FinanceEntryDetail> {
    return this.detail(tx, userId, await this.writeRow(tx, userId, row, action, key, hash, patch));
  }

  /** Applies a change at the expected version and records its revision. */
  private async writeRow(
    tx: FinanceTx,
    userId: string,
    row: EntryRecord,
    action: FinanceAction,
    key: string,
    hash: string,
    patch: Parameters<FinanceTx["update"]>[3],
  ): Promise<EntryRecord> {
    const next = await tx.update(userId, row.id, row.version, patch);
    if (!next) {
      const fresh = await tx.find(userId, row.id);
      if (!fresh) throw notFound();
      throw versionConflict(fresh.version);
    }
    await tx.append({
      ...contentOf(next),
      entryId: next.id,
      userId,
      action,
      version: next.version,
      idempotencyKey: key,
      payloadHash: hash,
    });
    return next;
  }

  create(userId: string, body: CreateEntryBody): Promise<FinanceEntryDetail> {
    const { idempotencyKey, ...input } = body;
    const hash = fingerprint({ action: "CREATE", ...linked(input) });
    return this.run(userId, async (tx, today) => {
      const replayed = await this.replay(tx, userId, idempotencyKey, "CREATE", hash);
      if (replayed) return replayed;
      validate(input as FinanceEntryInput, today);
      await this.checkLinks(tx, userId, [input as FinanceEntryInput]);
      await this.attachClient(tx, userId, input);
      const row = await tx.insert(userId, {
        ...(input as FinanceEntryInput),
        clientId: input.clientId,
        groupId: null,
        installment: null,
        installments: null,
      });
      await tx.append({
        ...contentOf(row),
        entryId: row.id,
        userId,
        action: "CREATE",
        version: row.version,
        idempotencyKey,
        payloadHash: hash,
      });
      return this.detail(tx, userId, row);
    }, true);
  }

  update(userId: string, id: string, body: UpdateEntryBody): Promise<FinanceEntryDetail> {
    const { idempotencyKey, version, ...input } = body;
    const hash = fingerprint({ action: "UPDATE", id, version, ...linked(input) });
    return this.run(userId, async (tx, today) => {
      const replayed = await this.replay(tx, userId, idempotencyKey, "UPDATE", hash);
      if (replayed) return replayed;
      const row = await this.current(tx, userId, id, version);
      if (row.deletedAt)
        throw new ApiError(409, "ENTRY_DELETED", "Restaure o lançamento antes de alterar.");
      validate(
        { ...input, kind: row.kind, requestId: row.requestId, jobId: row.jobId } as FinanceEntryInput,
        today,
      );
      await this.attachClient(tx, userId, input);
      const receipt = await this.activeReceipt(tx, userId, row);
      if (receipt) {
        // The same registered client keeps the name the receipt was issued
        // with, even if the client was renamed since.
        if (input.clientId && input.clientId === row.clientId) input.clientName = row.clientName;
        const content = input as EntryContent;
        if (LOCKED.some((field) => (content[field] ?? null) !== (row[field] ?? null)))
          throw receiptActive(receipt, "mudar o valor, a data, o cliente ou o que foi feito");
      }
      return this.write(tx, userId, row, "UPDATE", idempotencyKey, hash, input as EntryContent);
    }, true);
  }

  receive(userId: string, id: string, body: ReceiveEntryBody): Promise<FinanceEntryDetail> {
    const { idempotencyKey, version, receivedOn } = body;
    const hash = fingerprint({ action: "RECEIVE", id, version, receivedOn: receivedOn ?? null });
    return this.run(userId, async (tx, today) => {
      const replayed = await this.replay(tx, userId, idempotencyKey, "RECEIVE", hash);
      if (replayed) return replayed;
      const row = await this.current(tx, userId, id, version);
      if (row.deletedAt || row.kind !== "INCOME" || row.status !== "PENDING")
        throw new ApiError(409, "NOT_PENDING", "Este lançamento não está a receber.");
      const date = receivedOn ?? today;
      if (!isCalendarDate(date) || date < FINANCE_MIN_DATE || date > today)
        throw new ApiError(
          400,
          "VALIDATION_ERROR",
          "Confira os dados informados.",
          ["receivedOn"],
        ).withDetails({
          problems: { receivedOn: "Informe quando recebeu (hoje ou antes)." },
        });
      return this.write(tx, userId, row, "RECEIVE", idempotencyKey, hash, {
        status: "RECEIVED",
        receivedOn: date,
      });
    }, true);
  }

  remove(userId: string, id: string, body: VersionedBody): Promise<FinanceEntryDetail> {
    const { idempotencyKey, version } = body;
    const hash = fingerprint({ action: "DELETE", id, version });
    return this.run(userId, async (tx) => {
      const replayed = await this.replay(tx, userId, idempotencyKey, "DELETE", hash);
      if (replayed) return replayed;
      const row = await this.current(tx, userId, id, version);
      if (row.deletedAt)
        throw new ApiError(409, "ENTRY_DELETED", "Este lançamento já foi excluído.");
      const receipt = await this.activeReceipt(tx, userId, row);
      if (receipt) throw receiptActive(receipt, "excluir");
      return this.write(tx, userId, row, "DELETE", idempotencyKey, hash, {
        deletedAt: await tx.now(),
      });
    }, true);
  }

  restore(userId: string, id: string, body: VersionedBody): Promise<FinanceEntryDetail> {
    const { idempotencyKey, version } = body;
    const hash = fingerprint({ action: "RESTORE", id, version });
    return this.run(userId, async (tx) => {
      const replayed = await this.replay(tx, userId, idempotencyKey, "RESTORE", hash);
      if (replayed) return replayed;
      const row = await this.current(tx, userId, id, version);
      if (!row.deletedAt)
        throw new ApiError(409, "ENTRY_NOT_DELETED", "Este lançamento não está na lixeira.");
      if (row.requestId && row.kind === "INCOME") {
        const active = await tx.activeByRequest(userId, row.requestId);
        if (active)
          throw new ApiError(
            409,
            "REQUEST_ALREADY_REGISTERED",
            "Esta solicitação já tem outro valor registrado.",
          ).withDetails({ entryId: active.id });
      }
      return this.write(tx, userId, row, "RESTORE", idempotencyKey, hash, {
        deletedAt: null,
      });
    }, true);
  }

  pay(userId: string, id: string, body: PayEntryBody): Promise<FinanceEntryDetail> {
    const { idempotencyKey, version, paidOn } = body;
    const hash = fingerprint({ action: "PAY", id, version, paidOn: paidOn ?? null });
    return this.run(userId, async (tx, today) => {
      const replayed = await this.replay(tx, userId, idempotencyKey, "PAY", hash);
      if (replayed) return replayed;
      const row = await this.current(tx, userId, id, version);
      if (row.deletedAt || row.kind !== "EXPENSE" || row.status !== "PENDING")
        throw new ApiError(409, "NOT_PAYABLE", "Esta conta não está a pagar.");
      const date = paidOn ?? today;
      if (!isCalendarDate(date) || date < FINANCE_MIN_DATE || date > today)
        throw new ApiError(400, "VALIDATION_ERROR", "Confira os dados informados.", [
          "paidOn",
        ]).withDetails({ problems: { paidOn: "Informe quando pagou (hoje ou antes)." } });
      return this.write(tx, userId, row, "PAY", idempotencyKey, hash, {
        status: "PAID",
        paidOn: date,
      });
    }, true);
  }

  /** The active receipt of an income, if any. */
  private async activeReceipt(tx: FinanceTx, userId: string, row: EntryRecord) {
    if (row.kind !== "INCOME") return null;
    return (await tx.activeReceipts(userId, [row.id]))[0] ?? null;
  }

  /** "Dados do recibo" and what the app knows to fill them the first time. */
  issuer(userId: string): Promise<FinanceIssuerView> {
    return this.run(userId, async (tx) => {
      const row = await tx.issuer(userId);
      return { issuer: row && issuerDto(row), suggestion: await tx.issuerSuggestion(userId) };
    });
  }

  /**
   * Saves "Dados do recibo": the first time with version null, then at the
   * expected version. Sending the same data again after it applied returns it.
   * Receipts already issued keep the data they were issued with.
   */
  saveIssuer(userId: string, body: IssuerBody): Promise<FinanceIssuer> {
    const { version, ...input } = body;
    return this.run(userId, async (tx) => {
      const problems = financeIssuerProblems(input);
      const fields = Object.keys(problems);
      if (fields.length)
        throw new ApiError(400, "VALIDATION_ERROR", "Confira os dados informados.", fields).withDetails({
          problems,
        });
      const row = await tx.issuer(userId);
      const same =
        row &&
        row.name === input.name &&
        row.document === input.document &&
        row.city === input.city &&
        row.state === input.state;
      const conflict = (current: number) =>
        new ApiError(
          409,
          "VERSION_CONFLICT",
          "Os dados do recibo foram alterados em outro lugar. Atualize e tente de novo.",
        ).withDetails({ version: current });
      if (version === null) {
        if (!row) return issuerDto(await tx.insertIssuer(userId, input));
        if (same && row.version === 1) return issuerDto(row);
        throw conflict(row.version);
      }
      if (!row) throw conflict(0);
      if (same && row.version === version + 1) return issuerDto(row);
      if (row.version !== version) throw conflict(row.version);
      const next = await tx.updateIssuer(userId, version, input);
      if (!next) throw conflict(row.version);
      return issuerDto(next);
    });
  }

  /**
   * Issues the receipt of a received income, with a copy of what it says:
   * value, day received, what was done, who paid (the registered client, or
   * the name given here or typed on the income), how, and who received.
   * A retry with the same key returns the same receipt.
   */
  issueReceipt(userId: string, entryId: string, body: IssueReceiptBody): Promise<FinanceReceipt> {
    const { idempotencyKey, payerName, payerDocument } = body;
    const hash = fingerprint({ action: "RECEIPT", entryId, payerName, payerDocument });
    return this.run(userId, async (tx) => {
      const previous = await tx.receiptByKey(userId, idempotencyKey);
      if (previous) {
        if (previous.payloadHash !== hash || previous.entryId !== entryId) throw keyReused();
        return receiptDto(previous);
      }
      const row = await tx.find(userId, entryId);
      if (!row) throw notFound();
      if (row.deletedAt)
        throw new ApiError(409, "ENTRY_DELETED", "Restaure o lançamento antes de emitir o recibo.");
      if (row.kind !== "INCOME" || row.status !== "RECEIVED" || !row.receivedOn)
        throw new ApiError(
          409,
          "NOT_RECEIVED",
          "Só dá para emitir recibo de um valor já recebido. Marque como recebido primeiro.",
        );
      const active = await this.activeReceipt(tx, userId, row);
      if (active)
        throw new ApiError(
          409,
          "RECEIPT_ALREADY_ISSUED",
          `Este valor já tem o recibo Nº ${formatReceiptNumber(active.number)}.`,
        ).withDetails({ receiptId: active.id });
      const issuer = await tx.issuer(userId);
      if (!issuer)
        throw new ApiError(
          409,
          "ISSUER_REQUIRED",
          "Preencha os dados do recibo (seu nome e cidade) antes de emitir.",
        );
      const client = row.clientId ? await tx.findClient(userId, row.clientId) : null;
      const payer = client
        ? { name: client.name, document: client.document }
        : { name: payerName ?? row.clientName, document: payerDocument };
      if (!payer.name)
        throw new ApiError(422, "PAYER_REQUIRED", "Escreva o nome de quem pagou.", ["payerName"]);
      const problems = financeClientProblems({ name: payer.name, document: payer.document });
      if (problems.name || problems.document)
        throw new ApiError(
          400,
          "VALIDATION_ERROR",
          "Confira os dados informados.",
          [...(problems.name ? ["payerName"] : []), ...(problems.document ? ["payerDocument"] : [])],
        ).withDetails({
          problems: {
            ...(problems.name ? { payerName: problems.name } : {}),
            ...(problems.document ? { payerDocument: problems.document } : {}),
          },
        });
      return receiptDto(
        await tx.insertReceipt(userId, {
          entryId: row.id,
          number: await tx.nextReceiptNumber(userId),
          code: receiptCode(),
          amountCents: row.amountCents,
          paidOn: row.receivedOn,
          description: row.description,
          payerName: payer.name,
          payerDocument: payer.document,
          paymentMethod: row.paymentMethod,
          issuerName: issuer.name,
          issuerDocument: issuer.document,
          city: issuer.city,
          state: issuer.state,
          idempotencyKey,
          payloadHash: hash,
        }),
      );
    });
  }

  receipt(userId: string, id: string): Promise<FinanceReceipt> {
    return this.run(userId, async (tx) => {
      const row = await tx.findReceipt(userId, id);
      if (!row) throw receiptNotFound();
      return receiptDto(row);
    });
  }

  /**
   * Cancels a receipt, once; it stays with its number, marked as canceled.
   * Canceling again returns it as it is. The income can then be changed.
   */
  cancelReceipt(userId: string, id: string, body: CancelReceiptBody): Promise<FinanceReceipt> {
    const { reason } = body;
    return this.run(userId, async (tx) => {
      const row = await tx.findReceipt(userId, id);
      if (!row) throw receiptNotFound();
      if (row.canceledAt) return receiptDto(row);
      if (reason !== null && (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(reason) || reason.length > FINANCE_CANCEL_REASON_MAX))
        throw new ApiError(400, "VALIDATION_ERROR", "Confira os dados informados.", ["reason"]).withDetails({
          problems: { reason: `Escreva o motivo em uma linha, com até ${FINANCE_CANCEL_REASON_MAX} caracteres.` },
        });
      const next = await tx.cancelReceipt(userId, id, await tx.now(), reason);
      if (!next) {
        const fresh = await tx.findReceipt(userId, id);
        if (!fresh) throw receiptNotFound();
        return receiptDto(fresh);
      }
      return receiptDto(next);
    });
  }

  /**
   * A registered client must be this provider's; its current name is copied
   * to clientName, so lists and history show who it was on that day.
   */
  private async attachClient(
    tx: FinanceTx,
    userId: string,
    input: { clientId?: string | null; clientName: string | null },
  ) {
    if (!input.clientId) return;
    const client = await tx.findClient(userId, input.clientId);
    if (!client) throw clientNotFound();
    input.clientName = client.name;
  }

  /**
   * "Cliente pagou": several incomes to receive marked as received on the
   * same day, all or none. Each one gets its own RECEIVE revision under a key
   * derived from the request's, so a retry returns the same entries.
   */
  receiveMany(userId: string, body: ReceiveManyBody): Promise<FinanceReceiveManyResult> {
    const { idempotencyKey, receivedOn, items } = body;
    const hash = fingerprint({ action: "RECEIVE_MANY", receivedOn: receivedOn ?? null, items });
    return this.run(userId, async (tx, today) => {
      const first = await tx.operation(userId, derivedKey(idempotencyKey, 0));
      if (first) {
        if (first.action !== "RECEIVE" || first.payloadHash !== hash) throw keyReused();
        const rows: FinanceEntry[] = [];
        for (const [index, item] of items.entries()) {
          const operation =
            index === 0 ? first : await tx.operation(userId, derivedKey(idempotencyKey, index));
          const row = operation && (await tx.find(userId, operation.entryId));
          if (!row || operation.payloadHash !== hash || row.id !== item.id) throw keyReused();
          rows.push(dto(row));
        }
        return { items: rows };
      }
      if (new Set(items.map((item) => item.id)).size !== items.length)
        throw new ApiError(400, "VALIDATION_ERROR", "Confira os dados informados.", ["items"]);
      const date = receivedOn ?? today;
      if (!isCalendarDate(date) || date < FINANCE_MIN_DATE || date > today)
        throw new ApiError(400, "VALIDATION_ERROR", "Confira os dados informados.", [
          "receivedOn",
        ]).withDetails({ problems: { receivedOn: "Informe quando recebeu (hoje ou antes)." } });
      const rows: FinanceEntry[] = [];
      for (const [index, item] of items.entries()) {
        const row = await this.current(tx, userId, item.id, item.version);
        if (row.deletedAt || row.kind !== "INCOME" || row.status !== "PENDING")
          throw new ApiError(409, "NOT_PENDING", "Um destes valores não está mais a receber. Atualize.");
        const next = await this.writeRow(
          tx,
          userId,
          row,
          "RECEIVE",
          derivedKey(idempotencyKey, index),
          hash,
          { status: "RECEIVED", receivedOn: date },
        );
        rows.push(dto(next));
      }
      return { items: rows };
    }, true);
  }

  /** Registers a client; a retry returns the same one. One client per CPF/CNPJ. */
  createClient(userId: string, body: CreateClientBody): Promise<FinanceClient> {
    const { idempotencyKey, name, document } = body;
    const hash = fingerprint({ action: "CLIENT", name, document });
    return this.run(userId, async (tx) => {
      const previous = await tx.clientByKey(userId, idempotencyKey);
      if (previous) {
        if (previous.payloadHash !== hash) throw keyReused();
        return clientDto(previous);
      }
      clientProblems({ name, document });
      await this.uniqueDocument(tx, userId, document, null);
      return clientDto(
        await tx.insertClient(userId, { name, document, idempotencyKey, payloadHash: hash }),
      );
    });
  }

  /**
   * Fixes a client's name or CPF/CNPJ. Entries keep the name they were saved
   * with. Sending the same change again after it applied returns the client.
   */
  updateClient(userId: string, id: string, body: UpdateClientBody): Promise<FinanceClient> {
    const { version, name, document } = body;
    return this.run(userId, async (tx) => {
      const row = await tx.findClient(userId, id);
      if (!row) throw new ApiError(404, "FINANCE_NOT_FOUND", "Cliente não encontrado.");
      if (row.version === version + 1 && row.name === name && row.document === document)
        return clientDto(row);
      if (row.version !== version)
        throw new ApiError(
          409,
          "VERSION_CONFLICT",
          "Este cliente foi alterado em outro lugar. Atualize e tente de novo.",
        ).withDetails({ version: row.version });
      clientProblems({ name, document });
      await this.uniqueDocument(tx, userId, document, id);
      const next = await tx.updateClient(userId, id, version, { name, document });
      if (!next) throw versionConflict(row.version);
      return clientDto(next);
    });
  }

  private async uniqueDocument(tx: FinanceTx, userId: string, document: string | null, self: string | null) {
    if (!document) return;
    const other = await tx.clientByDocument(userId, document);
    if (other && other.id !== self)
      throw new ApiError(
        409,
        "CLIENT_DOCUMENT_TAKEN",
        `Este CPF/CNPJ já está cadastrado para ${other.name}.`,
        ["document"],
      ).withDetails({ clientId: other.id });
  }

  /** Registered clients, A–Z. */
  clients(userId: string): Promise<FinanceClient[]> {
    return this.run(userId, async (tx) =>
      (await tx.clients(userId, FINANCE_CLIENTS_MAX)).map(clientDto),
    );
  }

  /**
   * Requests must be this provider's completed ones, with one active income
   * each; an outside service must be one of this provider's.
   */
  private async checkLinks(tx: FinanceTx, userId: string, items: NewEntry[] | FinanceEntryInput[]) {
    const checked = new Set<string>();
    const incomes = new Set<string>();
    const jobs = new Set<string>();
    for (const item of items) {
      if (item.jobId && !jobs.has(item.jobId)) {
        if (!(await tx.findJob(userId, item.jobId))) throw jobNotFound();
        jobs.add(item.jobId);
      }
      if (!item.requestId) continue;
      if (!checked.has(item.requestId)) {
        if (!(await tx.completedRequest(userId, item.requestId))) throw notEligible();
        checked.add(item.requestId);
      }
      if (item.kind !== "INCOME") continue;
      const existing = incomes.has(item.requestId)
        ? true
        : await tx.activeByRequest(userId, item.requestId);
      if (existing)
        throw new ApiError(
          409,
          "REQUEST_ALREADY_REGISTERED",
          "Esta solicitação já tem um valor registrado.",
        ).withDetails(existing === true ? {} : { entryId: existing.id });
      incomes.add(item.requestId);
    }
  }

  /**
   * Writes several entries as one unit under derived keys. A repeat of the
   * same request returns the same entries; different content is refused.
   */
  private async insertMany(
    tx: FinanceTx,
    userId: string,
    key: string,
    hash: string,
    items: NewEntry[],
  ): Promise<FinanceBatchResult> {
    const rows: EntryRecord[] = [];
    for (const [index, item] of items.entries()) {
      const row = await tx.insert(userId, item);
      await tx.append({
        ...contentOf(row),
        entryId: row.id,
        userId,
        action: "CREATE",
        version: row.version,
        idempotencyKey: derivedKey(key, index),
        payloadHash: hash,
      });
      rows.push(row);
    }
    return { items: rows.map(dto) };
  }

  private async replayMany(
    tx: FinanceTx,
    userId: string,
    key: string,
    hash: string,
    count: number,
  ): Promise<FinanceBatchResult | null> {
    const first = await tx.operation(userId, derivedKey(key, 0));
    if (!first) return null;
    if (first.action !== "CREATE" || first.payloadHash !== hash) throw keyReused();
    const rows: EntryRecord[] = [];
    for (let index = 0; index < count; index++) {
      const operation = index === 0 ? first : await tx.operation(userId, derivedKey(key, index));
      const row = operation && (await tx.find(userId, operation.entryId));
      if (!row || operation.payloadHash !== hash) throw keyReused();
      rows.push(row);
    }
    return { items: rows.map(dto) };
  }

  /** "Adicionar outro gasto": up to FINANCE_BATCH_MAX entries, all or none. */
  createBatch(userId: string, body: BatchBody): Promise<FinanceBatchResult> {
    const { idempotencyKey, items } = body;
    const hash = fingerprint({ action: "BATCH", items: items.map(linked) });
    return this.run(userId, async (tx, today) => {
      const replayed = await this.replayMany(tx, userId, idempotencyKey, hash, items.length);
      if (replayed) return replayed;
      const problems = items.map((item) => financeEntryProblems(item as FinanceEntryInput, today));
      const bad = problems.findIndex((p) => Object.keys(p).length > 0);
      if (bad >= 0)
        throw new ApiError(400, "VALIDATION_ERROR", "Confira os dados informados.", [
          `items.${bad}`,
        ]).withDetails({ item: bad, problems: problems[bad] });
      const rows: NewEntry[] = items.map((item) => ({
        ...(item as FinanceEntryInput),
        clientId: item.clientId,
        groupId: null,
        installment: null,
        installments: null,
      }));
      await this.checkLinks(tx, userId, rows);
      for (const row of rows) await this.attachClient(tx, userId, row);
      return this.insertMany(tx, userId, idempotencyKey, hash, rows);
    }, true);
  }

  /**
   * A purchase paid later in monthly installments: the total is split into
   * whole centavos that add up exactly, one payable per month.
   */
  createInstallments(userId: string, body: InstallmentsBody): Promise<FinanceBatchResult> {
    const { idempotencyKey, installments, ...entry } = body;
    const hash = fingerprint({ action: "INSTALLMENTS", installments, entry: linked(entry) });
    return this.run(userId, async (tx, today) => {
      const replayed = await this.replayMany(tx, userId, idempotencyKey, hash, installments);
      if (replayed) return replayed;
      const input: FinanceEntryInput & { clientId: null } = {
        ...(entry as Omit<FinanceEntryInput, "kind" | "status" | "receivedOn" | "paidOn">),
        clientId: null,
        kind: "EXPENSE",
        status: "PENDING",
        receivedOn: null,
        paidOn: null,
      };
      const problems = financeEntryProblems(input, today);
      if (input.amountCents < installments && !problems.amountCents)
        problems.amountCents = "O valor é menor que o número de parcelas.";
      const due = installmentDueDates(input.dueOn ?? "", installments);
      if (!problems.dueOn && due.some((date) => !isCalendarDate(date) || date > "2099-12-31"))
        problems.dueOn = "A última parcela passa do limite de datas.";
      if (Object.keys(problems).length)
        throw new ApiError(400, "VALIDATION_ERROR", "Confira os dados informados.", Object.keys(problems)).withDetails({ problems });
      const groupId = randomUUID();
      const rows: NewEntry[] = splitInstallments(input.amountCents, installments).map(
        (amountCents, index) => ({
          ...input,
          amountCents,
          dueOn: due[index],
          groupId,
          installment: index + 1,
          installments,
        }),
      );
      await this.checkLinks(tx, userId, rows);
      return this.insertMany(tx, userId, idempotencyKey, hash, rows);
    }, true);
  }

  get(userId: string, id: string): Promise<FinanceEntryDetail> {
    return this.run(userId, async (tx) => {
      const row = await tx.find(userId, id);
      if (!row) throw notFound();
      return this.detail(tx, userId, row);
    });
  }

  byRequest(userId: string, requestId: string): Promise<FinanceEntryDetail> {
    return this.run(userId, async (tx) => {
      const row = await tx.activeByRequest(userId, requestId);
      if (!row) throw notFound();
      return this.detail(tx, userId, row);
    });
  }

  list(userId: string, month: string, page: number): Promise<FinancePage> {
    return this.run(userId, async (tx) => {
      // One extra row tells whether another page exists.
      const rows = await tx.list(
        userId,
        monthBounds(month),
        (page - 1) * FINANCE_PAGE_SIZE,
        FINANCE_PAGE_SIZE + 1,
      );
      return {
        items: rows.slice(0, FINANCE_PAGE_SIZE).map(dto),
        nextPage: rows.length > FINANCE_PAGE_SIZE ? page + 1 : null,
      };
    });
  }

  /** Open entries of one kind: a receber (INCOME) or a pagar (EXPENSE). */
  open(userId: string, kind: FinanceKind): Promise<FinanceEntry[]> {
    return this.run(userId, async (tx) =>
      (await tx.open(userId, kind, LIST_LIMIT)).map(dto),
    );
  }

  /** "Lucro por serviço": the income and expenses linked to one request. */
  requestLedger(userId: string, requestId: string): Promise<FinanceRequestLedger> {
    return this.run(userId, async (tx) => {
      const rows = (await tx.requestEntries(userId, requestId, LIST_LIMIT)).map(dto);
      const income = rows.find((row) => row.kind === "INCOME") ?? null;
      return {
        income,
        expenses: rows.filter((row) => row.kind === "EXPENSE"),
        receipts: (await tx.activeReceipts(userId, income ? [income.id] : [])).map(receiptRef),
      };
    });
  }

  /** Creates a service done outside the app; a retry returns the same one. */
  createJob(userId: string, body: CreateJobBody): Promise<FinanceJob> {
    const { idempotencyKey, name } = body;
    const hash = fingerprint({ action: "JOB", name });
    return this.run(userId, async (tx) => {
      const previous = await tx.jobByKey(userId, idempotencyKey);
      if (previous) {
        if (previous.payloadHash !== hash) throw keyReused();
        return jobDto(previous, (await jobClientNames(tx, userId)).get(previous.id) ?? null);
      }
      const problem = financeJobNameProblem(name);
      if (problem)
        throw new ApiError(400, "VALIDATION_ERROR", "Confira os dados informados.", [
          "name",
        ]).withDetails({ problems: { name: problem } });
      return jobDto(await tx.insertJob(userId, { name, idempotencyKey, payloadHash: hash }));
    });
  }

  /** Outside services to choose from, newest first. */
  jobs(userId: string): Promise<FinanceJob[]> {
    return this.run(userId, async (tx) => {
      const clients = await jobClientNames(tx, userId);
      return (await tx.jobs(userId, LIST_LIMIT)).map((job) =>
        jobDto(job, clients.get(job.id) ?? null),
      );
    });
  }

  /** Everything noted for one outside service. */
  jobLedger(userId: string, jobId: string): Promise<FinanceJobLedger> {
    return this.run(userId, async (tx) => {
      const job = await tx.findJob(userId, jobId);
      if (!job) throw new ApiError(404, "FINANCE_NOT_FOUND", "Serviço não encontrado.");
      const rows = (await tx.jobEntries(userId, jobId, LIST_LIMIT)).map(dto);
      const clients = await jobClientNames(tx, userId);
      const incomes = rows.filter((row) => row.kind === "INCOME");
      return {
        job: jobDto(job, clients.get(job.id) ?? null),
        incomes,
        expenses: rows.filter((row) => row.kind === "EXPENSE"),
        receipts: (await tx.activeReceipts(userId, incomes.map((row) => row.id))).map(receiptRef),
      };
    });
  }

  /** Completed requests of the app that income or expenses can be linked to. */
  linkableRequests(userId: string): Promise<FinanceLinkableRequest[]> {
    return this.run(userId, async (tx) =>
      (await tx.completedRequests(userId, LIST_LIMIT)).map((row) => ({
        id: row.id,
        title: row.title,
        clientName: row.clientName,
        completedOn: financeToday(row.completedAt),
      })),
    );
  }

  /**
   * "Serviços": every completed request with something noted and every
   * outside service, with what came in, what went out and what was left.
   */
  services(userId: string): Promise<FinanceServiceSummary[]> {
    return this.run(userId, async (tx) => {
      const totals = await tx.linkTotals(userId, LIST_LIMIT);
      const jobs = await tx.jobs(userId, LIST_LIMIT);
      const requests = await tx.requestsByIds(
        userId,
        totals.flatMap((t) => (t.requestId ? [t.requestId] : [])),
      );
      const titles = new Map(requests.map((r) => [r.id, r.title]));
      const requestClients = new Map(requests.map((r) => [r.id, r.clientName]));
      const names = new Map(jobs.map((j) => [j.id, j.name]));
      const jobClients = await jobClientNames(tx, userId);
      const items: FinanceServiceSummary[] = [];
      /** When each service was registered: the newest shows first. */
      const registered = new Map<string, number>();
      const created = new Map(jobs.map((j) => [j.id, j.createdAt.getTime()]));
      for (const t of totals) {
        const title = t.requestId ? titles.get(t.requestId) : t.jobId ? names.get(t.jobId) : undefined;
        if (!title) continue;
        items.push({
          type: t.requestId ? "REQUEST" : "JOB",
          id: (t.requestId ?? t.jobId)!,
          title,
          clientName:
            (t.requestId ? requestClients.get(t.requestId) : jobClients.get(t.jobId!)) || null,
          lastOn: t.lastOn,
          incomeCents: t.incomeCents,
          expenseCents: t.expenseCents,
          balanceCents: t.incomeCents - t.expenseCents,
          entries: t.entries,
          pending: t.pending > 0,
        });
        // An outside service was registered when it was created; a request, at its first value.
        registered.set(
          (t.requestId ?? t.jobId)!,
          (t.jobId && created.get(t.jobId)) || t.createdAt.getTime(),
        );
      }
      // An outside service with nothing noted yet still shows, to be filled in.
      for (const job of jobs)
        if (!totals.some((t) => t.jobId === job.id))
          items.push({
            type: "JOB",
            id: job.id,
            title: job.name,
            clientName: null,
            lastOn: financeToday(job.createdAt),
            incomeCents: 0,
            expenseCents: 0,
            balanceCents: 0,
            entries: 0,
            pending: false,
          });
      const at = (item: FinanceServiceSummary) => registered.get(item.id) ?? created.get(item.id) ?? 0;
      return items.sort(
        (a, b) =>
          at(b) - at(a) ||
          b.lastOn.localeCompare(a.lastOn) ||
          a.title.localeCompare(b.title, "pt-BR"),
      );
    });
  }

  trash(userId: string): Promise<FinanceEntry[]> {
    return this.run(userId, async (tx) =>
      (await tx.trash(userId, LIST_LIMIT)).map(dto),
    );
  }

  summary(userId: string, month: string): Promise<FinanceSummary> {
    return this.run(userId, async (tx, today) => {
      const previousMonth = addMonths(month, -1);
      const current = monthBounds(month);
      const previous = monthBounds(previousMonth);
      const year = { start: `${month.slice(0, 4)}-01-01`, end: current.end };
      const totals = await tx.totals(userId, { month: current, previous, year, today });
      return {
        month,
        today,
        receivedCents: totals.receivedCents,
        expenseCents: totals.expenseCents,
        balanceCents: totals.receivedCents - totals.expenseCents,
        pendingCents: totals.pendingCents,
        pendingCount: totals.pendingCount,
        overdueCents: totals.overdueCents,
        overdueCount: totals.overdueCount,
        payableCents: totals.payableCents,
        payableCount: totals.payableCount,
        overduePayableCents: totals.overduePayableCents,
        overduePayableCount: totals.overduePayableCount,
        expensesByCategory: await tx.expensesByCategory(userId, current),
        previous: {
          month: previousMonth,
          receivedCents: totals.previousReceivedCents,
          expenseCents: totals.previousExpenseCents,
          balanceCents: totals.previousReceivedCents - totals.previousExpenseCents,
        },
        yearToDate: {
          receivedCents: totals.yearReceivedCents,
          expenseCents: totals.yearExpenseCents,
          balanceCents: totals.yearReceivedCents - totals.yearExpenseCents,
        },
      };
    }, true);
  }
}

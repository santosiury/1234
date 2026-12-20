import {
  FinanceApi,
  isFinanceDetail,
  isFinanceIssuer,
  isFinanceJob,
  isFinanceReceipt,
  isFinanceSummary,
  isJobLedger,
} from "../src/finance/api";
import { MarketplaceHttp } from "../src/marketplace/api";
import { SessionManager } from "../src/auth/session-manager";
import { AuthFailure } from "../src/auth/api";
import { FakeAuthApi, FakeStorage, user } from "./support/auth-fakes";
import type { FinanceEntryDetail, FinanceIssuer, FinanceReceipt, FinanceSummary } from "@omini/shared";

const JOB = "60000000-0000-4000-8000-000000000001";
const entry: FinanceEntryDetail = {
  id: "90000000-0000-4000-8000-000000000001",
  kind: "INCOME",
  amountCents: 15000,
  occurredOn: "2026-12-17",
  description: "Instalação de chuveiro",
  category: "SERVICE",
  paymentMethod: "PIX",
  clientName: null,
  supplierName: null,
  status: "RECEIVED",
  dueOn: null,
  receivedOn: "2026-12-17",
  paidOn: null,
  requestId: null,
  jobId: null,
  groupId: null,
  installment: null,
  installments: null,
  version: 1,
  deletedAt: null,
  createdAt: "2026-12-17T12:00:00.000Z",
  updatedAt: "2026-12-17T12:00:00.000Z",
  revisions: [
    {
      action: "CREATE",
      version: 1,
      amountCents: 15000,
      status: "RECEIVED",
      createdAt: "2026-12-17T12:00:00.000Z",
    },
  ],
};
const summary: FinanceSummary = {
  month: "2026-12",
  today: "2026-12-17",
  receivedCents: 2_499_999_975,
  expenseCents: 0,
  balanceCents: 2_499_999_975,
  pendingCents: 0,
  pendingCount: 0,
  overdueCents: 0,
  overdueCount: 0,
  payableCents: 0,
  payableCount: 0,
  overduePayableCents: 0,
  overduePayableCount: 0,
  expensesByCategory: [],
  previous: { month: "2026-11", receivedCents: 0, expenseCents: 10, balanceCents: -10 },
  yearToDate: { receivedCents: 2_499_999_975, expenseCents: 10, balanceCents: 2_499_999_965 },
};

afterEach(() => jest.restoreAllMocks());

test("a finance call kept from a previous login never reaches HTTP", async () => {
  const auth = new FakeAuthApi();
  auth.value.profiles = { client: false, provider: true };
  const manager = new SessionManager(auth, new FakeStorage());
  await manager.login(user.email, "fixture");
  const retained = new FinanceApi(manager);
  await manager.logout();
  await manager.login(user.email, "fixture");
  const http = jest
    .spyOn(MarketplaceHttp.prototype, "request")
    .mockRejectedValue(Error("stale call reached HTTP"));
  for (const operation of [
    () => retained.summary("2026-12"),
    () => retained.create("60000000-0000-4000-8000-000000000001", entry),
    () => retained.remove(entry.id, "60000000-0000-4000-8000-000000000002", 1),
  ])
    await expect(operation()).rejects.toMatchObject({ code: "ACCOUNT_CHANGED" });
  expect(http).not.toHaveBeenCalled();
});

test("API codes become plain messages and keep their code for the screen", async () => {
  const manager = new SessionManager(new FakeAuthApi(), new FakeStorage());
  await manager.login(user.email, "fixture");
  const api = new FinanceApi(manager);
  jest
    .spyOn(MarketplaceHttp.prototype, "request")
    .mockRejectedValue(new AuthFailure(409, "VERSION_CONFLICT", "server text"));
  const error = await api.get(entry.id).catch((cause: unknown) => cause);
  expect(error).toBeInstanceOf(AuthFailure);
  expect(error).toMatchObject({ code: "VERSION_CONFLICT", status: 409 });
  expect((error as Error).message).toMatch(/alterado em outro aparelho/);
});

test("requests carry the exact path, method and body", async () => {
  const manager = new SessionManager(new FakeAuthApi(), new FakeStorage());
  await manager.login(user.email, "fixture");
  const api = new FinanceApi(manager);
  const http = jest.spyOn(MarketplaceHttp.prototype, "request").mockResolvedValue(entry);
  await api.receive(entry.id, "k1", 3);
  await api.update(entry.id, "k2", 4, {
    amountCents: 1,
    occurredOn: "2026-12-01",
    description: "x",
    category: "SERVICE",
    paymentMethod: null,
    clientName: null,
    supplierName: null,
    status: "RECEIVED",
    dueOn: null,
    receivedOn: "2026-12-01",
    paidOn: null,
  });
  await api.pay(entry.id, "k3", 5);
  await api.createInstallments("k4", {
    amountCents: 100000,
    occurredOn: "2026-12-15",
    description: "Furadeira",
    category: "TOOLS",
    paymentMethod: null,
    supplierName: "Ferragens Centro",
    requestId: null,
    jobId: null,
    dueOn: "2027-01-10",
    installments: 3,
  }).catch(() => undefined);
  await api.createBatch("k5", [entry]).catch(() => undefined);
  await api.requestLedger("70000000-0000-4000-8000-000000000001").catch(() => undefined);
  await api.payables().catch(() => undefined);
  await api.createJob("k6", "Reforma do banheiro").catch(() => undefined);
  await api.jobLedger(JOB).catch(() => undefined);
  await api.jobs().catch(() => undefined);
  await api.services().catch(() => undefined);
  await api.linkableRequests().catch(() => undefined);
  expect(http.mock.calls.map(([path, method, body]) => [path, method, body])).toEqual([
    [`finance/entries/${entry.id}/receive`, "POST", { idempotencyKey: "k1", version: 3 }],
    [
      `finance/entries/${entry.id}`,
      "PATCH",
      expect.objectContaining({ idempotencyKey: "k2", version: 4, amountCents: 1, paidOn: null }),
    ],
    [`finance/entries/${entry.id}/pay`, "POST", { idempotencyKey: "k3", version: 5 }],
    [
      "finance/entries/installments",
      "POST",
      expect.objectContaining({ idempotencyKey: "k4", installments: 3, dueOn: "2027-01-10" }),
    ],
    ["finance/entries/batch", "POST", { idempotencyKey: "k5", items: [entry] }],
    ["finance/requests/70000000-0000-4000-8000-000000000001", "GET", undefined],
    ["finance/payables", "GET", undefined],
    ["finance/jobs", "POST", { idempotencyKey: "k6", name: "Reforma do banheiro" }],
    [`finance/jobs/${JOB}`, "GET", undefined],
    ["finance/jobs", "GET", undefined],
    ["finance/services", "GET", undefined],
    ["finance/requests", "GET", undefined],
  ]);
});

test("outside services and Serviços are validated before they are shown", () => {
  const job = { id: JOB, name: "Reforma do banheiro", createdAt: "2026-12-17T12:00:00.000Z", clientName: null };
  expect(isFinanceJob(job)).toBe(true);
  // Who it was for comes from its incomes: a name, or null while there is none.
  expect(isFinanceJob({ ...job, clientName: "Dona Maria" })).toBe(true);
  expect(isFinanceJob({ ...job, clientName: "" })).toBe(false);
  expect(isFinanceJob({ ...job, clientName: "x".repeat(121) })).toBe(false);
  expect(isFinanceJob({ id: JOB, name: "Reforma do banheiro", createdAt: "2026-12-17T12:00:00.000Z" })).toBe(false);
  expect(isFinanceJob({ ...job, name: "" })).toBe(false);
  expect(isFinanceJob({ ...job, name: "x".repeat(81) })).toBe(false);
  // An entry tied to an outside service; never to both a request and a service.
  expect(isFinanceDetail({ ...entry, jobId: JOB })).toBe(true);
  expect(isFinanceDetail({ ...entry, jobId: "not-a-uuid" })).toBe(false);
  expect(
    isFinanceDetail({ ...entry, jobId: JOB, requestId: "70000000-0000-4000-8000-000000000001" }),
  ).toBe(false);
  // "Onde comprou?" is for expenses only.
  const bill = {
    ...entry,
    kind: "EXPENSE",
    category: "MATERIAL",
    status: "PAID",
    receivedOn: null,
    paidOn: "2026-12-17",
    supplierName: "Elétrica Silva",
  };
  expect(isFinanceDetail(bill)).toBe(true);
  expect(isFinanceDetail({ ...bill, supplierName: "" })).toBe(false);
  expect(isFinanceDetail({ ...entry, supplierName: "Elétrica Silva" })).toBe(false);
  // An older API without jobId still works.
  const older: Record<string, unknown> = { ...entry };
  delete older.jobId;
  delete older.supplierName;
  expect(isFinanceDetail(older)).toBe(true);
  expect(isJobLedger({ job, incomes: [entry], expenses: [] })).toBe(true);
  expect(isJobLedger({ job, incomes: [], expenses: [entry] })).toBe(false);
});

test("response validation accepts the contract and refuses anything else", () => {
  expect(isFinanceDetail(entry)).toBe(true);
  expect(isFinanceSummary(summary)).toBe(true);
  // Money is always an integer number of centavos.
  expect(isFinanceDetail({ ...entry, amountCents: 150.5 })).toBe(false);
  expect(isFinanceDetail({ ...entry, amountCents: "15000" })).toBe(false);
  // Income is received, expenses are paid; both may be pending.
  expect(isFinanceDetail({ ...entry, status: "PAID" })).toBe(false);
  expect(isFinanceDetail({ ...entry, kind: "EXPENSE", category: "MATERIAL" })).toBe(false);
  const bill = {
    ...entry,
    kind: "EXPENSE",
    category: "TOOLS",
    status: "PENDING",
    receivedOn: null,
    dueOn: "2027-02-10",
    groupId: "80000000-0000-4000-8000-000000000001",
    installment: 2,
    installments: 3,
  };
  expect(isFinanceDetail(bill)).toBe(true);
  expect(isFinanceDetail({ ...bill, installment: 4 })).toBe(false);
  expect(isFinanceDetail({ ...bill, installments: 13, installment: 1 })).toBe(false);
  expect(isFinanceDetail({ ...bill, groupId: null })).toBe(false);
  expect(isFinanceDetail({ ...bill, paidOn: "2026-13-01" })).toBe(false);
  expect(isFinanceSummary({ ...summary, payableCents: -1 })).toBe(false);
  expect(isFinanceDetail({ ...entry, category: "MATERIAL" })).toBe(false);
  expect(isFinanceDetail({ ...entry, occurredOn: "2026-02-30" })).toBe(false);
  expect(isFinanceDetail({ ...entry, revisions: [{ action: "HACK" }] })).toBe(false);
  expect(isFinanceSummary({ ...summary, receivedCents: -1 })).toBe(false);
  expect(isFinanceSummary({ ...summary, balanceCents: 1.5 })).toBe(false);
  expect(isFinanceSummary({ ...summary, month: "2026-13" })).toBe(false);
});

const receipt: FinanceReceipt = {
  id: "a0000000-0000-4000-8000-000000000001",
  entryId: entry.id,
  number: 1,
  code: "ABCDE23456",
  amountCents: 15000,
  paidOn: "2026-12-17",
  description: "Instalação de chuveiro",
  payerName: "Maria Souza",
  payerDocument: "52998224725",
  paymentMethod: "PIX",
  issuerName: "Ana Eletricista",
  issuerDocument: null,
  city: "Araranguá",
  state: "SC",
  issuedAt: "2026-12-17T13:00:00.000Z",
  canceledAt: null,
  cancelReason: null,
};
const issuer: FinanceIssuer = {
  name: "Ana Eletricista",
  document: "11222333000181",
  city: "Araranguá",
  state: "SC",
  version: 1,
  updatedAt: "2026-12-17T12:00:00.000Z",
};

test("receipts and the receipt data are validated before they are shown", () => {
  expect(isFinanceReceipt(receipt)).toBe(true);
  expect(isFinanceReceipt({ ...receipt, canceledAt: "2026-12-18T10:00:00.000Z", cancelReason: "Valor errado" })).toBe(true);
  for (const bad of [
    { number: 0 },
    { code: "abc" },
    { amountCents: 0 },
    { paidOn: "2026-02-30" },
    { payerName: "" },
    { payerDocument: "11111111111" },
    { paymentMethod: "CHEQUE" },
    { state: "sc" },
    { issuedAt: "ontem" },
    // A reason only comes with a cancellation.
    { cancelReason: "Valor errado" },
  ])
    expect(isFinanceReceipt({ ...receipt, ...bad })).toBe(false);
  expect(isFinanceIssuer(issuer)).toBe(true);
  expect(isFinanceIssuer({ ...issuer, document: null })).toBe(true);
  for (const bad of [{ name: "" }, { document: "11222333000180" }, { state: "Santa Catarina" }, { version: 0 }])
    expect(isFinanceIssuer({ ...issuer, ...bad })).toBe(false);
  // An income lists its receipts; at most one is active, and all are its own.
  expect(isFinanceDetail({ ...entry, receipts: [receipt] })).toBe(true);
  expect(isFinanceDetail({ ...entry, receipts: [receipt, { ...receipt, id: "a0000000-0000-4000-8000-000000000002", number: 2 }] })).toBe(false);
  expect(isFinanceDetail({ ...entry, receipts: [{ ...receipt, entryId: JOB }] })).toBe(false);
  const ledger = { job: { id: JOB, name: "Reforma", createdAt: "2026-12-17T12:00:00.000Z", clientName: null }, incomes: [], expenses: [] };
  expect(isJobLedger({ ...ledger, receipts: [{ id: receipt.id, entryId: entry.id, number: 1 }] })).toBe(true);
  expect(isJobLedger({ ...ledger, receipts: [{ id: receipt.id, entryId: entry.id, number: 0 }] })).toBe(false);
});

test("receipt calls carry the exact path, method and body", async () => {
  const manager = new SessionManager(new FakeAuthApi(), new FakeStorage());
  await manager.login(user.email, "fixture");
  const api = new FinanceApi(manager);
  const http = jest.spyOn(MarketplaceHttp.prototype, "request").mockImplementation(async (path) =>
    path === "finance/issuer" ? { issuer: null, suggestion: { name: "Ana", city: null, state: null } } : path.includes("receipt") ? receipt : issuer,
  );
  expect(await api.issuer()).toEqual({ issuer: null, suggestion: { name: "Ana", city: null, state: null } });
  http.mockResolvedValueOnce(issuer);
  await api.saveIssuer(null, { name: "Ana Eletricista", document: null, city: "Araranguá", state: "SC" });
  await api.issueReceipt(entry.id, "k1");
  await api.issueReceipt(entry.id, "k2", { name: "Maria Souza", document: null });
  await api.receipt(receipt.id);
  await api.cancelReceipt(receipt.id, null);
  expect(http.mock.calls.map(([path, method, body]) => [path, method, body])).toEqual([
    ["finance/issuer", "GET", undefined],
    ["finance/issuer", "PUT", { version: null, name: "Ana Eletricista", document: null, city: "Araranguá", state: "SC" }],
    [`finance/entries/${entry.id}/receipt`, "POST", { idempotencyKey: "k1" }],
    [`finance/entries/${entry.id}/receipt`, "POST", { idempotencyKey: "k2", payerName: "Maria Souza", payerDocument: null }],
    [`finance/receipts/${receipt.id}`, "GET", undefined],
    [`finance/receipts/${receipt.id}/cancel`, "POST", { reason: null }],
  ]);
});

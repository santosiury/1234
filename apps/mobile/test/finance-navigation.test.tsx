import {
  act,
  fireEvent,
  renderRouter,
  screen,
  within,
} from "expo-router/testing-library";
import { router } from "expo-router";
import { AppState } from "react-native";
import * as SecureStore from "expo-secure-store";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import {
  addDays,
  addMonths,
  addMonthsToDate,
  allowedRequestActions,
  type RequestStatus,
  type ServiceRequestDetail,
  formatFinanceMonth,
  monthOf,
  type FinanceClient,
  type FinanceEntry,
  type FinanceEntryDetail,
  type FinanceIssuer,
  type FinanceJob,
  type FinanceReceipt,
  type FinanceServiceSummary,
  type FinanceSummary,
} from "@omini/shared";
import { AuthApi, AuthFailure } from "../src/auth/api";
import { MarketplaceHttp } from "../src/marketplace/api";
import { deviceToday, resetFinancePreferences } from "../src/finance/state";
import { routes } from "./support/routes";
import { FakeAuthApi } from "./support/auth-fakes";

type Call = { path: string; method: string; body: Record<string, unknown> };
let auth: FakeAuthApi;
let entries: Map<string, FinanceEntryDetail>;
let calls: Call[];
let keys: Map<string, string>;
let failNext: AuthFailure | Error | null;
/** Only the next call to this path fails (any path when null). */
let failPath: string | null;
let jobs: Map<string, FinanceJob & { key: string }>;
let clients: Map<string, FinanceClient & { key: string }>;
let flagOff: boolean;
let issuer: FinanceIssuer | null;
let receipts: FinanceReceipt[];
let counter: number;
const today = deviceToday();
const month = monthOf(today);
const requestId = "40000000-0000-4000-8000-000000000001";
const yesterday = addDays(today, -1);
let requestStatus: RequestStatus;
function request(): ServiceRequestDetail {
  return {
    id: requestId,
    providerId: "30000000-0000-4000-8000-000000000001",
    providerServiceId: "50000000-0000-4000-8000-000000000001",
    clientNameSnapshot: "Cliente Teste",
    providerNameSnapshot: "Pessoa",
    serviceTitleSnapshot: "Instalação de tomadas",
    status: requestStatus,
    description: "Instalar tomadas na sala.",
    city: "Araranguá",
    state: "SC",
    neighborhood: "",
    createdAt: `${yesterday}T12:00:00.000Z`,
    updatedAt: `${yesterday}T15:00:00.000Z`,
    acceptedAt: null,
    startedAt: null,
    completionProposedAt: null,
    completedAt: requestStatus === "COMPLETED" ? `${yesterday}T15:00:00.000Z` : null,
    cancelledAt: null,
    version: 5,
    viewer: "provider",
    allowedActions: allowedRequestActions(requestStatus, "provider"),
    events: [],
    eventTotal: 5,
    canReview: false,
    reviewSubmitted: false,
  };
}

/** A tiny in-memory ledger with the API's rules that the app relies on. */
function serve(path: string, method: string, body: Record<string, unknown>) {
  const url = new URL(`https://fixture/${path}`);
  const route = url.pathname.slice(1);
  if (flagOff) throw new AuthFailure(404, "NOT_FOUND", "Não encontrado.");
  // Saving the receipt data and canceling a receipt carry no idempotency key.
  const writing = method !== "GET" && body.idempotencyKey !== undefined;
  if (writing) {
    const key = String(body.idempotencyKey);
    const fingerprint = JSON.stringify({ ...body, idempotencyKey: undefined, route });
    const seen = keys.get(key);
    if (seen && seen !== fingerprint)
      throw new AuthFailure(409, "IDEMPOTENCY_KEY_REUSED", "Reutilizada.");
    keys.set(key, fingerprint);
  }
  const active = [...entries.values()].filter((e) => !e.deletedAt);
  const refs = (ids: string[]) =>
    receipts.filter((r) => ids.includes(r.entryId) && !r.canceledAt).map((r) => ({ id: r.id, entryId: r.entryId, number: r.number }));
  const detail = (row: FinanceEntryDetail) => ({
    ...row,
    receipts: receipts.filter((r) => r.entryId === row.id).sort((a, b) => b.number - a.number),
  });
  if (route === "finance/issuer" && method === "GET")
    return { issuer, suggestion: { name: "Pessoa Teste", city: "Araranguá", state: "SC" } };
  if (route === "finance/issuer") {
    if ((issuer?.version ?? null) !== body.version) throw new AuthFailure(409, "VERSION_CONFLICT", "Versão antiga.");
    issuer = {
      name: String(body.name),
      document: (body.document as string | null) ?? null,
      city: String(body.city),
      state: String(body.state),
      version: (issuer?.version ?? 0) + 1,
      updatedAt: new Date().toISOString(),
    };
    return issuer;
  }
  const issue = /^finance\/entries\/([^/]+)\/receipt$/.exec(route);
  if (issue) {
    const again = receipts.find((r) => keys.get(String(body.idempotencyKey)) && r.id === `k:${body.idempotencyKey}`);
    if (again) return again;
    const row = entries.get(issue[1]);
    if (!row) throw new AuthFailure(404, "FINANCE_NOT_FOUND", "Não encontrado.");
    if (row.kind !== "INCOME" || row.status !== "RECEIVED")
      throw new AuthFailure(409, "NOT_RECEIVED", "Só dá para emitir recibo de um valor já recebido.");
    if (!issuer) throw new AuthFailure(409, "ISSUER_REQUIRED", "Preencha os dados do recibo.");
    if (receipts.some((r) => r.entryId === row.id && !r.canceledAt))
      throw new AuthFailure(409, "RECEIPT_ALREADY_ISSUED", "Já tem recibo.");
    const registered = row.clientId ? clients.get(row.clientId) : undefined;
    const payerName = registered?.name ?? row.clientName ?? (body.payerName as string | undefined);
    if (!payerName) throw new AuthFailure(422, "PAYER_REQUIRED", "Escreva o nome de quem pagou.");
    const receipt: FinanceReceipt = {
      id: `a0000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`,
      entryId: row.id,
      number: receipts.length + 1,
      code: "ABCDE23456",
      amountCents: row.amountCents,
      paidOn: row.receivedOn!,
      description: row.description,
      payerName,
      payerDocument: registered ? registered.document : row.clientName ? null : ((body.payerDocument as string | null) ?? null),
      paymentMethod: row.paymentMethod,
      issuerName: issuer.name,
      issuerDocument: issuer.document,
      city: issuer.city,
      state: issuer.state,
      issuedAt: new Date().toISOString(),
      canceledAt: null,
      cancelReason: null,
    };
    receipts.push(receipt);
    return receipt;
  }
  const receiptRoute = /^finance\/receipts\/([^/]+)(\/cancel)?$/.exec(route);
  if (receiptRoute) {
    const found = receipts.find((r) => r.id === receiptRoute[1]);
    if (!found) throw new AuthFailure(404, "RECEIPT_NOT_FOUND", "Recibo não encontrado.");
    if (receiptRoute[2] && !found.canceledAt) {
      found.canceledAt = new Date().toISOString();
      found.cancelReason = (body.reason as string | null) ?? null;
    }
    return found;
  }
  if (route === "finance/summary") return summary(url.searchParams.get("month")!, active);
  if (route === "finance/entries" && method === "GET") {
    const m = url.searchParams.get("month")!;
    return {
      items: active.filter((e) => monthOf(e.occurredOn) === m).map(plain),
      nextPage: null,
    };
  }
  if (route === "finance/receivables")
    return active.filter((e) => e.kind === "INCOME" && e.status === "PENDING").map(plain);
  if (route === "finance/payables")
    return active
      .filter((e) => e.kind === "EXPENSE" && e.status === "PENDING")
      .sort((a, b) => a.dueOn!.localeCompare(b.dueOn!))
      .map(plain);
  if (route === "finance/requests")
    return requestStatus === "COMPLETED"
      ? [{ id: requestId, title: "Instalação de tomadas", clientName: "Cliente Teste", completedOn: yesterday }]
      : [];
  // Who an outside service was for: its latest income naming a client.
  const jobClient = (jobId: string) => {
    const named = active
      .filter((e) => e.jobId === jobId && e.kind === "INCOME" && (e.clientName || e.clientId))
      .sort((a, b) => a.occurredOn.localeCompare(b.occurredOn))
      .at(-1);
    return (named && ((named.clientId && clients.get(named.clientId)?.name) || named.clientName)) || null;
  };
  const shown = (job: FinanceJob & { key: string }) => ({ ...without(job, "key"), clientName: jobClient(job.id) });
  if (route === "finance/jobs" && method === "GET")
    return [...jobs.values()].reverse().map(shown);
  if (route === "finance/jobs" && method === "POST") {
    const again = [...jobs.values()].find((job) => job.key === body.idempotencyKey);
    if (again) return without(again, "key");
    const job = {
      id: `60000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`,
      name: String(body.name).trim(),
      createdAt: new Date().toISOString(),
      clientName: null,
      key: String(body.idempotencyKey),
    };
    jobs.set(job.id, job);
    return without(job, "key");
  }
  if (route === "finance/clients" && method === "GET")
    return [...clients.values()]
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))
      .map((client) => without(client, "key"));
  const clientRoute = /^finance\/clients(?:\/(.+))?$/.exec(route);
  if (clientRoute) {
    const id = clientRoute[1];
    const document = (body.document as string | null) || null;
    const taken = [...clients.values()].find((c) => document && c.document === document && c.id !== id);
    const again = [...clients.values()].find((c) => c.key === body.idempotencyKey);
    if (again) return without(again, "key");
    if (taken)
      throw new AuthFailure(409, "CLIENT_DOCUMENT_TAKEN", `Este CPF/CNPJ já está cadastrado para ${taken.name}.`);
    const found = id ? clients.get(id) : undefined;
    if (id && !found) throw new AuthFailure(404, "FINANCE_NOT_FOUND", "Cliente não encontrado.");
    if (found && found.version !== body.version) throw new AuthFailure(409, "VERSION_CONFLICT", "Versão antiga.");
    const client = {
      id: found?.id ?? `70000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`,
      name: String(body.name).trim(),
      document,
      version: found ? found.version + 1 : 1,
      createdAt: found?.createdAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      key: found?.key ?? String(body.idempotencyKey),
    };
    clients.set(client.id, client);
    return without(client, "key");
  }
  if (route === "finance/entries/receive-many") {
    const items = body.items as { id: string; version: number }[];
    const rows = items.map((item) => entries.get(item.id));
    if (rows.some((row, i) => !row || row.version !== items[i].version || row.status !== "PENDING"))
      throw new AuthFailure(409, "NOT_PENDING", "Um destes valores não está mais a receber.");
    return {
      items: rows.map((row) => {
        const updated = stamp(
          { ...row!, status: "RECEIVED", receivedOn: (body.receivedOn as string) ?? today, version: row!.version + 1 },
          "RECEIVE",
        );
        entries.set(row!.id, updated);
        return plain(updated);
      }),
    };
  }
  const job = /^finance\/jobs\/(.+)$/.exec(route);
  if (job) {
    const found = jobs.get(job[1]);
    if (!found) throw new AuthFailure(404, "FINANCE_NOT_FOUND", "Serviço não encontrado.");
    const rows = active.filter((e) => e.jobId === found.id).map(plain);
    return {
      job: shown(found),
      incomes: rows.filter((e) => e.kind === "INCOME"),
      expenses: rows.filter((e) => e.kind === "EXPENSE"),
      receipts: refs(rows.map((e) => e.id)),
    };
  }
  if (route === "finance/services") {
    const items: FinanceServiceSummary[] = [];
    const add = (
      type: "REQUEST" | "JOB",
      id: string,
      title: string,
      clientName: string | null,
      rows: FinanceEntryDetail[],
    ) => {
      const sum = (kind: string) => rows.filter((e) => e.kind === kind).reduce((t, e) => t + e.amountCents, 0);
      items.push({
        type,
        id,
        title,
        clientName,
        lastOn: rows.map((e) => e.occurredOn).sort().at(-1) ?? today,
        incomeCents: sum("INCOME"),
        expenseCents: sum("EXPENSE"),
        balanceCents: sum("INCOME") - sum("EXPENSE"),
        entries: rows.length,
        pending: rows.some((e) => e.status === "PENDING"),
      });
    };
    const forRequest = active.filter((e) => e.requestId === requestId);
    if (forRequest.length) add("REQUEST", requestId, "Instalação de tomadas", "Cliente Teste", forRequest);
    // Like the API: the last registered outside service first.
    for (const found of [...jobs.values()].reverse())
      add("JOB", found.id, found.name, jobClient(found.id), active.filter((e) => e.jobId === found.id));
    return items;
  }
  const ledger = /^finance\/requests\/(.+)$/.exec(route);
  if (ledger) {
    const linkedRows = active.filter((e) => e.requestId === ledger[1]).map(plain);
    return {
      income: linkedRows.find((e) => e.kind === "INCOME") ?? null,
      expenses: linkedRows.filter((e) => e.kind === "EXPENSE"),
    };
  }
  if (route === "finance/entries/batch")
    return { items: (body.items as Record<string, unknown>[]).map((item) => plain(insert(item))) };
  if (route === "finance/entries/installments") {
    const n = body.installments as number;
    const total = body.amountCents as number;
    const groupId = "80000000-0000-4000-8000-000000000001";
    const items = Array.from({ length: n }, (_, index) =>
      plain(
        insert({
          ...without(body, "idempotencyKey", "installments"),
          kind: "EXPENSE",
          status: "PENDING",
          clientName: null,
          receivedOn: null,
          paidOn: null,
          amountCents: Math.floor(total / n) + (index === 0 ? total % n : 0),
          dueOn: addMonthsToDate(body.dueOn as string, index),
          groupId,
          installment: index + 1,
          installments: n,
        }),
      ),
    );
    return { items };
  }
  if (route === "finance/trash")
    return [...entries.values()].filter((e) => e.deletedAt).map(plain);
  const linked = /^finance\/entries\/by-request\/(.+)$/.exec(route);
  if (linked) {
    const row = active.find((e) => e.requestId === linked[1]);
    if (!row) throw new AuthFailure(404, "FINANCE_NOT_FOUND", "Não encontrado.");
    return row;
  }
  if (route === "finance/entries" && method === "POST") {
    if (
      body.kind === "INCOME" &&
      body.requestId &&
      active.some((e) => e.kind === "INCOME" && e.requestId === body.requestId)
    )
      throw new AuthFailure(409, "REQUEST_ALREADY_REGISTERED", "Já registrado.");
    return insert(body);
  }
  const match = /^finance\/entries\/([^/]+)(?:\/(receive|pay|delete|restore))?$/.exec(route);
  if (match) {
    const row = entries.get(match[1]);
    if (!row) throw new AuthFailure(404, "FINANCE_NOT_FOUND", "Não encontrado.");
    if (method === "GET") return detail(row);
    if (body.version !== row.version)
      throw new AuthFailure(409, "VERSION_CONFLICT", "Versão antiga.");
    const content = { clientId: null, ...named(without(body, "idempotencyKey", "version")) };
    const next =
      match[2] === "receive"
        ? { status: "RECEIVED" as const, receivedOn: today }
        : match[2] === "pay"
          ? { status: "PAID" as const, paidOn: today }
          : match[2] === "delete"
          ? { deletedAt: new Date().toISOString() }
          : match[2] === "restore"
            ? { deletedAt: null }
            : content;
    const updated = stamp(
      { ...row, ...(next as Partial<FinanceEntry>), version: row.version + 1 },
      match[2] === "receive"
        ? "RECEIVE"
        : match[2] === "pay"
          ? "PAY"
          : match[2] === "delete"
          ? "DELETE"
          : match[2] === "restore"
            ? "RESTORE"
            : "UPDATE",
    );
    entries.set(row.id, updated);
    return updated;
  }
  throw Error(`Unknown finance endpoint ${method} ${path}`);
}
/** Like the API: a chosen client's current name goes on the entry. */
function named(body: Record<string, unknown>) {
  const client = typeof body.clientId === "string" ? clients.get(body.clientId) : undefined;
  return client ? { ...body, clientName: client.name } : body;
}
function insert(input: Record<string, unknown>) {
  const body = named(input);
  const id = `90000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;
  const row = stamp(
    {
      ...({ groupId: null, installment: null, installments: null } as Partial<FinanceEntry>),
      ...(without(body, "idempotencyKey") as unknown as FinanceEntry),
      id,
      version: 1,
      deletedAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      revisions: [],
    },
    "CREATE",
  );
  entries.set(id, row);
  return row;
}
function without<T extends object>(value: T, ...fields: string[]) {
  return Object.fromEntries(
    Object.entries(value).filter(([field]) => !fields.includes(field)),
  );
}
function plain(entry: FinanceEntryDetail): FinanceEntry {
  return without(entry, "revisions") as FinanceEntry;
}
function stamp(entry: FinanceEntryDetail, action: FinanceEntryDetail["revisions"][number]["action"]) {
  return {
    ...entry,
    revisions: [
      ...entry.revisions,
      {
        action,
        version: entry.version,
        amountCents: entry.amountCents,
        status: entry.status,
        createdAt: new Date().toISOString(),
      },
    ],
  };
}
function summary(m: string, active: FinanceEntryDetail[]): FinanceSummary {
  const sum = (list: FinanceEntryDetail[]) => list.reduce((s, e) => s + e.amountCents, 0);
  const received = (mm: string) =>
    sum(active.filter((e) => e.status === "RECEIVED" && e.receivedOn && monthOf(e.receivedOn) === mm));
  const paid = (list: FinanceEntryDetail[], mm: string) =>
    list.filter((e) => e.kind === "EXPENSE" && e.status === "PAID" && monthOf(e.paidOn!) === mm);
  const spent = (mm: string) => sum(paid(active, mm));
  const pending = active.filter((e) => e.kind === "INCOME" && e.status === "PENDING");
  const overdue = pending.filter((e) => e.dueOn! < today);
  const payable = active.filter((e) => e.kind === "EXPENSE" && e.status === "PENDING");
  const overduePayable = payable.filter((e) => e.dueOn! < today);
  const previous = addMonths(m, -1);
  const byCategory = new Map<string, number>();
  for (const e of paid(active, m))
    byCategory.set(e.category, (byCategory.get(e.category) ?? 0) + e.amountCents);
  return {
    month: m,
    today,
    receivedCents: received(m),
    expenseCents: spent(m),
    balanceCents: received(m) - spent(m),
    pendingCents: sum(pending),
    pendingCount: pending.length,
    overdueCents: sum(overdue),
    overdueCount: overdue.length,
    payableCents: sum(payable),
    payableCount: payable.length,
    overduePayableCents: sum(overduePayable),
    overduePayableCount: overduePayable.length,
    expensesByCategory: [...byCategory].map(([category, cents]) => ({
      category: category as FinanceSummary["expensesByCategory"][number]["category"],
      cents,
    })),
    previous: {
      month: previous,
      receivedCents: received(previous),
      expenseCents: spent(previous),
      balanceCents: received(previous) - spent(previous),
    },
    yearToDate: { receivedCents: received(m), expenseCents: spent(m), balanceCents: received(m) - spent(m) },
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  resetFinancePreferences();
  jest.mocked(SecureStore.getItemAsync).mockImplementation(async () => null);
  auth = new FakeAuthApi();
  auth.value.profiles = { client: false, provider: true };
  entries = new Map();
  calls = [];
  keys = new Map();
  failNext = null;
  failPath = null;
  jobs = new Map();
  clients = new Map();
  flagOff = false;
  issuer = null;
  receipts = [];
  counter = 0;
  requestStatus = "COMPLETED";
  AppState.currentState = "active";
  for (const method of ["login", "refresh", "me", "logout", "register", "addProfile"] as const)
    jest
      .spyOn(AuthApi.prototype, method)
      .mockImplementation(auth[method].bind(auth) as never);
  jest
    .spyOn(MarketplaceHttp.prototype, "request")
    .mockImplementation(async (path, method = "GET", body) => {
      if (path.startsWith("finance/")) {
        const call = { path, method, body: (body ?? {}) as Record<string, unknown> };
        calls.push(call);
        if (failNext && (failPath === null || failPath === path)) {
          const error = failNext;
          failNext = null;
          failPath = null;
          throw error;
        }
        return structuredClone(serve(path, method, call.body));
      }
      if (path === `requests/${requestId}`) return request();
      if (path === "provider/me")
        return { id: auth.value.id, professionalName: "Pessoa", bio: "", services: [], areas: [], isActive: true };
      if (path.startsWith("requests/received?"))
        return { items: [], total: 0, page: 1, pageSize: 10 };
      if (path.startsWith("reputation/") || path.startsWith("provider/me/reviews"))
        return { average: null, total: 0, page: 1, pageSize: 5, items: [] };
      throw new AuthFailure(503, "UNAVAILABLE", "Indisponível no teste.");
    });
});
afterEach(() => jest.restoreAllMocks());

async function openFinance() {
  await renderRouter(routes, { initialUrl: "/login" });
  await fireEvent.changeText(await screen.findByLabelText("E-mail"), "pessoa@example.test");
  await fireEvent.changeText(screen.getByLabelText("Senha"), "uma senha de teste segura");
  await fireEvent.press(screen.getByText("Entrar"));
  await screen.findByText("Meu espaço profissional");
  await fireEvent.press(screen.getByRole("button", { name: "Finanças" }));
  await screen.findByText("Nada anotado neste mês");
}

async function showEntries() {
  const toggle = await screen.findByRole("button", { name: /^Lançamentos do mês\./ });
  if (!toggle.props.accessibilityState?.expanded) await fireEvent.press(toggle);
}
const writes = () => calls.filter((c) => c.method !== "GET");
/** Marks a reason in the "Motivo do gasto" list (unmarks it if marked) and closes the list. */
async function chooseReason(name: string) {
  await fireEvent.press(screen.getByRole("button", { name: /^Motivo do gasto:/ }));
  await fireEvent.press(screen.queryByRole("checkbox", { name }) ?? screen.getByRole("radio", { name }));
  const done = screen.queryByRole("button", { name: "Pronto" });
  if (done) await fireEvent.press(done);
  expect(screen.queryByRole("checkbox", { name })).toBeNull();
  expect(screen.queryByRole("radio", { name })).toBeNull();
}

/** A new expense from Finanças must say its service; marks "Gasto geral" when nothing is chosen. */
async function generalExpense() {
  const general = screen.queryByRole("radio", { name: "Gasto geral (sem serviço)" });
  if (general && !general.props.accessibilityState?.checked) await fireEvent.press(general);
}

const capitalized = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

/** The description field: an income's asks what was done; an expense's is optional. */
const INCOME_FIELD = /^(Qual serviço você fez\?|Do que foi esse ganho\?|Descrição \(opcional\))$/;
async function fillIncome(cents: string, description: string) {
  await fireEvent.changeText(await screen.findByLabelText("Valor em reais"), cents);
  await fireEvent.changeText(screen.getByLabelText(INCOME_FIELD), description);
}
/** An income of no service: "Outros ganhos", named by what was already written. */
async function otherIncome() {
  const other = screen.queryByRole("radio", { name: "Outros ganhos" });
  if (other && !other.props.accessibilityState?.checked) await fireEvent.press(other);
}
/** The entry saved last (an income of "Outros ganhos" first creates its card). */
const lastEntryWrite = () => writes().filter((c) => c.path !== "finance/jobs").at(-1)!;

test("the provider bar opens Finanças for a real account, with an empty month that teaches the next step", async () => {
  await openFinance();
  expect(screen.getByRole("button", { name: "Finanças", selected: true })).toBeTruthy();
  expect(screen.getByText(formatFinanceMonth(month).replace(/^./, (c) => c.toUpperCase()))).toBeTruthy();
  expect(screen.getByLabelText("A receber: nenhum valor pendente")).toBeTruthy();
  expect(screen.getByRole("button", { name: /Próximo mês/ })).toBeDisabled();
  expect(calls.map((c) => c.path)).toEqual(
    expect.arrayContaining([`finance/summary?month=${month}`, `finance/entries?month=${month}&page=1`]),
  );
});

test("a received income is typed on the keypad, saved once and shown with a plus sign", async () => {
  await openFinance();
  await fireEvent.press(screen.getByRole("button", { name: "Ganho" }));
  await fillIncome("15000", "  Instalação   de chuveiro ");
  expect(screen.getByLabelText("Valor em reais").props.value).toBe("R$ 150,00");
  await fireEvent.press(screen.getByRole("radio", { name: "Pix" }));
  // Nothing comes marked: "Outros ganhos" replaces "Nenhum" and names its own card.
  expect(screen.queryByRole("radio", { name: "Nenhum" })).toBeNull();
  expect(screen.getByRole("radio", { name: "Outros ganhos" })).not.toBeChecked();
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  expect(await screen.findByText("Escolha de qual serviço é o ganho, ou marque “Outros ganhos”.")).toBeTruthy();
  expect(writes()).toHaveLength(0);
  await otherIncome();
  // It starts with what was written, and the client is not asked.
  expect(screen.getByLabelText("O que é esse ganho?").props.value).toBe("Instalação de chuveiro");
  expect(screen.queryByRole("button", { name: /^Cliente/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "Cadastrar cliente" })).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  // The month list starts closed so the summary stays short.
  expect(await screen.findByRole("button", { name: /^Lançamentos do mês\. 1 lançamento/ })).toBeTruthy();
  expect(screen.queryByText("Instalação de chuveiro")).toBeNull();
  await showEntries();
  await screen.findByText("Instalação de chuveiro");
  const [card, post] = writes();
  expect(writes()).toHaveLength(2);
  expect(card).toMatchObject({ path: "finance/jobs", body: { name: "Instalação de chuveiro" } });
  expect(post.path).toBe("finance/entries");
  expect(post.body).toEqual({
    idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
    kind: "INCOME",
    amountCents: 15000,
    occurredOn: today,
    description: "Instalação de chuveiro",
    category: "SERVICE",
    paymentMethod: "PIX",
    clientName: null,
    status: "RECEIVED",
    dueOn: null,
    receivedOn: today,
    paidOn: null,
    requestId: null,
    jobId: [...jobs.keys()][0],
    supplierName: null,
  });
  expect(screen.getAllByLabelText("mais R$ 150,00").length).toBeGreaterThan(0);
  expect(screen.getAllByText("R$ 150,00").length).toBeGreaterThan(0);
  // "Outros ganhos" has its own card in Serviços, named by what was typed.
  await act(() => router.push("/provider/finance/services"));
  const serviceCard = await screen.findByRole("button", { name: /^Instalação de chuveiro\./ });
  await fireEvent.press(serviceCard);
  expect(await screen.findByText("Ganhos (1)")).toBeTruthy();
});

test("the form refuses missing data locally and never calls the API", async () => {
  await openFinance();
  await fireEvent.press(screen.getByRole("button", { name: "Gasto" }));
  await fireEvent.press(await screen.findByRole("button", { name: "Salvar" }));
  expect(screen.getByText("Informe o valor.")).toBeTruthy();
  // An expense asks only for the amount and the reason.
  expect(screen.getByText("Escolha o motivo do gasto.")).toBeTruthy();
  expect(screen.queryByText("Escreva uma descrição curta.")).toBeNull();
  expect(writes()).toHaveLength(0);
  // An expense never offers a client or a receivable.
  expect(screen.queryByText("Cliente (opcional)")).toBeNull();
  expect(screen.queryByRole("button", { name: /^Cliente \(opcional\)/ })).toBeNull();
  expect(screen.queryByRole("radio", { name: "Vou receber" })).toBeNull();
});

test("a network failure keeps what was typed and the retry reuses the same key; new content gets a new one", async () => {
  await openFinance();
  await fireEvent.press(screen.getByRole("button", { name: "Gasto" }));
  await fillIncome("4590", "Fios");
  await chooseReason("Material");
  failNext = new AuthFailure(0, "NETWORK", "Sem rede.");
  await generalExpense();
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  await screen.findByText("Sem rede.");
  expect(screen.getByLabelText("Descrição (opcional)").props.value).toBe("Fios");
  failNext = new AuthFailure(0, "NETWORK", "Sem rede.");
  await generalExpense();
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  await screen.findByText("Sem rede.");
  const [first, second] = writes();
  expect(second.body.idempotencyKey).toBe(first.body.idempotencyKey);
  await fireEvent.changeText(screen.getByLabelText("Descrição (opcional)"), "Fios e disjuntores");
  await generalExpense();
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  await showEntries();
  await screen.findByText("Fios e disjuntores");
  expect(writes()[2].body.idempotencyKey).not.toBe(first.body.idempotencyKey);
  expect(entries.size).toBe(1);
  expect(screen.getAllByLabelText("menos R$ 45,90").length).toBeGreaterThan(0);
  const categories = screen.getByRole("button", { name: /^Para onde foram os gastos\./ });
  expect(categories.props.accessibilityState).toMatchObject({ expanded: false });
  await fireEvent.press(categories);
  expect(screen.getByRole("button", { name: /^Para onde foram os gastos\./ }).props.accessibilityState).toMatchObject({ expanded: true });
});

test("a pending income needs a due date, appears in A receber and is received in one tap", async () => {
  await openFinance();
  await fireEvent.press(screen.getByRole("button", { name: "Ganho" }));
  await fillIncome("20000", "Pintura da sala");
  await otherIncome();
  await fireEvent.press(screen.getByRole("radio", { name: "Vou receber" }));
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  expect(await screen.findByText("Informe quando você espera receber.")).toBeTruthy();
  expect(writes()).toHaveLength(0);
  await fireEvent.press(screen.getByRole("radio", { name: "Em 7 dias" }));
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  await showEntries();
  await screen.findByText("Pintura da sala");
  expect(lastEntryWrite().body).toMatchObject({ status: "PENDING", receivedOn: null });
  expect(lastEntryWrite().body.dueOn).not.toBeNull();
  await fireEvent.press(screen.getByLabelText(/^A receber: 1 valor/));
  const button = await screen.findByRole("button", { name: "Marcar como recebido: Pintura da sala" });
  await fireEvent.press(button);
  await screen.findByText("R$ 200,00 marcado como recebido hoje.");
  const receive = writes().at(-1)!;
  expect(receive.path).toMatch(/\/receive$/);
  expect(receive.body).toEqual({ idempotencyKey: expect.any(String), version: 1 });
  await screen.findByText("Nada a receber");
});

test("an edited entry keeps its history; deleting offers Desfazer and the trash can restore", async () => {
  await openFinance();
  await fireEvent.press(screen.getByRole("button", { name: "Ganho" }));
  await fillIncome("10000", "Troca de tomada");
  await otherIncome();
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  await showEntries();
  await fireEvent.press(await screen.findByLabelText(/^Ganho\. Troca de tomada/));
  await fireEvent.changeText(await screen.findByLabelText("Valor em reais"), "12000");
  await fireEvent.press(screen.getByRole("button", { name: "Salvar alterações" }));
  await screen.findAllByLabelText("mais R$ 120,00");
  const patch = writes().at(-1)!;
  expect(patch.method).toBe("PATCH");
  expect(patch.body).toMatchObject({ version: 1, amountCents: 12000 });
  expect(patch.body).not.toHaveProperty("kind");
  expect(patch.body).not.toHaveProperty("requestId");

  await fireEvent.press(screen.getByLabelText(/^Ganho\. Troca de tomada/));
  await screen.findByText("Histórico");
  expect(screen.getByText(/^Criado em/)).toBeTruthy();
  expect(screen.getByText(/^Alterado em/)).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Excluir" }));
  await fireEvent.press(within(screen.getByText(/Excluir este lançamento\?/).parent!.parent!).getByRole("button", { name: "Excluir" }));
  await screen.findByText(/“Troca de tomada” foi para Excluídos recentemente/);
  await screen.findByText("Nada anotado neste mês");
  await fireEvent.press(screen.getByRole("button", { name: "Desfazer" }));
  await screen.findByText("Troca de tomada");
  expect(writes().map((c) => c.path.split("/").pop())).toEqual([
    "jobs",
    "entries",
    expect.any(String),
    "delete",
    "restore",
  ]);

  // Delete again and restore from the trash screen this time.
  await fireEvent.press(screen.getByLabelText(/^Ganho\. Troca de tomada/));
  await fireEvent.press(await screen.findByRole("button", { name: "Excluir" }));
  await fireEvent.press(within(screen.getByText(/Excluir este lançamento\?/).parent!.parent!).getByRole("button", { name: "Excluir" }));
  await screen.findByText(/foi para Excluídos recentemente/);
  await fireEvent.press(screen.getByRole("button", { name: "Fechar" }));
  await fireEvent.press(screen.getByRole("button", { name: "Excluídos recentemente" }));
  expect(await screen.findByText(/^Apagado de vez a partir de/)).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Restaurar: Troca de tomada" }));
  await screen.findByText("“Troca de tomada” foi restaurado.");
  await screen.findByText("Nenhum lançamento excluído");
});

test("a stale version explains the conflict and reloads the latest data", async () => {
  await openFinance();
  await fireEvent.press(screen.getByRole("button", { name: "Ganho" }));
  await fillIncome("5000", "Visita técnica");
  await otherIncome();
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  await showEntries();
  await fireEvent.press(await screen.findByLabelText(/^Ganho\. Visita técnica/));
  await screen.findByText("Histórico");
  // Someone else changed it meanwhile.
  const row = [...entries.values()][0];
  entries.set(row.id, { ...row, description: "Visita técnica (outro aparelho)", version: 2 });
  await fireEvent.changeText(screen.getByLabelText("Valor em reais"), "6000");
  await fireEvent.press(screen.getByRole("button", { name: "Salvar alterações" }));
  await screen.findByText(/alterado em outro aparelho/);
  await fireEvent.press(screen.getByRole("button", { name: "Ver versão mais recente" }));
  expect((await screen.findByLabelText("Qual serviço você fez?")).props.value).toBe("Visita técnica (outro aparelho)");
});

test("Ocultar valores masks every amount and is remembered on the device, never the amounts", async () => {
  entries.set("90000000-0000-4000-8000-000000000999", {
    id: "90000000-0000-4000-8000-000000000999",
    kind: "INCOME",
    amountCents: 98765,
    occurredOn: today,
    description: "Reforma",
    category: "SERVICE",
    paymentMethod: null,
    clientName: null,
    supplierName: null,
    status: "RECEIVED",
    dueOn: null,
    receivedOn: today,
    paidOn: null,
    requestId: null,
    jobId: null,
    groupId: null,
    installment: null,
    installments: null,
    version: 1,
    deletedAt: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    revisions: [],
  });
  await renderRouter(routes, { initialUrl: "/login" });
  await fireEvent.changeText(await screen.findByLabelText("E-mail"), "pessoa@example.test");
  await fireEvent.changeText(screen.getByLabelText("Senha"), "uma senha de teste segura");
  await fireEvent.press(screen.getByText("Entrar"));
  await screen.findByText("Meu espaço profissional");
  await fireEvent.press(screen.getByRole("button", { name: "Finanças" }));
  await showEntries();
  await screen.findByText("Reforma");
  expect(screen.getAllByText("R$ 987,65").length).toBeGreaterThan(0);
  await fireEvent.press(screen.getByRole("switch", { name: "Ocultar valores" }));
  expect(screen.queryAllByText("R$ 987,65")).toHaveLength(0);
  expect(screen.getAllByLabelText("Valor oculto").length).toBeGreaterThan(3);
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
    "omini.finance.hideValues",
    "1",
    expect.anything(),
  );
  for (const [, value] of jest.mocked(SecureStore.setItemAsync).mock.calls)
    expect(String(value)).not.toMatch(/987|Reforma/);
});

test("a previously hidden preference is applied when Finanças opens", async () => {
  jest
    .mocked(SecureStore.getItemAsync)
    .mockImplementation(async (key: string) => (key === "omini.finance.hideValues" ? "1" : null));
  await openFinance();
  expect(screen.getByRole("switch", { name: "Ocultar valores" })).toBeChecked();
  expect(screen.getAllByLabelText("Valor oculto").length).toBeGreaterThan(0);
});

test("changing month asks the API for that month and the next month returns to today", async () => {
  await openFinance();
  const previous = addMonths(month, -1);
  await fireEvent.press(screen.getByRole("button", { name: /^Mês anterior/ }));
  await screen.findByText(formatFinanceMonth(previous).replace(/^./, (c) => c.toUpperCase()));
  expect(calls.map((c) => c.path)).toContain(`finance/summary?month=${previous}`);
  const next = screen.getByRole("button", { name: /^Próximo mês/ });
  expect(next).toBeEnabled();
  await fireEvent.press(next);
  await screen.findByText(formatFinanceMonth(month).replace(/^./, (c) => c.toUpperCase()));
});

test("the module turned off on the server shows a calm message instead of an error code", async () => {
  flagOff = true;
  await renderRouter(routes, { initialUrl: "/login" });
  await fireEvent.changeText(await screen.findByLabelText("E-mail"), "pessoa@example.test");
  await fireEvent.changeText(screen.getByLabelText("Senha"), "uma senha de teste segura");
  await fireEvent.press(screen.getByText("Entrar"));
  await screen.findByText("Meu espaço profissional");
  await fireEvent.press(screen.getByRole("button", { name: "Finanças" }));
  expect(
    await screen.findByText("O controle financeiro ainda não está disponível. Tente novamente mais tarde."),
  ).toBeTruthy();
  expect(screen.queryByText(/NOT_FOUND/)).toBeNull();
});

test("an unexpected response is refused instead of being shown", async () => {
  await openFinance();
  jest.mocked(MarketplaceHttp.prototype.request).mockImplementation(async (path) => {
    if (path.startsWith("finance/summary"))
      return { month, today, receivedCents: "100" };
    return { items: [], nextPage: null };
  });
  await fireEvent.press(screen.getByRole("button", { name: /^Mês anterior/ }));
  expect(await screen.findByText("Resposta inesperada das finanças. Tente novamente.")).toBeTruthy();
});

test("Finanças is not offered in the demonstration", async () => {
  await renderRouter(routes, { initialUrl: "/" });
  await fireEvent.press(await screen.findByText("Explorar Omini"));
  await fireEvent.press(screen.getByText("Conhecer o modo prestador"));
  await screen.findByRole("button", { name: "Solicitações" });
  expect(screen.getByRole("button", { name: "Minha conta" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Finanças" })).toBeNull();
  // A typed address does not open it either: a guest is sent to sign in.
  await act(() => router.push("/provider/finance"));
  expect(screen).toHavePathname("/login");
  expect(calls).toHaveLength(0);
});

async function openRequest() {
  await openFinance();
  await act(() => router.push(`/provider/requests/${requestId}`));
}

test("a completed request offers Registrar valor recebido, pre-filled from the API, and then Ver valor recebido", async () => {
  await openRequest();
  await fireEvent.press(await screen.findByRole("button", { name: "Registrar valor recebido" }));
  // Only the request id travels in the route; the rest comes from the request.
  expect(screen).toHavePathnameWithParams(`/provider/finance/edit?requestId=${requestId}`);
  await screen.findByText("LIGADO À SOLICITAÇÃO CONCLUÍDA");
  expect(screen.getByLabelText("Qual serviço você fez?").props.value).toBe("Instalação de tomadas");
  // The client's name comes from who accepted the request: shown, not asked.
  expect(await screen.findByText("Cliente Teste")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^Cliente/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "Cadastrar Cliente Teste como cliente" })).toBeNull();
  expect(screen.getByRole("radio", { name: "Ontem" })).toBeChecked();
  expect(screen.queryByRole("radio", { name: /Gasto/ })).toBeNull();
  await fireEvent.changeText(screen.getByLabelText("Valor em reais"), "35000");
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  // Right after saving, it asks for the expenses of this service.
  expect(await screen.findByRole("header", { name: "Teve gasto neste serviço?" })).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Não teve gasto" }));
  // Back on the request, now with the registered value and what was left.
  await screen.findByText("Sobrou");
  expect(screen.getByText("Recebido")).toBeTruthy();
  expect(screen).toHavePathname(`/provider/requests/${requestId}`);
  expect(writes()[0].body).toMatchObject({
    kind: "INCOME",
    amountCents: 35000,
    occurredOn: yesterday,
    receivedOn: yesterday,
    description: "Instalação de tomadas",
    clientName: "Cliente Teste",
    requestId,
  });
  expect(screen.getAllByText("R$ 350,00").length).toBeGreaterThan(0);
  expect(screen.queryByRole("button", { name: "Registrar valor recebido" })).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Ver valor recebido" }));
  await screen.findByText("Editar ganho");
  expect(screen.getByLabelText("Valor em reais").props.value).toBe("R$ 350,00");
  expect(screen.getByText("LIGADO À SOLICITAÇÃO CONCLUÍDA")).toBeTruthy();
});

test("a value registered meanwhile is not duplicated: the form leads to the existing one", async () => {
  await openRequest();
  await fireEvent.press(await screen.findByRole("button", { name: "Registrar valor recebido" }));
  await fireEvent.changeText(await screen.findByLabelText("Valor em reais"), "1000");
  // Another device registers this request before we save.
  const id = "90000000-0000-4000-8000-000000000777";
  entries.set(id, {
    id,
    kind: "INCOME",
    amountCents: 2000,
    occurredOn: yesterday,
    description: "Registrado no outro aparelho",
    category: "SERVICE",
    paymentMethod: null,
    clientName: null,
    supplierName: null,
    status: "RECEIVED",
    dueOn: null,
    receivedOn: yesterday,
    paidOn: null,
    requestId,
    jobId: null,
    groupId: null,
    installment: null,
    installments: null,
    version: 1,
    deletedAt: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    revisions: [],
  });
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  await screen.findByText("Esta solicitação já tem um valor registrado.");
  await fireEvent.press(screen.getByRole("button", { name: "Ver valor registrado" }));
  expect((await screen.findByDisplayValue("Registrado no outro aparelho"))).toBeTruthy();
  expect(entries.size).toBe(1);
});

test("the shortcut stays hidden while the module is off or the request is not completed", async () => {
  await openRequest();
  await screen.findByRole("button", { name: "Registrar valor recebido" });
  flagOff = true;
  await act(() => router.push("/provider/requests"));
  await act(() => router.push(`/provider/requests/${requestId}`));
  await screen.findByText("PEDIDO DO CLIENTE");
  await act(async () => undefined);
  expect(screen.queryByRole("button", { name: "Registrar valor recebido" })).toBeNull();
  expect(screen.queryByText("CONTROLE FINANCEIRO")).toBeNull();
  flagOff = false;
  requestStatus = "ACCEPTED";
  // Typing the form address for an open request does not allow registering it.
  await act(() =>
    router.push({ pathname: "/provider/finance/edit", params: { requestId } }),
  );
  await screen.findByText("Só é possível registrar valor de uma solicitação sua já concluída.");
  expect(screen.queryByRole("button", { name: "Salvar" })).toBeNull();
  expect(writes()).toHaveLength(0);
});

test("an expense is just the total and the reason; a blank description takes the reason's name", async () => {
  await openFinance();
  await fireEvent.press(screen.getByRole("button", { name: "Gasto" }));
  expect(screen.queryByRole("button", { name: "Adicionar outro gasto" })).toBeNull();
  await fireEvent.changeText(await screen.findByLabelText("Valor em reais"), "20550");
  await chooseReason("Material");
  await generalExpense();
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  await showEntries();
  await screen.findByLabelText(/^Gasto\. Material/);
  const [post] = writes();
  expect(post.path).toBe("finance/entries");
  expect(post.body).toMatchObject({ kind: "EXPENSE", amountCents: 20550, category: "MATERIAL", description: "Material", paidOn: today });
  // Editing shows the description blank, so a new reason renames it too.
  await fireEvent.press(screen.getByLabelText(/^Gasto\. Material/));
  expect((await screen.findByLabelText("Descrição (opcional)")).props.value).toBe("");
  await chooseReason("Deslocamento e combustível");
  await fireEvent.press(screen.getByRole("button", { name: "Salvar alterações" }));
  await screen.findByLabelText(/^Gasto\. Deslocamento e combustível/);
  expect(writes()[1].body).toMatchObject({ category: "TRANSPORT", description: "Deslocamento e combustível" });
});

test("one expense with several reasons divides the total and saves every part together", async () => {
  await openFinance();
  await fireEvent.press(screen.getByRole("button", { name: "Gasto" }));
  await fireEvent.changeText(await screen.findByLabelText("Valor em reais"), "20000");
  await chooseReason("Deslocamento e combustível");
  await chooseReason("Material");
  expect(screen.getByRole("button", { name: "Motivo do gasto: Material, Deslocamento e combustível" })).toBeTruthy();
  expect(screen.getByText("Quanto foi de cada?")).toBeTruthy();
  expect(screen.getByText("Falta dividir R$ 200,00.")).toBeTruthy();
  // Each part needs a value, and the parts must add up to the total.
  await generalExpense();
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  expect(await screen.findByText("Informe quanto foi de Material.")).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText("Valor de Material"), "12000");
  await fireEvent.changeText(screen.getByLabelText("Valor de Deslocamento e combustível"), "5000");
  expect(screen.getByText("Falta dividir R$ 30,00.")).toBeTruthy();
  await generalExpense();
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  expect(await screen.findByText("A soma das partes precisa dar o total do gasto.")).toBeTruthy();
  expect(writes()).toHaveLength(0);
  await fireEvent.changeText(screen.getByLabelText("Valor de Deslocamento e combustível"), "8000");
  expect(screen.getByText("Tudo dividido.")).toBeTruthy();
  // Installments are for one purchase with one reason.
  await fireEvent.press(screen.getByRole("radio", { name: "Vou pagar" }));
  expect(screen.queryByRole("radio", { name: "Parcelado" })).toBeNull();
  await fireEvent.press(screen.getByRole("radio", { name: "Já paguei" }));
  await generalExpense();
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  await showEntries();
  await screen.findByLabelText(/^Gasto\. Deslocamento e combustível/);
  const [batch] = writes();
  expect(batch.path).toBe("finance/entries/batch");
  // In the order of the options, each with the reason's name as description.
  expect(batch.body.items).toEqual([
    expect.objectContaining({ amountCents: 12000, category: "MATERIAL", description: "Material", paidOn: today }),
    expect.objectContaining({ amountCents: 8000, category: "TRANSPORT", description: "Deslocamento e combustível", paidOn: today }),
  ]);
  expect(entries.size).toBe(2);
});

test("unmarking a reason goes back to a single total", async () => {
  await openFinance();
  await fireEvent.press(screen.getByRole("button", { name: "Gasto" }));
  await fireEvent.changeText(await screen.findByLabelText("Valor em reais"), "5000");
  await chooseReason("Material");
  await chooseReason("Alimentação");
  expect(screen.getByText("Quanto foi de cada?")).toBeTruthy();
  await chooseReason("Material");
  expect(screen.queryByText("Quanto foi de cada?")).toBeNull();
  await generalExpense();
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  await showEntries();
  await screen.findByLabelText(/^Gasto\. Alimentação/);
  expect(writes()[0]).toMatchObject({ path: "finance/entries", body: expect.objectContaining({ category: "FOOD", amountCents: 5000 }) });
});

test("material to pay next month is an A pagar bill, highlighted in the summary and paid in one tap", async () => {
  await openFinance();
  await fireEvent.press(screen.getByRole("button", { name: "Gasto" }));
  await fillIncome("30000", "Fios para a obra");
  await chooseReason("Material");
  await fireEvent.press(screen.getByRole("radio", { name: "Vou pagar" }));
  await generalExpense();
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  expect(await screen.findByText("Informe quando vence.")).toBeTruthy();
  await fireEvent.press(screen.getByRole("radio", { name: "Em 30 dias" }));
  await generalExpense();
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  await showEntries();
  await screen.findByText("Fios para a obra");
  expect(writes()[0].body).toMatchObject({ status: "PENDING", paidOn: null, dueOn: addDays(today, 30) });
  // Not spent yet: the month's expenses stay at zero until it is paid.
  expect(screen.queryByText("Para onde foram os gastos")).toBeNull();
  await fireEvent.press(screen.getByLabelText(/^A pagar: 1 valor/));
  await screen.findByText("Contas");
  expect(screen.getByRole("radio", { name: "A pagar" })).toBeChecked();
  expect(screen.getByText(/^Vence em/)).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Marcar como pago: Fios para a obra" }));
  await screen.findByText("R$ 300,00 marcado como pago hoje.");
  expect(writes()[1].path).toMatch(/\/pay$/);
  await screen.findByText("Nada a pagar");
  await fireEvent.press(screen.getByRole("radio", { name: "A receber" }));
  await screen.findByText("Nada a receber");
});

test("a purchase in installments shows the split before saving and creates one bill per month", async () => {
  await openFinance();
  await fireEvent.press(screen.getByRole("button", { name: "Gasto" }));
  await fillIncome("100000", "Furadeira");
  await chooseReason("Ferramentas e equipamentos");
  // Installments are offered only for something still to pay.
  expect(screen.queryByRole("radio", { name: "Parcelado" })).toBeNull();
  await fireEvent.press(screen.getByRole("radio", { name: "Vou pagar" }));
  await fireEvent.press(screen.getByRole("radio", { name: "Parcelado" }));
  // The number of installments drops down from its field.
  await fireEvent.press(screen.getByRole("button", { name: /^Em quantas parcelas\?: 2x/ }));
  await fireEvent.press(screen.getByRole("radio", { name: "3x" }));
  expect(screen.getByRole("button", { name: /^Em quantas parcelas\?: 3x/ })).toBeTruthy();
  await fireEvent.press(screen.getByRole("radio", { name: "Em 30 dias" }));
  expect(screen.getByText(/3 parcelas de R\$ 333,33 \(a 1ª de R\$ 333,34\), uma por mês/)).toBeTruthy();
  await generalExpense();
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  await screen.findByLabelText(/^A pagar: 3 valores/);
  const [post] = writes();
  expect(post.path).toBe("finance/entries/installments");
  expect(post.body).toMatchObject({ installments: 3, amountCents: 100000, dueOn: addDays(today, 30) });
  expect(post.body).not.toHaveProperty("status");
  await fireEvent.press(screen.getByLabelText(/^A pagar: 3 valores/));
  expect(await screen.findByLabelText(/Furadeira\. Parcela 1 de 3/)).toBeTruthy();
  expect(screen.getByText(/^Parcela 3 de 3/)).toBeTruthy();
});

test("a completed request shows what was left and adds expenses for that service", async () => {
  await openRequest();
  await fireEvent.press(await screen.findByRole("button", { name: "Registrar valor recebido" }));
  await fireEvent.changeText(await screen.findByLabelText("Valor em reais"), "35000");
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  await fireEvent.press(await screen.findByRole("button", { name: "Não teve gasto" }));
  await screen.findByText("Sobrou");
  await fireEvent.press(screen.getByRole("button", { name: "Adicionar gastos deste serviço" }));
  expect(screen).toHavePathnameWithParams(`/provider/finance/edit?requestId=${requestId}&kind=EXPENSE`);
  await screen.findByText("LIGADO À SOLICITAÇÃO CONCLUÍDA");
  expect(screen.queryByRole("radio", { name: /Ganho/ })).toBeNull();
  await fireEvent.changeText(await screen.findByLabelText("Valor em reais"), "10000");
  await chooseReason("Material");
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  // Already received: it only offers another expense.
  expect(await screen.findByRole("header", { name: "Teve outro gasto neste serviço?" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Anotar ganho deste serviço" })).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Terminei" }));
  await screen.findByText("Gastos (1)");
  expect(screen).toHavePathname(`/provider/requests/${requestId}`);
  expect(writes()[1].body).toMatchObject({
    requestId,
    kind: "EXPENSE",
    amountCents: 10000,
    description: "Material",
    occurredOn: yesterday,
    paidOn: yesterday,
  });
  // R$ 350,00 received − R$ 100,00 spent.
  expect(screen.getAllByText("R$ 250,00").length).toBeGreaterThan(0);
  expect(screen.getByLabelText("menos R$ 100,00")).toBeTruthy();
});

test("an income from Finanças can be tied to a completed request of the app, filling in what was blank", async () => {
  await openFinance();
  await fireEvent.press(screen.getByRole("button", { name: "Ganho" }));
  await fireEvent.changeText(await screen.findByLabelText("Valor em reais"), "35000");
  // Nothing comes marked; "Outros ganhos" is the answer for none.
  expect(screen.getByRole("radio", { name: "Outros ganhos" })).not.toBeChecked();
  await fireEvent.press(screen.getByRole("radio", { name: "Atendimento do app" }));
  const choice = await screen.findByRole("radio", { name: /^Instalação de tomadas – Cliente Teste/ });
  // Picking nothing is caught before calling the API.
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  expect(await screen.findByText("Escolha o atendimento ou marque “Outros ganhos”.")).toBeTruthy();
  expect(writes()).toHaveLength(0);
  await fireEvent.press(choice);
  expect(screen.getByLabelText(INCOME_FIELD).props.value).toBe("Instalação de tomadas");
  // The client comes from who accepted the request; there is nothing to pick.
  expect(await screen.findByText("Cliente Teste")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^Cliente/ })).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  await fireEvent.press(await screen.findByRole("button", { name: "Não teve gasto" }));
  await screen.findByRole("button", { name: /^Lançamentos do mês. 1 lançamento/ });
  expect(writes()[0].body).toMatchObject({ requestId, jobId: null, amountCents: 35000, description: "Instalação de tomadas" });
});

test("an outside service is created once by its name, takes several values and shows what was left", async () => {
  seedClient("Seu Carlos");
  await openFinance();
  await fireEvent.press(screen.getByRole("button", { name: "Ganho" }));
  await fireEvent.changeText(await screen.findByLabelText("Valor em reais"), "50000");
  await fireEvent.press(screen.getByRole("radio", { name: "Serviço de fora do app" }));
  // An income's outside service is always a new one: no list, just the client.
  expect(await screen.findByRole("button", { name: "Cliente: Sem cliente" })).toBeTruthy();
  expect(screen.queryByText("Qual serviço?")).toBeNull();
  expect(screen.queryByRole("radio", { name: "Novo serviço" })).toBeNull();
  expect(screen.getAllByLabelText("Qual serviço você fez?")).toHaveLength(1);
  // A service name is shorter than a description.
  expect(screen.getByLabelText("Qual serviço você fez?").props.maxLength).toBe(80);
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  expect(await screen.findByText("Escreva qual serviço você fez.")).toBeTruthy();
  // The new service shows by its client: here the client must be chosen.
  expect(screen.getByText("Escolha o cliente ou cadastre um novo.")).toBeTruthy();
  expect(writes()).toHaveLength(0);
  await fireEvent.changeText(screen.getByLabelText("Qual serviço você fez?"), "  Reforma do banheiro ");
  await fireEvent.press(screen.getByRole("button", { name: "Cliente: Sem cliente" }));
  // The search box is there even for a short list.
  expect(screen.getByLabelText("Procurar cliente pelo nome")).toBeTruthy();
  await fireEvent.press(screen.getByRole("radio", { name: "Seu Carlos" }));
  // The service is created, then the income fails: saving again reuses the service.
  failNext = new AuthFailure(0, "NETWORK", "Sem rede.");
  failPath = "finance/entries";
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  await screen.findByText("Sem rede.");
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  await fireEvent.press(await screen.findByRole("button", { name: "Não teve gasto" }));
  await screen.findByRole("button", { name: /^Lançamentos do mês. 1 lançamento/ });
  expect(writes().map((c) => c.path)).toEqual(["finance/jobs", "finance/entries", "finance/entries"]);
  expect(writes()[0].body).toMatchObject({ name: "Reforma do banheiro" });
  expect(jobs.size).toBe(1);
  const [job] = [...jobs.values()];
  expect(writes()[2].body).toMatchObject({
    jobId: job.id,
    requestId: null,
    amountCents: 50000,
    description: "Reforma do banheiro",
    clientName: "Seu Carlos",
  });
  // An expense picks the same service from the list.
  await fireEvent.press(screen.getByRole("button", { name: "Gasto" }));
  await fireEvent.changeText(await screen.findByLabelText("Valor em reais"), "12000");
  await chooseReason("Material");
  await fireEvent.press(screen.getByRole("radio", { name: "Serviço de fora do app" }));
  await fireEvent.press(await screen.findByRole("radio", { name: "Seu Carlos · Reforma do banheiro" }));
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  await fireEvent.press(await screen.findByRole("button", { name: "Terminei" }));
  await screen.findByRole("button", { name: /^Lançamentos do mês. 2 lançamentos/ });
  expect(writes()[3].body).toMatchObject({ jobId: job.id, kind: "EXPENSE", amountCents: 12000 });
  expect(jobs.size).toBe(1);
  // Serviços: R$ 500,00 received − R$ 120,00 spent.
  await fireEvent.press(screen.getByRole("button", { name: /^Serviços./ }));
  const card = await screen.findByRole("button", {
    name: "Seu Carlos. Serviço: Reforma do banheiro. Serviço de fora do app.",
  });
  expect(within(card).getByText("R$ 380,00")).toBeTruthy();
  await fireEvent.press(card);
  expect(screen).toHavePathnameWithParams(`/provider/finance/service?jobId=${job.id}`);
  await screen.findByText("Ganhos (1)");
  expect(screen.getByText("Gastos (1)")).toBeTruthy();
  // A second income (the rest) goes straight to this service.
  await fireEvent.press(screen.getByRole("button", { name: "Ganho" }));
  await screen.findByText("LIGADO AO SERVIÇO DE FORA DO APP");
  expect(screen.getByText("Seu Carlos")).toBeTruthy();
  expect(screen.getByText("Serviço: Reforma do banheiro")).toBeTruthy();
  // What was done starts filled in with the service.
  expect(screen.getByLabelText("Qual serviço você fez?").props.value).toBe("Reforma do banheiro");
  expect(screen.queryByRole("radio", { name: "Serviço de fora do app" })).toBeNull();
  await fillIncome("30000", "Restante da reforma");
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  // It already has an expense: it asks for more.
  expect(await screen.findByRole("header", { name: "Teve mais algum gasto neste serviço?" })).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Não teve gasto" }));
  await screen.findByText("Ganhos (2)");
  expect(writes()[4].body).toMatchObject({ jobId: job.id, kind: "INCOME", amountCents: 30000 });
  expect(screen.getAllByText("R$ 680,00").length).toBeGreaterThan(0);
});

test("Serviços explains how a service gets there when there is none", async () => {
  await openFinance();
  await fireEvent.press(screen.getByRole("button", { name: /^Serviços./ }));
  expect(await screen.findByText("Nenhum serviço ainda")).toBeTruthy();
  expect(calls.map((c) => c.path)).toContain("finance/services");
});

test("a request of the app in Serviços opens its finance screen, with the request one tap away", async () => {
  await openRequest();
  await fireEvent.press(await screen.findByRole("button", { name: "Registrar valor recebido" }));
  await fireEvent.changeText(await screen.findByLabelText("Valor em reais"), "20000");
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  await screen.findByText("Sobrou");
  await act(() => router.push("/provider/finance/services"));
  // The request's client leads, with what was done below.
  const card = await screen.findByRole("button", {
    name: "Cliente Teste. Serviço: Instalação de tomadas. Atendimento do app.",
  });
  expect(within(card).getByText("Cliente Teste")).toBeTruthy();
  expect(within(card).getByText("Serviço: Instalação de tomadas")).toBeTruthy();
  // It opens the service's finance screen, not the request.
  await fireEvent.press(card);
  expect(screen).toHavePathnameWithParams(`/provider/finance/service?requestId=${requestId}`);
  expect(await screen.findByText("Atendimento do app: Instalação de tomadas")).toBeTruthy();
  expect(screen.getByText("Ganhos (1)")).toBeTruthy();
  expect(screen.getByText("Gastos (0)")).toBeTruthy();
  // A request takes one income: it is changed by tapping it, not added again.
  expect(screen.queryByRole("button", { name: "Ganho" })).toBeNull();
  expect(screen.getByText("O valor recebido deste atendimento já está anotado. Para mudar, toque nele abaixo.")).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: /^Ganho\. Instalação de tomadas\./ }));
  await screen.findByText("Editar ganho");
  expect(screen.getByLabelText("Valor em reais").props.value).toBe("R$ 200,00");
  await fireEvent.press(screen.getByRole("button", { name: "Voltar" }));
  // An expense of this request opens already tied to it.
  await fireEvent.press(await screen.findByRole("button", { name: "Gasto" }));
  await screen.findByText("LIGADO À SOLICITAÇÃO CONCLUÍDA");
  await fireEvent.changeText(screen.getByLabelText("Valor em reais"), "5000");
  await chooseReason("Material");
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  await fireEvent.press(await screen.findByRole("button", { name: "Terminei" }));
  expect(await screen.findByText("Gastos (1)")).toBeTruthy();
  expect(writes().at(-1)!.body).toMatchObject({ kind: "EXPENSE", requestId, amountCents: 5000 });
  // The request itself is still one tap away.
  await fireEvent.press(screen.getByRole("button", { name: "Ver a solicitação" }));
  expect(screen).toHavePathname(`/provider/requests/${requestId}`);
});

test("a bill to pay shows where it was bought in Contas, and it can be changed later", async () => {
  await openFinance();
  await fireEvent.press(screen.getByRole("button", { name: "Gasto" }));
  await fireEvent.changeText(await screen.findByLabelText("Valor em reais"), "30000");
  await chooseReason("Material");
  await fireEvent.changeText(screen.getByLabelText("Descrição (opcional)"), "Fios e disjuntores");
  await fireEvent.press(screen.getByRole("radio", { name: "Vou pagar" }));
  expect(screen.getByText("Ajuda a lembrar a quem você vai pagar.")).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText("Onde comprou? (opcional)"), "  Elétrica   Silva ");
  await fireEvent.press(screen.getByRole("radio", { name: "Em 30 dias" }));
  await generalExpense();
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  await screen.findByLabelText(/^A pagar: 1 valor/);
  expect(writes()[0].body).toMatchObject({ supplierName: "Elétrica Silva", description: "Fios e disjuntores", status: "PENDING" });
  await fireEvent.press(screen.getByLabelText(/^A pagar: 1 valor/));
  const bill = await screen.findByLabelText(/Fios e disjuntores\..*Comprado em Elétrica Silva/);
  // The reason and the store lead the card; the description comes below.
  expect(within(bill).getByText("Material · Elétrica Silva")).toBeTruthy();
  expect(within(bill).getByText("Fios e disjuntores")).toBeTruthy();
  expect(within(bill).getByText(/^Vence em .*, daqui a 30 dias$/)).toBeTruthy();
  expect(screen.getByText("TOTAL A PAGAR")).toBeTruthy();
  expect(screen.getByText("1 conta")).toBeTruthy();
  expect(screen.getByText("Mais para frente (1)")).toBeTruthy();
  await fireEvent.press(bill);
  const field = await screen.findByLabelText("Onde comprou? (opcional)");
  expect(field.props.value).toBe("Elétrica Silva");
  await fireEvent.changeText(field, "Casa do Construtor");
  await fireEvent.press(screen.getByRole("button", { name: "Salvar alterações" }));
  await screen.findByText(/Material · Casa do Construtor/);
  expect(writes()[1].body).toMatchObject({ supplierName: "Casa do Construtor" });
});

test("an income never asks where it was bought, and a blank store is not sent", async () => {
  await openFinance();
  await fireEvent.press(screen.getByRole("button", { name: "Ganho" }));
  await screen.findByLabelText("Valor em reais");
  expect(screen.queryByLabelText("Onde comprou? (opcional)")).toBeNull();
  await fireEvent.press(screen.getByRole("radio", { name: /Gasto/ }));
  await fireEvent.changeText(await screen.findByLabelText("Valor em reais"), "5000");
  await chooseReason("Alimentação");
  await fireEvent.changeText(screen.getByLabelText("Onde comprou? (opcional)"), "   ");
  await generalExpense();
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  await screen.findByRole("button", { name: /^Lançamentos do mês\. 1 lançamento/ });
  expect(writes()[0].body).toMatchObject({ kind: "EXPENSE", supplierName: null });
});

test("dates are tapped on a calendar: a past date cannot be in the future, a due date can be months ahead", async () => {
  await openFinance();
  await fireEvent.press(screen.getByRole("button", { name: "Gasto" }));
  // The form reads as three numbered steps.
  expect(await screen.findByRole("header", { name: "O que você gastou" })).toBeTruthy();
  expect(screen.getByRole("header", { name: "Pagamento" })).toBeTruthy();
  expect(screen.getByRole("header", { name: "Serviço" })).toBeTruthy();
  await fireEvent.changeText(await screen.findByLabelText("Valor em reais"), "5000");
  // The reason is a field with an arrow; tapping it drops the list down below, tapping again closes it.
  const reason = screen.getByRole("button", { name: "Motivo do gasto: nenhum escolhido" });
  await fireEvent.press(reason);
  expect(reason).toBeExpanded();
  expect(screen.getByRole("checkbox", { name: "Material" })).toBeTruthy();
  await fireEvent.press(reason);
  expect(screen.queryByRole("checkbox", { name: "Material" })).toBeNull();
  await chooseReason("Alimentação");
  expect(screen.getByRole("button", { name: "Motivo do gasto: Alimentação" })).toBeTruthy();
  await fireEvent.press(screen.getByRole("radio", { name: "Outra data" }));
  // A window over the screen; tapping outside closes it and nothing changes.
  expect(screen.getByRole("button", { name: "Mês anterior" })).toBeTruthy();
  await fireEvent.press(screen.getByTestId("sheet-backdrop", { includeHiddenElements: true }));
  expect(screen.queryByRole("button", { name: "Mês anterior" })).toBeNull();
  expect(screen.getByRole("radio", { name: "Hoje" })).toBeChecked();
  await fireEvent.press(screen.getByRole("radio", { name: "Outra data" }));
  // Opens on this month, with today marked and no way to go into the future.
  expect(screen.getByText(capitalized(formatFinanceMonth(month)))).toBeTruthy();
  expect(screen.getByRole("button", { name: "Próximo mês" })).toBeDisabled();
  // It says where a later date goes.
  expect(screen.getByText(/Ainda não pagou\? Feche e marque “Vou pagar”/)).toBeTruthy();
  expect(screen.getByRole("button", { name: /, hoje$/ })).toBeTruthy();
  const previous = addMonths(month, -1);
  await fireEvent.press(screen.getByRole("button", { name: "Mês anterior" }));
  expect(screen.getByText(capitalized(formatFinanceMonth(previous)))).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: new RegExp(`, 15 de ${formatFinanceMonth(previous)}$`) }));
  // Tapping the day chooses it and closes the window; the button shows the day.
  expect(screen.queryByRole("button", { name: "Mês anterior" })).toBeNull();
  expect(screen.getByRole("radio", { name: `15/${previous.slice(5, 7)}/${previous.slice(0, 4)}` })).toBeChecked();
  await generalExpense();
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  // Back on the summary (of this month, so last month's expense is not listed).
  await screen.findByRole("button", { name: "Gasto" });
  expect(writes()[0].body).toMatchObject({ occurredOn: `${previous}-15`, paidOn: `${previous}-15` });

  // A bill can be due two months from now.
  await fireEvent.press(screen.getByRole("button", { name: "Gasto" }));
  await fireEvent.changeText(await screen.findByLabelText("Valor em reais"), "9000");
  await chooseReason("Material");
  await fireEvent.press(screen.getByRole("radio", { name: "Vou pagar" }));
  const [due] = screen.getAllByRole("radio", { name: "Outra data" }); // "Quando vence?" comes first
  await fireEvent.press(due);
  // A due date goes on into next year: twelve months ahead and more.
  for (let i = 0; i < 13; i++) await fireEvent.press(screen.getByRole("button", { name: "Próximo mês" }));
  expect(screen.getByText(capitalized(formatFinanceMonth(addMonths(month, 13))))).toBeTruthy();
  for (let i = 0; i < 11; i++) await fireEvent.press(screen.getByRole("button", { name: "Mês anterior" }));
  const later = addMonths(month, 2);
  await fireEvent.press(screen.getByRole("button", { name: new RegExp(`, 10 de ${formatFinanceMonth(later)}$`) }));
  await generalExpense();
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  await screen.findByLabelText(/^A pagar: 1 valor/);
  expect(writes()[1].body).toMatchObject({ status: "PENDING", dueOn: `${later}-10` });
});

test("Contas puts late bills first, then the next 7 days, then later, with the total on top", async () => {
  await openFinance();
  for (const [cents, days] of [["10000", 20], ["20000", -3], ["30000", 2]] as const) {
    await fireEvent.press(screen.getByRole("button", { name: "Gasto" }));
    await fireEvent.changeText(await screen.findByLabelText("Valor em reais"), cents);
    await chooseReason("Material");
    await fireEvent.press(screen.getByRole("radio", { name: "Vou pagar" }));
    // The due date goes in through the calendar of its month.
    const due = addDays(today, days);
    const [other] = screen.getAllByRole("radio", { name: "Outra data" }); // "Quando vence?" comes first
    await fireEvent.press(other);
    for (let m = month; m < monthOf(due); m = addMonths(m, 1))
      await fireEvent.press(screen.getByRole("button", { name: "Próximo mês" }));
    for (let m = month; m > monthOf(due); m = addMonths(m, -1))
      await fireEvent.press(screen.getByRole("button", { name: "Mês anterior" }));
    await fireEvent.press(
      screen.getByRole("button", {
        name: new RegExp(`, ${Number(due.slice(8, 10))} de ${formatFinanceMonth(monthOf(due))}(, hoje)?$`),
      }),
    );
    await generalExpense();
    await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
    await screen.findByRole("button", { name: /^Lançamentos do mês\. / });
  }
  await fireEvent.press(screen.getByLabelText(/^A pagar: 3 valores/));
  await screen.findByText("TOTAL A PAGAR");
  expect(screen.getByText("R$ 600,00")).toBeTruthy();
  expect(screen.getByText("3 contas · 1 vencida")).toBeTruthy();
  const headers = screen
    .getAllByText(/^(Vencidas|Nos próximos 7 dias|Mais para frente) \(\d\)$/)
    .map((header) => [header.props.children].flat().join(""));
  expect(headers).toEqual([
    "Vencidas (1)",
    "Nos próximos 7 dias (1)",
    "Mais para frente (1)",
  ]);
  expect(screen.getByText(/^Venceu em .*, há 3 dias$/)).toBeTruthy();
  expect(screen.getByText(/^Vence em .*, daqui a 2 dias$/)).toBeTruthy();
});

test("a new expense must say its service: nothing comes marked, and Gasto geral is the answer for none", async () => {
  await openFinance();
  await fireEvent.press(screen.getByRole("button", { name: "Gasto" }));
  await fireEvent.changeText(await screen.findByLabelText("Valor em reais"), "4000");
  await chooseReason("Deslocamento e combustível");
  expect(screen.getByText("É de qual serviço?")).toBeTruthy();
  expect(screen.getByRole("radio", { name: "Gasto geral (sem serviço)" })).not.toBeChecked();
  expect(screen.queryByRole("radio", { name: "Nenhum" })).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  expect(await screen.findByText("Escolha de qual serviço é o gasto, ou marque “Gasto geral”.")).toBeTruthy();
  expect(writes()).toHaveLength(0);
  await fireEvent.press(screen.getByRole("radio", { name: "Gasto geral (sem serviço)" }));
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  await screen.findByRole("button", { name: /^Lançamentos do mês\. 1 lançamento/ });
  expect(writes()[0].body).toMatchObject({ kind: "EXPENSE", requestId: null, jobId: null });
  // An income must answer too: "Outros ganhos" in place of "Gasto geral".
  await fireEvent.press(screen.getByRole("button", { name: "Ganho" }));
  await screen.findByLabelText("Valor em reais");
  expect(screen.getByRole("radio", { name: "Outros ganhos" })).not.toBeChecked();
  expect(screen.queryByRole("radio", { name: "Gasto geral (sem serviço)" })).toBeNull();
});

test("Comparação opens its own screen: this month next to the previous one, then the year", async () => {
  await openFinance();
  await fireEvent.press(screen.getByRole("button", { name: "Ganho" }));
  await fillIncome("15000", "Troca de tomada");
  await otherIncome();
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  const open = await screen.findByRole("button", { name: /^Comparação\. / });
  await fireEvent.press(open);
  expect(screen).toHavePathnameWithParams(`/provider/finance/compare?month=${month}`);
  for (const title of ["Recebido", "Gastos", "Saldo", `No ano de ${month.slice(0, 4)}`])
    expect(await screen.findByRole("header", { name: title })).toBeTruthy();
  const previous = formatFinanceMonth(addMonths(month, -1));
  // R$ 150,00 more received and left over; expenses the same as last month.
  expect(screen.getAllByText(new RegExp(`a mais que em ${previous}`))).toHaveLength(2);
  expect(screen.getByText(`Igual a ${previous}.`)).toBeTruthy();
});

test("after an income of a service it asks for its expenses, and after an expense for the income: one flow, nothing forgotten", async () => {
  await openFinance();
  // An expense first, for a new outside service.
  await fireEvent.press(screen.getByRole("button", { name: "Gasto" }));
  await fireEvent.changeText(await screen.findByLabelText("Valor em reais"), "12000");
  await chooseReason("Material");
  await fireEvent.press(screen.getByRole("radio", { name: "Serviço de fora do app" }));
  await fireEvent.changeText(await screen.findByLabelText("Qual serviço você fez?"), "Quadro de luz – Seu João");
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  // Nothing received yet: it asks for the income, showing the service so far.
  expect(await screen.findByRole("header", { name: "Já recebeu por este serviço?" })).toBeTruthy();
  expect(screen.getByText("Gasto anotado")).toBeTruthy();
  expect(screen.getByText("Serviço de fora do app: Quadro de luz – Seu João")).toBeTruthy();
  expect(screen.getByText("Até agora neste serviço:")).toBeTruthy();
  const [job] = [...jobs.values()];
  await fireEvent.press(screen.getByRole("button", { name: "Anotar ganho deste serviço" }));
  // The income opens already tied to the same service.
  expect(screen).toHavePathnameWithParams(`/provider/finance/edit?kind=INCOME&jobId=${job.id}`);
  await screen.findByText("LIGADO AO SERVIÇO DE FORA DO APP");
  await fillIncome("40000", "Troca do quadro");
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  // Received and spent: it offers more expenses, and shows what was left.
  expect(await screen.findByRole("header", { name: "Teve mais algum gasto neste serviço?" })).toBeTruthy();
  expect(screen.getByText("R$ 280,00")).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Anotar gasto deste serviço" }));
  await screen.findByText("LIGADO AO SERVIÇO DE FORA DO APP");
  await fireEvent.changeText(await screen.findByLabelText("Valor em reais"), "3000");
  await chooseReason("Deslocamento e combustível");
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  expect(await screen.findByRole("header", { name: "Teve outro gasto neste serviço?" })).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Terminei" }));
  // Back on the summary, with the three values of the service.
  await screen.findByRole("button", { name: /^Lançamentos do mês\. 3 lançamentos/ });
  expect(writes().filter((c) => c.path === "finance/entries").map((c) => c.body)).toEqual([
    expect.objectContaining({ kind: "EXPENSE", jobId: job.id, amountCents: 12000 }),
    expect.objectContaining({ kind: "INCOME", jobId: job.id, amountCents: 40000 }),
    expect.objectContaining({ kind: "EXPENSE", jobId: job.id, amountCents: 3000 }),
  ]);
  // A general expense, with no service, goes straight back.
  await fireEvent.press(screen.getByRole("button", { name: "Gasto" }));
  await fireEvent.changeText(await screen.findByLabelText("Valor em reais"), "5000");
  await chooseReason("Alimentação");
  await generalExpense();
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  await screen.findByRole("button", { name: /^Lançamentos do mês\. 4 lançamentos/ });
  expect(screen.queryByText("Gasto anotado")).toBeNull();
});

/** A registered client in the fixture (as if created earlier). */
function seedClient(name: string, document: string | null = null) {
  const client = {
    id: `70000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`,
    name,
    document,
    version: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    key: `seed-${counter}`,
  };
  clients.set(client.id, client);
  return client;
}
/** An income still to receive, due on `dueOn`. */
function seedReceivable(amountCents: number, dueOn: string, extra: Record<string, unknown> = {}) {
  return insert({
    kind: "INCOME",
    amountCents,
    occurredOn: addDays(today, -40),
    description: "Serviço",
    category: "SERVICE",
    paymentMethod: null,
    clientName: null,
    clientId: null,
    supplierName: null,
    status: "PENDING",
    dueOn,
    receivedOn: null,
    paidOn: null,
    requestId: null,
    jobId: null,
    ...extra,
  });
}

test("an income picks a registered client from the list, or registers a new one with a checked CPF", async () => {
  const names = ["Ana Lima", "Bruno Reis", "Carla Dias", "Dona Maria", "Eduardo Paz", "Fábio Luz"];
  for (const name of names) seedClient(name);
  seedClient("Construtora Azul", "12ABC34501DE35");
  await openFinance();
  await fireEvent.press(screen.getByRole("button", { name: "Ganho" }));
  await fillIncome("20000", "Troca de fiação");
  // The client is asked only for a service done outside the app.
  expect(screen.queryByRole("button", { name: /^Cliente/ })).toBeNull();
  await fireEvent.press(screen.getByRole("radio", { name: "Serviço de fora do app" }));
  const field = await screen.findByRole("button", { name: "Cliente: Sem cliente" });
  await fireEvent.press(field);
  expect(field).toBeExpanded();
  // The document shows under the name; a search box sits above the list.
  expect(screen.getByRole("radio", { name: "Construtora Azul, CNPJ 12.ABC.345/01DE-35" })).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText("Procurar cliente pelo nome"), "fabio");
  expect(screen.queryByRole("radio", { name: "Ana Lima" })).toBeNull();
  await fireEvent.press(screen.getByRole("radio", { name: "Fábio Luz" }));
  expect(screen.getByRole("button", { name: "Cliente: Fábio Luz" })).not.toBeExpanded();

  // "Cadastrar novo cliente" sits at the end of the list and opens a window.
  await fireEvent.press(screen.getByRole("button", { name: "Cliente: Fábio Luz" }));
  await fireEvent.press(screen.getByRole("button", { name: "Cadastrar novo cliente" }));
  await fireEvent.changeText(screen.getByLabelText("Nome do cliente"), "Gustavo Melo");
  await fireEvent.press(screen.getByRole("radio", { name: "CPF (pessoa)" }));
  await fireEvent.changeText(screen.getByLabelText("CPF"), "52998224724");
  expect(screen.getByLabelText("CPF").props.value).toBe("529.982.247-24");
  await fireEvent.press(screen.getByRole("button", { name: "Salvar cliente" }));
  expect(await screen.findByText("Este CPF não existe. Confira os números.")).toBeTruthy();
  expect(writes()).toHaveLength(0);
  await fireEvent.changeText(screen.getByLabelText("CPF"), "529.982.247-25");
  await fireEvent.press(screen.getByRole("button", { name: "Salvar cliente" }));
  expect(await screen.findByRole("button", { name: "Cliente: Gustavo Melo" })).toBeTruthy();
  expect(writes()[0].body).toMatchObject({ name: "Gustavo Melo", document: "52998224725" });
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  await fireEvent.press(await screen.findByRole("button", { name: "Não teve gasto" }));
  await screen.findByRole("button", { name: /^Lançamentos do mês\. 1 lançamento/ });
  const gustavo = [...clients.values()].find((c) => c.name === "Gustavo Melo")!;
  expect(writes().map((c) => c.path)).toEqual(["finance/clients", "finance/jobs", "finance/entries"]);
  expect(writes()[2].body).toMatchObject({ clientId: gustavo.id, clientName: "Gustavo Melo" });
  // Editing the income (of an outside service) shows the client and can take it off.
  await showEntries();
  await fireEvent.press(await screen.findByText("Troca de fiação"));
  await fireEvent.press(await screen.findByRole("button", { name: "Cliente (opcional): Gustavo Melo" }));
  await fireEvent.press(screen.getByRole("radio", { name: "Sem cliente" }));
  await fireEvent.press(screen.getByRole("button", { name: "Salvar alterações" }));
  await screen.findByRole("button", { name: /^Lançamentos do mês\./ });
  expect(writes()[3].body).toMatchObject({ clientName: null });
  expect(writes()[3].body).not.toHaveProperty("clientId");
});

test("an outside service shows its client first, with what was done below", async () => {
  await openFinance();
  await fireEvent.press(screen.getByRole("button", { name: "Ganho" }));
  await fillIncome("20000", "Instalação");
  await fireEvent.press(screen.getByRole("radio", { name: "Serviço de fora do app" }));
  // No client registered yet: the field offers to register the first one.
  await fireEvent.press(await screen.findByRole("button", { name: "Cadastrar cliente" }));
  await fireEvent.changeText(screen.getByLabelText("Nome do cliente"), "  Dona   Maria ");
  await fireEvent.press(screen.getByRole("button", { name: "Salvar cliente" }));
  expect(await screen.findByRole("button", { name: "Cliente: Dona Maria" })).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  // Right after saving: who it was for, then the service.
  expect(await screen.findByText("Cliente: Dona Maria")).toBeTruthy();
  expect(screen.getByText("Serviço de fora do app: Instalação")).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Não teve gasto" }));
  await screen.findByRole("button", { name: /^Lançamentos do mês\. 1 lançamento/ });
  // The entry's card says it was a service outside the app.
  await showEntries();
  const entry = await screen.findByRole("button", { name: /^Ganho\. Instalação\. Serviço de fora do app\./ });
  expect(within(entry).getByText("Serviço de fora do app")).toBeTruthy();

  // Serviços: the client leads the card.
  await fireEvent.press(screen.getByRole("button", { name: /^Serviços./ }));
  const card = await screen.findByRole("button", {
    name: "Dona Maria. Serviço: Instalação. Serviço de fora do app.",
  });
  expect(within(card).getByText("Dona Maria")).toBeTruthy();
  expect(within(card).getByText("Serviço: Instalação")).toBeTruthy();
  await fireEvent.press(card);
  expect(await screen.findByText("Serviço de fora do app: Instalação")).toBeTruthy();
  // A value noted from the service names both.
  await fireEvent.press(screen.getByRole("button", { name: "Gasto" }));
  await screen.findByText("LIGADO AO SERVIÇO DE FORA DO APP");
  expect(screen.getByText("Dona Maria")).toBeTruthy();
  expect(screen.getByText("Serviço: Instalação")).toBeTruthy();
});

test("an expense picks an outside service by client and what was done; an income always starts a new one", async () => {
  seedClient("Dona Maria");
  await openFinance();
  await fireEvent.press(screen.getByRole("button", { name: "Ganho" }));
  await fillIncome("20000", "Instalação");
  await fireEvent.press(screen.getByRole("radio", { name: "Serviço de fora do app" }));
  await fireEvent.press(await screen.findByRole("button", { name: "Cliente: Sem cliente" }));
  await fireEvent.press(screen.getByRole("radio", { name: "Dona Maria" }));
  // Another kind of service starts without a client; "Outros ganhos" asks what it is instead.
  await fireEvent.press(screen.getByRole("radio", { name: "Outros ganhos" }));
  expect(screen.queryByRole("button", { name: /^Cliente/ })).toBeNull();
  expect(screen.getByLabelText("O que é esse ganho?").props.value).toBe("Instalação");
  await fireEvent.press(screen.getByRole("radio", { name: "Serviço de fora do app" }));
  await fireEvent.press(await screen.findByRole("button", { name: "Cliente: Sem cliente" }));
  await fireEvent.press(screen.getByRole("radio", { name: "Dona Maria" }));
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  await fireEvent.press(await screen.findByRole("button", { name: "Não teve gasto" }));
  await screen.findByRole("button", { name: /^Lançamentos do mês\. 1 lançamento/ });
  // An expense for the same service: picked by "Dona Maria · Instalação".
  await fireEvent.press(screen.getByRole("button", { name: "Gasto" }));
  await fireEvent.changeText(await screen.findByLabelText("Valor em reais"), "3000");
  await chooseReason("Material");
  await fireEvent.press(screen.getByRole("radio", { name: "Serviço de fora do app" }));
  await fireEvent.press(await screen.findByRole("radio", { name: "Dona Maria · Instalação" }));
  await fireEvent.press(screen.getByRole("radio", { name: "Novo serviço" }));
  // For an expense, the client comes later with the income.
  expect(
    screen.getByText("Escreva o que foi feito. O cliente aparece quando você anotar o ganho deste serviço."),
  ).toBeTruthy();
  await fireEvent.press(screen.getByRole("radio", { name: "Dona Maria · Instalação" }));
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  await fireEvent.press(await screen.findByRole("button", { name: "Terminei" }));
  await screen.findByRole("button", { name: /^Lançamentos do mês\. 2 lançamentos/ });
  const [job] = [...jobs.values()];
  expect(writes().at(-1)!.body).toMatchObject({ kind: "EXPENSE", jobId: job.id });
  // A new income from Finanças never lists the services: it starts a new one.
  await fireEvent.press(screen.getByRole("button", { name: "Ganho" }));
  await fireEvent.changeText(await screen.findByLabelText("Valor em reais"), "10000");
  await fireEvent.press(screen.getByRole("radio", { name: "Serviço de fora do app" }));
  expect(await screen.findByRole("button", { name: "Cliente: Sem cliente" })).toBeTruthy();
  expect(screen.queryByRole("radio", { name: "Dona Maria · Instalação" })).toBeNull();
  expect(screen.queryByRole("radio", { name: "Novo serviço" })).toBeNull();
  // An expense that was tied to a service, switched to an income, does not keep it.
  await fireEvent.press(screen.getByRole("radio", { name: "Gasto (saiu dinheiro)" }));
  await fireEvent.press(await screen.findByRole("radio", { name: "Dona Maria · Instalação" }));
  await fireEvent.press(screen.getByRole("radio", { name: "Ganho (entrou dinheiro)" }));
  expect(screen.queryByRole("radio", { name: "Dona Maria · Instalação" })).toBeNull();
  await fireEvent.changeText(screen.getByLabelText("Qual serviço você fez?"), "Outra instalação");
  await fireEvent.press(screen.getByRole("button", { name: "Cliente: Sem cliente" }));
  await fireEvent.press(screen.getByRole("radio", { name: "Dona Maria" }));
  await fireEvent.press(screen.getByRole("button", { name: "Salvar" }));
  await fireEvent.press(await screen.findByRole("button", { name: /^Não teve (mais )?gasto/ }));
  await screen.findByRole("button", { name: /^Lançamentos do mês\. 3 lançamentos/ });
  expect(jobs.size).toBe(2);
  expect(writes().at(-1)!.body).toMatchObject({ kind: "INCOME", jobId: [...jobs.keys()][1], clientName: "Dona Maria" });
});

test("a value of an outside service says so on its card in Contas", async () => {
  seedReceivable(15000, addDays(today, 5), { description: "Pintura", jobId: "60000000-0000-4000-8000-000000000099" });
  seedReceivable(5000, addDays(today, 6), { description: "Conserto" });
  await openFinance();
  await fireEvent.press(await screen.findByLabelText(/^A receber: 2 valores/));
  const outside = await screen.findByRole("button", { name: /^Ganho\. Pintura\. Serviço de fora do app\./ });
  expect(within(outside).getByText("Serviço de fora do app")).toBeTruthy();
  const plain = screen.getByRole("button", { name: /^Ganho\. Conserto\./ });
  expect(within(plain).queryByText("Serviço de fora do app")).toBeNull();
});

test("Serviços shows the last registered first and finds a service by the client's name", async () => {
  for (const [name, client] of [["Pintura da sala", "Ana Lima"], ["Troca do telhado", "Bruno Reis"]]) {
    const job = {
      id: `60000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`,
      name,
      createdAt: new Date().toISOString(),
      clientName: null,
      key: `seed-${counter}`,
    };
    jobs.set(job.id, job);
    seedReceivable(10000, addDays(today, 5), { jobId: job.id, clientName: client, description: name });
  }
  await openFinance();
  await fireEvent.press(screen.getByRole("button", { name: /^Serviços./ }));
  await screen.findByText("Os últimos cadastrados aparecem primeiro.");
  const cards = () =>
    screen.getAllByRole("button", { name: /Serviço de fora do app\.$/ }).map((card) => card.props.accessibilityLabel);
  expect(cards()).toEqual([
    "Bruno Reis. Serviço: Troca do telhado. Serviço de fora do app.",
    "Ana Lima. Serviço: Pintura da sala. Serviço de fora do app.",
  ]);
  // Part of the name, without accents or capitals.
  await fireEvent.changeText(screen.getByLabelText("Procurar pelo nome do cliente"), "ANA ");
  expect(cards()).toEqual(["Ana Lima. Serviço: Pintura da sala. Serviço de fora do app."]);
  // What was done also matches.
  await fireEvent.changeText(screen.getByLabelText("Procurar pelo nome do cliente"), "telhado");
  expect(cards()).toEqual(["Bruno Reis. Serviço: Troca do telhado. Serviço de fora do app."]);
  await fireEvent.changeText(screen.getByLabelText("Procurar pelo nome do cliente"), "Zé");
  expect(screen.getByText("Nenhum serviço encontrado com esse nome.")).toBeTruthy();
  expect(screen.queryAllByRole("button", { name: /Serviço de fora do app\.$/ })).toHaveLength(0);
});

test("Clientes registers and fixes clients, with the new CNPJ with letters and one client per document", async () => {
  await openFinance();
  await fireEvent.press(screen.getByRole("button", { name: /^Clientes\./ }));
  expect(await screen.findByText("Nenhum cliente cadastrado")).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Cadastrar cliente" }));
  await fireEvent.changeText(screen.getByLabelText("Nome do cliente"), "Construtora Azul");
  await fireEvent.press(screen.getByRole("radio", { name: "CNPJ (empresa)" }));
  await fireEvent.changeText(screen.getByLabelText("CNPJ"), "12abc34501de35");
  expect(screen.getByLabelText("CNPJ").props.value).toBe("12.ABC.345/01DE-35");
  await fireEvent.press(screen.getByRole("button", { name: "Salvar cliente" }));
  expect(await screen.findByText("Construtora Azul cadastrado.")).toBeTruthy();
  expect(screen.getByText("CNPJ 12.ABC.345/01DE-35")).toBeTruthy();
  // The same document cannot be used twice; the API says for whom.
  await fireEvent.press(screen.getByRole("button", { name: "Cadastrar cliente" }));
  await fireEvent.changeText(screen.getByLabelText("Nome do cliente"), "Azul Obras");
  await fireEvent.press(screen.getByRole("radio", { name: "CNPJ (empresa)" }));
  await fireEvent.changeText(screen.getByLabelText("CNPJ"), "12ABC34501DE35");
  await fireEvent.press(screen.getByRole("button", { name: "Salvar cliente" }));
  expect((await screen.findAllByText("Este CPF/CNPJ já está cadastrado para Construtora Azul.")).length).toBeGreaterThan(0);
  await fireEvent.press(screen.getByRole("button", { name: "Fechar" }));
  // Tapping a client opens it to fix the name.
  await fireEvent.press(screen.getByRole("button", { name: /^Construtora Azul\./ }));
  expect(screen.getByLabelText("Nome do cliente").props.value).toBe("Construtora Azul");
  await fireEvent.changeText(screen.getByLabelText("Nome do cliente"), "Construtora Azul Ltda");
  await fireEvent.press(screen.getByRole("button", { name: "Salvar alterações" }));
  expect(await screen.findByText("Construtora Azul Ltda: dados atualizados.")).toBeTruthy();
  const patch = writes().at(-1)!;
  expect(patch.method).toBe("PATCH");
  expect(patch.body).toEqual({ version: 1, name: "Construtora Azul Ltda", document: "12ABC34501DE35" });
});

test("Clientes em atraso groups late values by client and marks a client as paid all at once", async () => {
  const maria = seedClient("Maria Souza", "52998224725");
  seedReceivable(10000, addDays(today, -20), { clientId: maria.id, clientName: "Maria Souza", description: "Pintura" });
  seedReceivable(5000, addDays(today, -3), { clientId: maria.id, clientName: "Maria Souza", description: "Reparo" });
  seedReceivable(7000, addDays(today, 10), { clientId: maria.id, clientName: "Maria Souza", description: "Portão" });
  seedReceivable(3000, addDays(today, -5), { clientName: "João", description: "Tomada" });
  seedReceivable(2000, addDays(today, -1), { description: "Sem nome" });
  await openFinance();
  await fireEvent.press(await screen.findByRole("button", { name: /^Clientes em atraso\. 4 valores atrasados/ }));
  expect(await screen.findByText("TOTAL EM ATRASO")).toBeTruthy();
  expect(screen.getByText("R$ 200,00")).toBeTruthy();
  expect(screen.getByText(/^2 clientes · 4 valores atrasados/)).toBeTruthy();
  // Longest late first; values without a client go last, without "Cliente pagou".
  const headers = screen.getAllByRole("header").map((h) => [h.props.children].flat().join(""));
  expect(headers.filter((h) => ["Maria Souza", "João", "Sem cliente informado"].includes(h))).toEqual([
    "Maria Souza",
    "João",
    "Sem cliente informado",
  ]);
  expect(screen.getByText("CPF 529.982.247-25")).toBeTruthy();
  expect(screen.getByText("Mais 1 valor para receber depois.")).toBeTruthy();
  expect(screen.getAllByRole("button", { name: "Cliente pagou" })).toHaveLength(2);
  expect(screen.getByText(/Estes ganhos não têm cliente/)).toBeTruthy();

  await fireEvent.press(screen.getAllByRole("button", { name: "Cliente pagou" })[0]);
  expect(screen.getByRole("header", { name: "Maria Souza pagou" })).toBeTruthy();
  expect(screen.getByRole("radio", { name: "Só os atrasados (R$ 150,00)" })).toBeChecked();
  await fireEvent.press(screen.getByRole("radio", { name: "Ontem" }));
  await fireEvent.press(screen.getByRole("button", { name: "Confirmar: recebi R$ 150,00" }));
  expect(await screen.findByText(`2 valores de Maria Souza marcados como recebidos em ${yesterday.split("-").reverse().join("/")}, R$ 150,00.`)).toBeTruthy();
  const call = writes().at(-1)!;
  expect(call.path).toBe("finance/entries/receive-many");
  expect(call.body).toMatchObject({ receivedOn: yesterday });
  expect((call.body.items as unknown[]).length).toBe(2);
  // Maria now only has a value not due yet, so she leaves the late list.
  await screen.findByText(/^1 cliente · 2 valores atrasados/);
  expect(screen.queryByRole("header", { name: "Maria Souza" })).toBeNull();
  expect([...entries.values()].filter((e) => e.status === "RECEIVED" && e.receivedOn === yesterday)).toHaveLength(2);
});

// ---------------------------------------------------------------- receipts

/** An outside service with a received income (Maria) and one still to receive. */
function seedService() {
  const job = { id: "60000000-0000-4000-8000-000000000099", name: "Quadro de luz", createdAt: new Date().toISOString(), clientName: null, key: "seed" };
  jobs.set(job.id, job);
  const base = {
    kind: "INCOME",
    occurredOn: today,
    description: "Troca do quadro de luz",
    category: "SERVICE",
    paymentMethod: "PIX",
    supplierName: null,
    requestId: null,
    jobId: job.id,
    clientId: null,
    paidOn: null,
  };
  const paid = insert({ ...base, amountCents: 15000, clientName: "Maria Souza", status: "RECEIVED", receivedOn: today, dueOn: null });
  const open = insert({ ...base, amountCents: 5000, clientName: "Maria Souza", status: "PENDING", receivedOn: null, dueOn: addDays(today, 10) });
  return { job, paid, open };
}

test("a received income gets a receipt: receipt data first, then a preview, the PDF to send, and cancel", async () => {
  await openFinance();
  const { job, paid } = seedService();
  await act(() => router.push({ pathname: "/provider/finance/service", params: { jobId: job.id } }));
  await screen.findByText("Ganhos (2)");
  // Only the received value can have a receipt; the other says why not.
  expect(screen.getAllByRole("button", { name: "Emitir recibo" })).toHaveLength(1);
  expect(screen.getByText("O recibo fica disponível quando você marcar este valor como recebido.")).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Emitir recibo" }));
  // The first time it asks for the receipt data, filled with what the app knows.
  await screen.findByText(/^Antes do primeiro recibo, confira os seus dados./);
  expect(screen.getByLabelText("Seu nome ou o nome da sua empresa").props.value).toBe("Pessoa Teste");
  expect(screen.getByLabelText("Cidade que aparece no recibo").props.value).toBe("Araranguá");
  await fireEvent.changeText(screen.getByLabelText("Seu nome ou o nome da sua empresa"), "  Pessoa   Eletricista ");
  await fireEvent.press(screen.getByRole("button", { name: "Salvar e continuar" }));
  await screen.findByText("CONFIRA ANTES DE EMITIR");
  expect(writes().at(-1)).toMatchObject({
    path: "finance/issuer",
    method: "PUT",
    body: { version: null, name: "Pessoa Eletricista", document: null, city: "Araranguá", state: "SC" },
  });
  expect(screen.getByText(/cento e cinquenta reais/)).toBeTruthy();
  expect(screen.getByText(/^Depois de emitido, o valor, a data, o cliente/)).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Emitir recibo" }));
  await screen.findByText("RECIBO Nº 0001");
  expect(writes().at(-1)!.path).toBe(`finance/entries/${paid.id}/receipt`);
  expect(Object.keys(writes().at(-1)!.body)).toEqual(["idempotencyKey"]);
  expect(
    screen.getByText("Recebi de Maria Souza a quantia de R$ 150,00 (cento e cinquenta reais), referente a Troca do quadro de luz."),
  ).toBeTruthy();
  expect(screen.getByText("Forma de pagamento: Pix.")).toBeTruthy();
  // No blank line to sign by hand: who signed electronically, when, and the code.
  expect(screen.getByText("Assinado eletronicamente por Pessoa Eletricista")).toBeTruthy();
  expect(screen.getByText(/^Em \d{2}\/\d{2}\/\d{4} às \d{2}:\d{2}$/)).toBeTruthy();
  expect(screen.getByText("Código do recibo: ABCDE-23456")).toBeTruthy();
  // "Enviar ao cliente" makes the PDF and opens the phone's share menu.
  await fireEvent.press(screen.getByRole("button", { name: "Enviar ao cliente" }));
  expect(jest.mocked(Print.printToFileAsync)).toHaveBeenCalledTimes(1);
  expect(jest.mocked(Print.printToFileAsync).mock.calls[0][0]!.html).toContain("RECIBO Nº 0001");
  expect(jest.mocked(Sharing.shareAsync)).toHaveBeenCalledWith(
    "file:///recibo.pdf",
    expect.objectContaining({ mimeType: "application/pdf" }),
  );
  // Back in the service, the income shows its receipt.
  await act(() => router.back());
  await fireEvent.press(await screen.findByRole("button", { name: "Ver recibo Nº 0001" }));
  await screen.findByText("RECIBO Nº 0001");
  // Canceling asks first, keeps the receipt marked and allows a new one.
  await fireEvent.press(screen.getByRole("button", { name: "Cancelar recibo" }));
  await screen.findByText(/^Cancelar o recibo Nº 0001?/);
  await fireEvent.changeText(screen.getByLabelText("Motivo (opcional)"), "Valor errado");
  await fireEvent.press(screen.getByRole("button", { name: "Cancelar recibo" }));
  await screen.findByText(/^CANCELADO em .*\. Motivo: Valor errado$/);
  expect(writes().at(-1)).toMatchObject({ path: `finance/receipts/${receipts[0].id}/cancel`, body: { reason: "Valor errado" } });
  expect(screen.queryByRole("button", { name: "Enviar ao cliente" })).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Emitir recibo novo" }));
  await screen.findByText("CONFIRA ANTES DE EMITIR");
});

test("an income with a receipt says so in its form; one without a client asks who paid, and typed text is escaped in the PDF", async () => {
  await openFinance();
  issuer = { name: "Pessoa", document: null, city: "Araranguá", state: "SC", version: 1, updatedAt: new Date().toISOString() };
  const { paid } = seedService();
  const loose = insert({ ...without(paid, "id", "revisions", "version", "createdAt", "updatedAt", "deletedAt"), clientName: null, amountCents: 10001 });
  await act(() => router.push({ pathname: "/provider/finance/receipt", params: { entryId: loose.id } }));
  await screen.findByText("Quem pagou?");
  expect(screen.getByText(/cem reais e um centavo/)).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Emitir recibo" }));
  expect(await screen.findByText("Escreva o nome de quem pagou.")).toBeTruthy();
  expect(writes()).toHaveLength(0);
  await fireEvent.changeText(screen.getByLabelText("Nome de quem pagou"), "Zé <Obras>");
  await fireEvent.press(screen.getByRole("radio", { name: "CPF (pessoa)" }));
  await fireEvent.changeText(screen.getByLabelText("CPF"), "529.982.247-25");
  await fireEvent.press(screen.getByRole("button", { name: "Emitir recibo" }));
  await screen.findByText("RECIBO Nº 0001");
  expect(writes().at(-1)!.body).toMatchObject({ payerName: "Zé <Obras>", payerDocument: "52998224725" });
  expect(screen.getByText(/^Recebi de Zé <Obras>, CPF 529\.982\.247-25, a quantia de R\$ 100,01/)).toBeTruthy();
  // The issuer's document goes with the electronic signature.
  expect(screen.getByText("Assinado eletronicamente por Pessoa")).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Enviar ao cliente" }));
  const html = jest.mocked(Print.printToFileAsync).mock.calls[0][0]!.html!;
  expect(html).toContain("Zé &#60;Obras&#62;");
  expect(html).not.toContain("<Obras>");
  // The income's form tells what stays as the receipt says.
  await act(() => router.push({ pathname: "/provider/finance/edit", params: { id: loose.id } }));
  await screen.findByText("RECIBO Nº 0001 EMITIDO");
  expect(screen.getByText(/^O valor, a data do recebimento, a forma de pagamento, o cliente/)).toBeTruthy();
  // A received income without a receipt offers one from its form.
  await act(() => router.push({ pathname: "/provider/finance/edit", params: { id: paid.id } }));
  await fireEvent.press(await screen.findByRole("button", { name: "Emitir recibo deste ganho" }));
  expect(screen).toHavePathnameWithParams(`/provider/finance/receipt?entryId=${paid.id}`);
});

test("Dados do recibo opens from Finanças and saves the name, document and city", async () => {
  await openFinance();
  await fireEvent.press(screen.getByRole("button", { name: /^Dados do recibo/ }));
  await screen.findByText("O seu nome e a cidade que aparecem nos recibos que você entrega aos clientes.");
  await fireEvent.press(screen.getByRole("radio", { name: "CNPJ (empresa ou MEI)" }));
  await fireEvent.changeText(screen.getByLabelText("CNPJ"), "11.222.333/0001-80");
  await fireEvent.press(screen.getByRole("button", { name: "Salvar dados do recibo" }));
  expect(await screen.findByText("Este CNPJ não existe. Confira.")).toBeTruthy();
  expect(writes()).toHaveLength(0);
  await fireEvent.changeText(screen.getByLabelText("CNPJ"), "11.222.333/0001-81");
  await fireEvent.press(screen.getByRole("button", { name: "Salvar dados do recibo" }));
  await screen.findByText("Dados salvos. Eles valem para os próximos recibos.");
  expect(writes().at(-1)!.body).toEqual({ version: null, name: "Pessoa Teste", document: "11222333000181", city: "Araranguá", state: "SC" });
  // Saving again goes with the current version.
  await fireEvent.press(screen.getByRole("button", { name: "Salvar dados do recibo" }));
  await act(async () => {});
  expect(writes().at(-1)!.body).toMatchObject({ version: 1 });
});

test("before issuing, the preview shows the CPF that comes from the registered client", async () => {
  await openFinance();
  issuer = { name: "Pessoa", document: null, city: "Araranguá", state: "SC", version: 1, updatedAt: new Date().toISOString() };
  const client = {
    id: "70000000-0000-4000-8000-000000000099",
    name: "Maria Souza",
    document: "52998224725",
    version: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    key: "seed-client",
  };
  clients.set(client.id, client);
  const { paid } = seedService();
  entries.set(paid.id, { ...paid, clientId: client.id });
  await act(() => router.push({ pathname: "/provider/finance/receipt", params: { entryId: paid.id } }));
  await screen.findByText("CONFIRA ANTES DE EMITIR");
  expect(screen.getByText(/^Recebi de Maria Souza, CPF 529\.982\.247-25, a quantia de R\$ 150,00/)).toBeTruthy();
  expect(screen.getByText(/^O CPF vem do cadastro do cliente em Finanças › Clientes\./)).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Emitir recibo" }));
  await screen.findByText("RECIBO Nº 0001");
  expect(screen.getByText(/^Recebi de Maria Souza, CPF 529\.982\.247-25, a quantia de/)).toBeTruthy();
  // A client registered without a document: no CPF and no notice.
  clients.set(client.id, { ...client, document: null });
  receipts = [];
  await act(() => router.push({ pathname: "/provider/finance/receipt", params: { entryId: paid.id } }));
  await screen.findByText("CONFIRA ANTES DE EMITIR");
  expect(screen.getByText(/^Recebi de Maria Souza a quantia de R\$ 150,00/)).toBeTruthy();
  expect(screen.queryByText(/vem do cadastro do cliente/)).toBeNull();
});

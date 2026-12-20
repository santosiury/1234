import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { Test } from "@nestjs/testing";
import { ConfigService } from "@nestjs/config";
import type {
  AuthTokens,
  FinanceBatchResult,
  FinanceClient,
  FinanceEntry,
  FinanceEntryDetail,
  FinanceIssuer,
  FinanceIssuerView,
  FinanceJob,
  FinanceJobLedger,
  FinanceLinkableRequest,
  FinancePage,
  FinanceReceipt,
  FinanceReceiveManyResult,
  FinanceRequestLedger,
  FinanceServiceSummary,
  FinanceSummary,
} from "@omini/shared";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/configure-app";
import { AuthRepository } from "../src/auth/auth.repository";
import { FinanceRepository } from "../src/finance/finance.repository";
import { FinanceRateGuard } from "../src/finance/finance.guards";
import { MemoryAuthRepository } from "./support/memory-auth.repository";
import { MemoryFinanceRepository } from "./support/memory-finance.repository";

type Options = { enabled?: boolean; rate?: boolean };

async function fixture(options: Options = {}) {
  const auth = new MemoryAuthRepository();
  const repo = new MemoryFinanceRepository(auth);
  let builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(AuthRepository)
    .useValue(auth)
    .overrideProvider(FinanceRepository)
    .useValue(repo)
    .overrideProvider(ConfigService)
    .useValue(
      new ConfigService({
        AUTH_ENABLED: true,
        PERSISTENCE_ENABLED: false,
        FINANCE_ENABLED: options.enabled ?? true,
        NODE_ENV: "test",
        JWT_ACCESS_SECRET: randomBytes(64).toString("base64"),
        CORS_ORIGINS: [],
      }),
    );
  if (!options.rate)
    builder = builder.overrideProvider(FinanceRateGuard).useValue({ canActivate: () => true });
  const module = await builder.compile();
  const app = module.createNestApplication({ logger: false });
  configureApp(app);
  await app.listen(0, "127.0.0.1");
  const base = await app.getUrl();
  const call = (path: string, method = "GET", body?: unknown, tokens?: AuthTokens) =>
    fetch(base + "/api/" + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(tokens ? { Authorization: `Bearer ${tokens.accessToken}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  let seq = 0;
  async function login(profiles: ("client" | "provider")[] = ["client", "provider"]) {
    const email = `finance${seq++}@example.test`;
    await call("auth/register", "POST", {
      contact: { phone: "+5548998765432", hasWhatsapp: true, shareContact: true },
      displayName: "Pessoa Teste",
      email,
      password: "uma senha de teste segura",
      profiles,
    });
    const response = await call("auth/login", "POST", {
      email,
      password: "uma senha de teste segura",
    });
    assert.equal(response.status, 200);
    return (await response.json()) as AuthTokens;
  }
  return { app, auth, repo, call, login };
}

const income = (extra: Record<string, unknown> = {}) => ({
  idempotencyKey: randomUUID(),
  kind: "INCOME",
  amountCents: 15000,
  occurredOn: "2026-12-10",
  description: "Instalação de chuveiro",
  category: "SERVICE",
  paymentMethod: "PIX",
  clientName: "Maria",
  status: "RECEIVED",
  dueOn: null,
  receivedOn: "2026-12-10",
  requestId: null,
  ...extra,
});
/** A paid expense; paidOn follows occurredOn unless the test sets it. */
const expense = (extra: Record<string, unknown> = {}) => ({
  idempotencyKey: randomUUID(),
  kind: "EXPENSE",
  amountCents: 4590,
  occurredOn: "2026-12-11",
  description: "Fios e disjuntor",
  category: "MATERIAL",
  status: "PAID",
  paidOn: (extra.occurredOn as string | undefined) ?? "2026-12-11",
  ...extra,
});
/** An expense to pay later. */
const payable = (extra: Record<string, unknown> = {}) =>
  expense({ status: "PENDING", paidOn: null, dueOn: "2027-01-10", ...extra });
/** One line of a batch: an entry without its own idempotency key. */
const batchItem = (extra: Record<string, unknown> = {}) => {
  const line: Record<string, unknown> = expense(extra);
  delete line.idempotencyKey;
  return line;
};
const editable = (e: FinanceEntryDetail, extra: Record<string, unknown> = {}) => ({
  idempotencyKey: randomUUID(),
  version: e.version,
  amountCents: e.amountCents,
  occurredOn: e.occurredOn,
  description: e.description,
  category: e.category,
  paymentMethod: e.paymentMethod,
  clientName: e.clientName,
  supplierName: e.supplierName,
  status: e.status,
  dueOn: e.dueOn,
  receivedOn: e.receivedOn,
  paidOn: e.paidOn,
  ...extra,
});

async function json<T>(response: Response, status: number): Promise<T> {
  const body = await response.json();
  assert.equal(response.status, status, JSON.stringify(body));
  return body as T;
}

test("the module does not exist while FINANCE_ENABLED is off", async () => {
  const f = await fixture({ enabled: false });
  try {
    const provider = await f.login();
    for (const response of [
      await f.call("finance/summary?month=2026-12"),
      await f.call("finance/summary?month=2026-12", "GET", undefined, provider),
      await f.call("finance/entries", "POST", income(), provider),
    ])
      assert.equal(response.status, 404);
    assert.equal(f.repo.transactions, 0);
  } finally {
    await f.app.close();
  }
});

test("only a signed-in account with a provider profile reaches the ledger", async () => {
  const f = await fixture();
  try {
    assert.equal((await f.call("finance/summary?month=2026-12")).status, 401);
    const client = await f.login(["client"]);
    const refused = await json<{ code: string }>(
      await f.call("finance/entries", "POST", income(), client),
      403,
    );
    assert.equal(refused.code, "PROVIDER_REQUIRED");
    assert.equal(f.repo.entries.size, 0);
  } finally {
    await f.app.close();
  }
});

test("creates entries with an audit revision and never caches responses", async () => {
  const f = await fixture();
  try {
    const provider = await f.login();
    const response = await f.call("finance/entries", "POST", income(), provider);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const created = await json<FinanceEntryDetail>(response, 201);
    assert.equal(created.amountCents, 15000);
    assert.equal(created.version, 1);
    assert.deepEqual(
      created.revisions.map((r) => [r.action, r.version, r.amountCents]),
      [["CREATE", 1, 15000]],
    );
    // Expense fields that only apply to income default to null.
    const spent = await json<FinanceEntryDetail>(
      await f.call("finance/entries", "POST", expense(), provider),
      201,
    );
    assert.equal(spent.clientName, null);
    assert.equal(spent.paymentMethod, null);
    const page = await json<FinancePage>(
      await f.call("finance/entries?month=2026-12", "GET", undefined, provider),
      200,
    );
    assert.deepEqual(
      page.items.map((e) => e.id),
      [spent.id, created.id],
    );
    assert.equal(page.nextPage, null);
  } finally {
    await f.app.close();
  }
});

test("shared business rules reject invalid entries field by field", async () => {
  const f = await fixture();
  try {
    const provider = await f.login();
    const bad = await json<{ code: string; fields: string[]; details: { problems: Record<string, string> } }>(
      await f.call(
        "finance/entries",
        "POST",
        income({
          amountCents: 0,
          occurredOn: "2026-12-18",
          category: "MATERIAL",
          status: "PENDING",
          receivedOn: null,
          dueOn: null,
        }),
        provider,
      ),
      400,
    );
    assert.equal(bad.code, "VALIDATION_ERROR");
    assert.deepEqual(bad.fields.sort(), ["amountCents", "category", "dueOn", "occurredOn"]);
    assert.match(bad.details.problems.occurredOn, /futuro/);
    for (const body of [
      { ...income(), extra: true },
      income({ amountCents: 10.5 }),
      income({ kind: "LOAN" }),
      income({ idempotencyKey: "abc" }),
      expense({ clientName: "Maria" }),
      expense({ requestId: "not-a-uuid" }),
      expense({ paidOn: null }),
      income({ paidOn: "2026-12-10" }),
      income({ description: "linha\nquebrada" }),
    ])
      assert.equal((await f.call("finance/entries", "POST", body, provider)).status, 400);
    assert.equal(f.repo.entries.size, 0);
    // Text is normalised before it is stored.
    const tidy = await json<FinanceEntryDetail>(
      await f.call(
        "finance/entries",
        "POST",
        income({ description: "  Troca   de  resistência ", clientName: "   " }),
        provider,
      ),
      201,
    );
    assert.equal(tidy.description, "Troca de resistência");
    assert.equal(tidy.clientName, null);
  } finally {
    await f.app.close();
  }
});

test("another provider can neither see nor change an entry", async () => {
  const f = await fixture();
  try {
    const owner = await f.login();
    const intruder = await f.login();
    const entry = await json<FinanceEntryDetail>(
      await f.call("finance/entries", "POST", income(), owner),
      201,
    );
    for (const [path, method, body] of [
      [`finance/entries/${entry.id}`, "GET", undefined],
      [`finance/entries/${entry.id}`, "PATCH", editable(entry, { amountCents: 1 })],
      [`finance/entries/${entry.id}/delete`, "POST", { idempotencyKey: randomUUID(), version: 1 }],
      [`finance/entries/${entry.id}/receive`, "POST", { idempotencyKey: randomUUID(), version: 1 }],
    ] as const) {
      const response = await f.call(path, method, body, intruder);
      assert.equal(response.status, 404, `${method} ${path}`);
    }
    const page = await json<FinancePage>(
      await f.call("finance/entries?month=2026-12", "GET", undefined, intruder),
      200,
    );
    assert.deepEqual(page.items, []);
    const summary = await json<FinanceSummary>(
      await f.call("finance/summary?month=2026-12", "GET", undefined, intruder),
      200,
    );
    assert.equal(summary.receivedCents, 0);
    assert.equal(f.repo.entries.get(entry.id)!.amountCents, 15000);
    assert.equal(f.repo.entries.get(entry.id)!.version, 1);
  } finally {
    await f.app.close();
  }
});

test("every write is idempotent and a reused key with other data is refused", async () => {
  const f = await fixture();
  try {
    const provider = await f.login();
    const body = income();
    const first = await json<FinanceEntryDetail>(
      await f.call("finance/entries", "POST", body, provider),
      201,
    );
    const again = await json<FinanceEntryDetail>(
      await f.call("finance/entries", "POST", body, provider),
      201,
    );
    assert.equal(again.id, first.id);
    assert.equal(f.repo.entries.size, 1);
    assert.equal(f.repo.revisionRows.length, 1);
    const reused = await json<{ code: string }>(
      await f.call("finance/entries", "POST", { ...body, amountCents: 999 }, provider),
      409,
    );
    assert.equal(reused.code, "IDEMPOTENCY_KEY_REUSED");
    // Replaying an edit returns the result instead of a version conflict.
    const edit = editable(first, { amountCents: 20000 });
    const edited = await json<FinanceEntryDetail>(
      await f.call(`finance/entries/${first.id}`, "PATCH", edit, provider),
      200,
    );
    const replay = await json<FinanceEntryDetail>(
      await f.call(`finance/entries/${first.id}`, "PATCH", edit, provider),
      200,
    );
    assert.equal(replay.version, edited.version);
    assert.equal(edited.version, 2);
    assert.deepEqual(
      edited.revisions.map((r) => [r.action, r.amountCents]),
      [
        ["CREATE", 15000],
        ["UPDATE", 20000],
      ],
    );
    // The same key cannot be recycled for a different kind of operation.
    const crossed = await f.call(
      `finance/entries/${first.id}/delete`,
      "POST",
      { idempotencyKey: edit.idempotencyKey, version: 2 },
      provider,
    );
    assert.equal(crossed.status, 409);
  } finally {
    await f.app.close();
  }
});

test("a stale version is refused with the current one", async () => {
  const f = await fixture();
  try {
    const provider = await f.login();
    const entry = await json<FinanceEntryDetail>(
      await f.call("finance/entries", "POST", income(), provider),
      201,
    );
    await json(await f.call(`finance/entries/${entry.id}`, "PATCH", editable(entry, { amountCents: 100 }), provider), 200);
    const stale = await json<{ code: string; details: { version: number } }>(
      await f.call(`finance/entries/${entry.id}`, "PATCH", editable(entry, { amountCents: 200 }), provider),
      409,
    );
    assert.equal(stale.code, "VERSION_CONFLICT");
    assert.equal(stale.details.version, 2);
    assert.equal(f.repo.entries.get(entry.id)!.amountCents, 100);
    // Kind and linked request are not editable.
    assert.equal(
      (
        await f.call(
          `finance/entries/${entry.id}`,
          "PATCH",
          { ...editable(entry), version: 2, kind: "EXPENSE" },
          provider,
        )
      ).status,
      400,
    );
  } finally {
    await f.app.close();
  }
});

test("a failed write leaves no partial entry behind", async () => {
  const f = await fixture();
  try {
    const provider = await f.login();
    f.repo.failNextAppend = true;
    const failed = await json<{ code: string; message: string }>(
      await f.call("finance/entries", "POST", income(), provider),
      503,
    );
    assert.equal(failed.code, "FINANCE_UNAVAILABLE");
    assert.doesNotMatch(failed.message, /simulated/);
    assert.equal(f.repo.entries.size, 0);
    assert.equal(f.repo.revisionRows.length, 0);
  } finally {
    await f.app.close();
  }
});

test("receivables, overdue and marking as received", async () => {
  const f = await fixture();
  try {
    const provider = await f.login();
    const pending = (dueOn: string, amountCents: number) =>
      f.call(
        "finance/entries",
        "POST",
        income({ status: "PENDING", receivedOn: null, dueOn, amountCents }),
        provider,
      );
    const late = await json<FinanceEntryDetail>(await pending("2026-12-01", 30000), 201);
    await json(await pending("2027-01-15", 50000), 201);
    const list = await json<FinanceEntry[]>(
      await f.call("finance/receivables", "GET", undefined, provider),
      200,
    );
    assert.deepEqual(list.map((e) => e.dueOn), ["2026-12-01", "2027-01-15"]);
    let summary = await json<FinanceSummary>(
      await f.call("finance/summary?month=2026-12", "GET", undefined, provider),
      200,
    );
    assert.equal(summary.today, "2026-12-17");
    assert.deepEqual(
      [summary.pendingCents, summary.pendingCount, summary.overdueCents, summary.overdueCount, summary.receivedCents],
      [80000, 2, 30000, 1, 0],
    );
    // Not in the future, and only a pending income can be received.
    assert.equal(
      (
        await f.call(
          `finance/entries/${late.id}/receive`,
          "POST",
          { idempotencyKey: randomUUID(), version: 1, receivedOn: "2026-12-18" },
          provider,
        )
      ).status,
      400,
    );
    const received = await json<FinanceEntryDetail>(
      await f.call(`finance/entries/${late.id}/receive`, "POST", { idempotencyKey: randomUUID(), version: 1 }, provider),
      200,
    );
    assert.equal(received.status, "RECEIVED");
    assert.equal(received.receivedOn, "2026-12-17");
    assert.equal(received.dueOn, "2026-12-01");
    assert.deepEqual(received.revisions.map((r) => r.action), ["CREATE", "RECEIVE"]);
    const twice = await json<{ code: string }>(
      await f.call(`finance/entries/${late.id}/receive`, "POST", { idempotencyKey: randomUUID(), version: 2 }, provider),
      409,
    );
    assert.equal(twice.code, "NOT_PENDING");
    summary = await json<FinanceSummary>(
      await f.call("finance/summary?month=2026-12", "GET", undefined, provider),
      200,
    );
    assert.deepEqual(
      [summary.pendingCents, summary.overdueCount, summary.receivedCents],
      [50000, 0, 30000],
    );
  } finally {
    await f.app.close();
  }
});

test("trash: excluded entries leave the totals, can be restored and expire after 30 days", async () => {
  const f = await fixture();
  try {
    const provider = await f.login();
    const entry = await json<FinanceEntryDetail>(
      await f.call("finance/entries", "POST", income(), provider),
      201,
    );
    const removed = await json<FinanceEntryDetail>(
      await f.call(`finance/entries/${entry.id}/delete`, "POST", { idempotencyKey: randomUUID(), version: 1 }, provider),
      200,
    );
    assert.ok(removed.deletedAt);
    const summary = await json<FinanceSummary>(
      await f.call("finance/summary?month=2026-12", "GET", undefined, provider),
      200,
    );
    assert.equal(summary.receivedCents, 0);
    assert.deepEqual(
      (await json<FinancePage>(await f.call("finance/entries?month=2026-12", "GET", undefined, provider), 200)).items,
      [],
    );
    assert.deepEqual(
      (await json<FinanceEntry[]>(await f.call("finance/trash", "GET", undefined, provider), 200)).map((e) => e.id),
      [entry.id],
    );
    assert.equal(
      (await f.call(`finance/entries/${entry.id}`, "PATCH", editable(removed), provider)).status,
      409,
    );
    const restored = await json<FinanceEntryDetail>(
      await f.call(`finance/entries/${entry.id}/restore`, "POST", { idempotencyKey: randomUUID(), version: 2 }, provider),
      200,
    );
    assert.equal(restored.deletedAt, null);
    assert.deepEqual(restored.revisions.map((r) => r.action), ["CREATE", "DELETE", "RESTORE"]);
    // Trash it again and let 30 days pass: the next write purges it for good.
    await json(
      await f.call(`finance/entries/${entry.id}/delete`, "POST", { idempotencyKey: randomUUID(), version: 3 }, provider),
      200,
    );
    f.repo.clock = new Date(f.repo.clock.getTime() + 30 * 86_400_000 + 1000);
    assert.deepEqual(
      await json<FinanceEntry[]>(await f.call("finance/trash", "GET", undefined, provider), 200),
      [],
    );
    assert.equal(
      (await f.call(`finance/entries/${entry.id}/restore`, "POST", { idempotencyKey: randomUUID(), version: 4 }, provider)).status,
      404,
    );
    assert.equal(f.repo.entries.size, 0);
    assert.equal(f.repo.revisionRows.length, 0);
  } finally {
    await f.app.close();
  }
});

test("registering the value of a completed request", async () => {
  const f = await fixture();
  try {
    const provider = await f.login();
    const other = await f.login();
    const mine = randomUUID();
    const theirs = randomUUID();
    f.repo.completed.set(mine, provider.user.id);
    f.repo.completed.set(theirs, other.user.id);
    assert.equal(
      (await f.call(`finance/entries/by-request/${mine}`, "GET", undefined, provider)).status,
      404,
    );
    const linked = await json<FinanceEntryDetail>(
      await f.call("finance/entries", "POST", income({ requestId: mine }), provider),
      201,
    );
    assert.equal(linked.requestId, mine);
    const found = await json<FinanceEntryDetail>(
      await f.call(`finance/entries/by-request/${mine}`, "GET", undefined, provider),
      200,
    );
    assert.equal(found.id, linked.id);
    const duplicate = await json<{ code: string; details: { entryId: string } }>(
      await f.call("finance/entries", "POST", income({ requestId: mine }), provider),
      409,
    );
    assert.equal(duplicate.code, "REQUEST_ALREADY_REGISTERED");
    assert.equal(duplicate.details.entryId, linked.id);
    for (const requestId of [theirs, randomUUID()]) {
      const refused = await json<{ code: string }>(
        await f.call("finance/entries", "POST", income({ requestId }), provider),
        422,
      );
      assert.equal(refused.code, "REQUEST_NOT_ELIGIBLE");
    }
    // The other provider cannot even learn that the link exists.
    assert.equal(
      (await f.call(`finance/entries/by-request/${mine}`, "GET", undefined, other)).status,
      404,
    );
    // A trashed link frees the request; restoring it then would duplicate.
    await json(
      await f.call(`finance/entries/${linked.id}/delete`, "POST", { idempotencyKey: randomUUID(), version: 1 }, provider),
      200,
    );
    await json(await f.call("finance/entries", "POST", income({ requestId: mine }), provider), 201);
    const restore = await json<{ code: string }>(
      await f.call(`finance/entries/${linked.id}/restore`, "POST", { idempotencyKey: randomUUID(), version: 2 }, provider),
      409,
    );
    assert.equal(restore.code, "REQUEST_ALREADY_REGISTERED");
  } finally {
    await f.app.close();
  }
});

test("monthly summary: cash basis, categories, previous month and year to date", async () => {
  const f = await fixture();
  try {
    const provider = await f.login();
    const post = async (body: Record<string, unknown>) =>
      json(await f.call("finance/entries", "POST", body, provider), 201);
    // Service in November, paid in December: counts in December (cash basis).
    await post(income({ occurredOn: "2026-11-28", receivedOn: "2026-12-02", amountCents: 10000 }));
    await post(income({ occurredOn: "2026-12-05", receivedOn: "2026-12-05", amountCents: 25000 }));
    await post(income({ occurredOn: "2026-11-10", receivedOn: "2026-11-10", amountCents: 7000 }));
    await post(income({ occurredOn: "2025-12-20", receivedOn: "2025-12-20", amountCents: 99999 }));
    await post(expense({ occurredOn: "2026-12-03", amountCents: 3000, category: "TRANSPORT" }));
    await post(expense({ occurredOn: "2026-12-04", amountCents: 5000, category: "MATERIAL" }));
    await post(expense({ occurredOn: "2026-12-09", amountCents: 1000, category: "TRANSPORT" }));
    await post(expense({ occurredOn: "2026-01-15", amountCents: 2000, category: "TAXES" }));
    const s = await json<FinanceSummary>(
      await f.call("finance/summary?month=2026-12", "GET", undefined, provider),
      200,
    );
    assert.deepEqual(
      [s.receivedCents, s.expenseCents, s.balanceCents],
      [35000, 9000, 26000],
    );
    assert.deepEqual(s.expensesByCategory, [
      { category: "MATERIAL", cents: 5000 },
      { category: "TRANSPORT", cents: 4000 },
    ]);
    assert.deepEqual(s.previous, {
      month: "2026-11",
      receivedCents: 7000,
      expenseCents: 0,
      balanceCents: 7000,
    });
    assert.deepEqual(s.yearToDate, {
      receivedCents: 42000,
      expenseCents: 11000,
      balanceCents: 31000,
    });
    // January looks back at the previous year's December.
    const jan = await json<FinanceSummary>(
      await f.call("finance/summary?month=2026-01", "GET", undefined, provider),
      200,
    );
    assert.equal(jan.previous.month, "2025-12");
    assert.equal(jan.previous.receivedCents, 99999);
    assert.equal(jan.yearToDate.expenseCents, 2000);
    for (const month of ["2026-13", "26-12", "", "2026-12&x=1"])
      assert.equal(
        (await f.call(`finance/summary?month=${month}`, "GET", undefined, provider)).status,
        400,
        month,
      );
  } finally {
    await f.app.close();
  }
});

test("totals stay exact above the SQL INT range", async () => {
  const f = await fixture();
  try {
    const provider = await f.login();
    for (let i = 0; i < 25; i++)
      await json(
        await f.call("finance/entries", "POST", income({ amountCents: 99_999_999 }), provider),
        201,
      );
    const s = await json<FinanceSummary>(
      await f.call("finance/summary?month=2026-12", "GET", undefined, provider),
      200,
    );
    assert.equal(s.receivedCents, 2_499_999_975);
    assert.ok(s.receivedCents > 2_147_483_647);
  } finally {
    await f.app.close();
  }
});

test("lists are paginated by month", async () => {
  const f = await fixture();
  try {
    const provider = await f.login();
    for (let i = 0; i < 51; i++)
      await json(await f.call("finance/entries", "POST", expense(), provider), 201);
    await json(await f.call("finance/entries", "POST", expense({ occurredOn: "2026-11-30" }), provider), 201);
    const first = await json<FinancePage>(
      await f.call("finance/entries?month=2026-12", "GET", undefined, provider),
      200,
    );
    assert.equal(first.items.length, 50);
    assert.equal(first.nextPage, 2);
    const second = await json<FinancePage>(
      await f.call("finance/entries?month=2026-12&page=2", "GET", undefined, provider),
      200,
    );
    assert.equal(second.items.length, 1);
    assert.equal(second.nextPage, null);
  } finally {
    await f.app.close();
  }
});

test("writes are rate limited per account", async () => {
  const f = await fixture({ rate: true });
  try {
    const provider = await f.login();
    const statuses: number[] = [];
    for (let i = 0; i < 61; i++)
      statuses.push((await f.call("finance/entries", "POST", expense(), provider)).status);
    assert.ok(statuses.slice(0, 60).every((s) => s === 201));
    assert.equal(statuses[60], 429);
  } finally {
    await f.app.close();
  }
});

test("FINANCE_ENABLED is a strict flag that needs auth and persistence", async () => {
  const { validateEnvironment } = await import("../src/config");
  const base = {
    NODE_ENV: "test",
    PERSISTENCE_ENABLED: "true",
    AUTH_ENABLED: "true",
    DATABASE_URL: "sqlserver://127.0.0.1:15433;database=OminiDB;user=u;password=p",
    JWT_ACCESS_SECRET: randomBytes(64).toString("base64"),
  };
  assert.equal(validateEnvironment(base).FINANCE_ENABLED, false);
  assert.equal(validateEnvironment({ ...base, FINANCE_ENABLED: "true" }).FINANCE_ENABLED, true);
  assert.throws(() => validateEnvironment({ ...base, FINANCE_ENABLED: "yes" }));
  assert.throws(() => validateEnvironment({ FINANCE_ENABLED: "true" }));
  assert.throws(() =>
    validateEnvironment({ ...base, AUTH_ENABLED: "false", FINANCE_ENABLED: "true" }),
  );
});

test("several expenses at once: all or none, and a repeat is not doubled", async () => {
  const f = await fixture();
  try {
    const provider = await f.login();
    const body = {
      idempotencyKey: randomUUID(),
      items: [
        batchItem({ category: "TRANSPORT", description: "Gasolina", amountCents: 3000 }),
        batchItem({ category: "MATERIAL", description: "Cano e conexões", amountCents: 12550 }),
        batchItem({ category: "FOOD", description: "Almoço", amountCents: 2500 }),
      ],
    };
    const created = await json<FinanceBatchResult>(
      await f.call("finance/entries/batch", "POST", body, provider),
      201,
    );
    assert.equal(created.items.length, 3);
    assert.deepEqual(created.items.map((e) => e.description), ["Gasolina", "Cano e conexões", "Almoço"]);
    assert.equal(f.repo.revisionRows.length, 3);
    // Retrying the same request (lost response) returns the same entries.
    const again = await json<FinanceBatchResult>(
      await f.call("finance/entries/batch", "POST", body, provider),
      201,
    );
    assert.deepEqual(again.items.map((e) => e.id), created.items.map((e) => e.id));
    assert.equal(f.repo.entries.size, 3);
    const reused = await json<{ code: string }>(
      await f.call("finance/entries/batch", "POST", { ...body, items: body.items.slice(0, 2) }, provider),
      409,
    );
    assert.equal(reused.code, "IDEMPOTENCY_KEY_REUSED");
    // One bad line refuses the whole batch and says which one.
    const bad = await json<{ code: string; details: { item: number; problems: Record<string, string> } }>(
      await f.call(
        "finance/entries/batch",
        "POST",
        { idempotencyKey: randomUUID(), items: [batchItem(), batchItem({ amountCents: 0 })] },
        provider,
      ),
      400,
    );
    assert.equal(bad.details.item, 1);
    assert.ok(bad.details.problems.amountCents);
    assert.equal(f.repo.entries.size, 3);
    // A database failure midway leaves nothing behind.
    f.repo.failNextAppend = true;
    assert.equal(
      (
        await f.call(
          "finance/entries/batch",
          "POST",
          { idempotencyKey: randomUUID(), items: [batchItem(), batchItem()] },
          provider,
        )
      ).status,
      503,
    );
    assert.equal(f.repo.entries.size, 3);
    for (const items of [[], Array.from({ length: 11 }, () => batchItem())])
      assert.equal(
        (await f.call("finance/entries/batch", "POST", { idempotencyKey: randomUUID(), items }, provider)).status,
        400,
      );
    // Income can travel in a batch too, but never twice for one request.
    const job = randomUUID();
    f.repo.completed.set(job, provider.user.id);
    const incomeLine = (() => {
      const line: Record<string, unknown> = income({ requestId: job });
      delete line.idempotencyKey;
      return line;
    })();
    const twice = await json<{ code: string }>(
      await f.call(
        "finance/entries/batch",
        "POST",
        { idempotencyKey: randomUUID(), items: [incomeLine, incomeLine] },
        provider,
      ),
      409,
    );
    assert.equal(twice.code, "REQUEST_ALREADY_REGISTERED");
    assert.equal(f.repo.entries.size, 3);
  } finally {
    await f.app.close();
  }
});

test("payables: pay later, mark as paid, and expenses count on the day they are paid", async () => {
  const f = await fixture();
  try {
    const provider = await f.login();
    const bill = await json<FinanceEntryDetail>(
      await f.call("finance/entries", "POST", payable({ dueOn: "2027-01-10", amountCents: 20000 }), provider),
      201,
    );
    assert.deepEqual([bill.status, bill.paidOn, bill.dueOn], ["PENDING", null, "2027-01-10"]);
    const late = await json<FinanceEntryDetail>(
      await f.call("finance/entries", "POST", payable({ dueOn: "2026-12-05", amountCents: 7000 }), provider),
      201,
    );
    await json(await f.call("finance/entries", "POST", expense({ amountCents: 1000 }), provider), 201);
    assert.equal(
      (await f.call("finance/entries", "POST", payable({ dueOn: null }), provider)).status,
      400,
    );
    const list = await json<FinanceEntry[]>(
      await f.call("finance/payables", "GET", undefined, provider),
      200,
    );
    assert.deepEqual(list.map((e) => e.id), [late.id, bill.id]);
    assert.deepEqual(
      await json<FinanceEntry[]>(await f.call("finance/receivables", "GET", undefined, provider), 200),
      [],
    );
    let s = await json<FinanceSummary>(
      await f.call("finance/summary?month=2026-12", "GET", undefined, provider),
      200,
    );
    // Bought in December, not yet paid: not an expense of December yet.
    assert.deepEqual(
      [s.expenseCents, s.payableCents, s.payableCount, s.overduePayableCents, s.overduePayableCount],
      [1000, 27000, 2, 7000, 1],
    );
    assert.deepEqual(s.expensesByCategory, [{ category: "MATERIAL", cents: 1000 }]);
    // Paying in the future is refused; paying today is the default.
    assert.equal(
      (
        await f.call(`finance/entries/${late.id}/pay`, "POST", { idempotencyKey: randomUUID(), version: 1, paidOn: "2026-12-18" }, provider)
      ).status,
      400,
    );
    const payBody = { idempotencyKey: randomUUID(), version: 1 };
    const paid = await json<FinanceEntryDetail>(
      await f.call(`finance/entries/${late.id}/pay`, "POST", payBody, provider),
      200,
    );
    assert.deepEqual([paid.status, paid.paidOn, paid.dueOn], ["PAID", "2026-12-17", "2026-12-05"]);
    assert.deepEqual(paid.revisions.map((r) => r.action), ["CREATE", "PAY"]);
    // The same click again (lost response) is not a second payment.
    const replay = await json<FinanceEntryDetail>(
      await f.call(`finance/entries/${late.id}/pay`, "POST", payBody, provider),
      200,
    );
    assert.equal(replay.version, 2);
    const twice = await json<{ code: string }>(
      await f.call(`finance/entries/${late.id}/pay`, "POST", { idempotencyKey: randomUUID(), version: 2 }, provider),
      409,
    );
    assert.equal(twice.code, "NOT_PAYABLE");
    // Income is received, not paid; another account's bill does not exist.
    const job = await json<FinanceEntryDetail>(
      await f.call("finance/entries", "POST", income({ status: "PENDING", receivedOn: null, dueOn: "2027-01-01" }), provider),
      201,
    );
    assert.equal(
      (await f.call(`finance/entries/${job.id}/pay`, "POST", { idempotencyKey: randomUUID(), version: 1 }, provider)).status,
      409,
    );
    const other = await f.login();
    assert.equal(
      (await f.call(`finance/entries/${bill.id}/pay`, "POST", { idempotencyKey: randomUUID(), version: 1 }, other)).status,
      404,
    );
    s = await json<FinanceSummary>(
      await f.call("finance/summary?month=2026-12", "GET", undefined, provider),
      200,
    );
    assert.deepEqual(
      [s.expenseCents, s.payableCents, s.overduePayableCount, s.yearToDate.expenseCents],
      [8000, 20000, 0, 8000],
    );
    // A purchase of November paid in December counts in December only.
    await json(
      await f.call("finance/entries", "POST", expense({ occurredOn: "2026-11-20", paidOn: "2026-12-01", amountCents: 500 }), provider),
      201,
    );
    const nov = await json<FinanceSummary>(
      await f.call("finance/summary?month=2026-11", "GET", undefined, provider),
      200,
    );
    assert.equal(nov.expenseCents, 0);
    // Editing a bill into a paid expense is allowed through the normal edit.
    const current = await json<FinanceEntryDetail>(
      await f.call(`finance/entries/${bill.id}`, "GET", undefined, provider),
      200,
    );
    const edited = await json<FinanceEntryDetail>(
      await f.call(`finance/entries/${bill.id}`, "PATCH", editable(current, { status: "PAID", paidOn: "2026-12-16" }), provider),
      200,
    );
    assert.equal(edited.paidOn, "2026-12-16");
  } finally {
    await f.app.close();
  }
});

test("installments: exact cents, one payable per month, shared group", async () => {
  const f = await fixture();
  try {
    const provider = await f.login();
    const body = {
      idempotencyKey: randomUUID(),
      installments: 3,
      amountCents: 100000,
      occurredOn: "2026-12-15",
      description: "Furadeira de impacto",
      category: "TOOLS",
      paymentMethod: "CARD",
      dueOn: "2027-01-31",
    };
    const result = await json<FinanceBatchResult>(
      await f.call("finance/entries/installments", "POST", body, provider),
      201,
    );
    assert.deepEqual(result.items.map((e) => e.amountCents), [33334, 33333, 33333]);
    assert.deepEqual(result.items.map((e) => e.dueOn), ["2027-01-31", "2027-02-28", "2027-03-31"]);
    assert.deepEqual(result.items.map((e) => [e.installment, e.installments]), [[1, 3], [2, 3], [3, 3]]);
    assert.ok(result.items.every((e) => e.status === "PENDING" && e.kind === "EXPENSE" && e.paidOn === null));
    assert.equal(new Set(result.items.map((e) => e.groupId)).size, 1);
    assert.ok(result.items[0].groupId);
    const again = await json<FinanceBatchResult>(
      await f.call("finance/entries/installments", "POST", body, provider),
      201,
    );
    assert.deepEqual(again.items.map((e) => e.id), result.items.map((e) => e.id));
    assert.equal(f.repo.entries.size, 3);
    const s = await json<FinanceSummary>(
      await f.call("finance/summary?month=2026-12", "GET", undefined, provider),
      200,
    );
    assert.deepEqual([s.expenseCents, s.payableCents, s.payableCount], [0, 100000, 3]);
    for (const patch of [
      { installments: 1 },
      { installments: 13 },
      { amountCents: 2 },
      { dueOn: "2099-11-30" },
      { dueOn: null },
      { status: "PAID" },
      { kind: "INCOME" },
    ])
      assert.equal(
        (await f.call("finance/entries/installments", "POST", { ...body, idempotencyKey: randomUUID(), ...patch }, provider)).status,
        400,
        JSON.stringify(patch),
      );
    // Paying one installment leaves the others open.
    await json(
      await f.call(`finance/entries/${result.items[0].id}/pay`, "POST", { idempotencyKey: randomUUID(), version: 1 }, provider),
      200,
    );
    const open = await json<FinanceEntry[]>(
      await f.call("finance/payables", "GET", undefined, provider),
      200,
    );
    assert.deepEqual(open.map((e) => e.installment), [2, 3]);
  } finally {
    await f.app.close();
  }
});

test("profit per service: the request ledger shows its income and expenses", async () => {
  const f = await fixture();
  try {
    const provider = await f.login();
    const other = await f.login();
    const job = randomUUID();
    f.repo.completed.set(job, provider.user.id);
    const empty = await json<FinanceRequestLedger>(
      await f.call(`finance/requests/${job}`, "GET", undefined, provider),
      200,
    );
    assert.deepEqual(empty, { income: null, expenses: [], receipts: [] });
    const earned = await json<FinanceEntryDetail>(
      await f.call("finance/entries", "POST", income({ requestId: job, amountCents: 30000 }), provider),
      201,
    );
    await json(
      await f.call(
        "finance/entries/batch",
        "POST",
        {
          idempotencyKey: randomUUID(),
          items: [
            batchItem({ requestId: job, category: "TRANSPORT", amountCents: 2000 }),
            batchItem({ requestId: job, category: "MATERIAL", amountCents: 8000 }),
          ],
        },
        provider,
      ),
      201,
    );
    // A second expense for the same request is fine (only income is unique).
    await json(
      await f.call("finance/entries", "POST", payable({ requestId: job, amountCents: 1500 }), provider),
      201,
    );
    const ledger = await json<FinanceRequestLedger>(
      await f.call(`finance/requests/${job}`, "GET", undefined, provider),
      200,
    );
    assert.equal(ledger.income?.id, earned.id);
    // Same day and instant: the order between them is not meaningful.
    assert.deepEqual(ledger.expenses.map((e) => e.amountCents).sort((a, b) => a - b), [1500, 2000, 8000]);
    // by-request still answers with the income only.
    const byRequest = await json<FinanceEntryDetail>(
      await f.call(`finance/entries/by-request/${job}`, "GET", undefined, provider),
      200,
    );
    assert.equal(byRequest.id, earned.id);
    // Expenses cannot point at someone else's request.
    const foreign = randomUUID();
    f.repo.completed.set(foreign, other.user.id);
    assert.equal(
      (await f.call("finance/entries", "POST", expense({ requestId: foreign }), provider)).status,
      422,
    );
    // Another provider sees an empty ledger, never someone else's values.
    assert.deepEqual(
      await json(await f.call(`finance/requests/${job}`, "GET", undefined, other), 200),
      { income: null, expenses: [], receipts: [] },
    );
    assert.equal((await f.call("finance/requests/not-a-uuid", "GET", undefined, provider)).status, 400);
  } finally {
    await f.app.close();
  }
});

test("outside services: created once, linked on creation, with their own ledger", async () => {
  const f = await fixture();
  try {
    const provider = await f.login();
    const other = await f.login();
    const key = randomUUID();
    const body = { idempotencyKey: key, name: "  Reforma do banheiro   – Dona Maria " };
    const job = await json<FinanceJob>(await f.call("finance/jobs", "POST", body, provider), 201);
    assert.equal(job.name, "Reforma do banheiro – Dona Maria");
    // A retry returns the same service; the same key with another name is refused.
    assert.deepEqual(await json(await f.call("finance/jobs", "POST", body, provider), 201), job);
    assert.equal(
      (await f.call("finance/jobs", "POST", { idempotencyKey: key, name: "Outro" }, provider)).status,
      409,
    );
    assert.equal(f.repo.jobRows.size, 1);
    const bad = await f.call("finance/jobs", "POST", { idempotencyKey: randomUUID(), name: "   " }, provider);
    assert.equal(bad.status, 400);
    assert.deepEqual(((await bad.json()) as { details: { problems: unknown } }).details.problems, {
      name: "Dê um nome ao serviço.",
    });
    // Several incomes (entrada e restante) and expenses for the same outside service.
    await json(await f.call("finance/entries", "POST", income({ jobId: job.id, amountCents: 50000 }), provider), 201);
    await json(
      await f.call(
        "finance/entries",
        "POST",
        income({ jobId: job.id, amountCents: 30000, status: "PENDING", receivedOn: null, dueOn: "2027-01-05" }),
        provider,
      ),
      201,
    );
    const spent = await json<FinanceEntryDetail>(
      await f.call("finance/entries", "POST", expense({ jobId: job.id, amountCents: 12000 }), provider),
      201,
    );
    assert.equal(spent.jobId, job.id);
    await json(
      await f.call(
        "finance/entries/batch",
        "POST",
        { idempotencyKey: randomUUID(), items: [batchItem({ jobId: job.id, category: "FOOD", amountCents: 3000 })] },
        provider,
      ),
      201,
    );
    const ledger = await json<FinanceJobLedger>(await f.call(`finance/jobs/${job.id}`, "GET", undefined, provider), 200);
    // A new service has no client yet; it takes the one named on its incomes.
    assert.equal(job.clientName, null);
    assert.deepEqual(ledger.job, { ...job, clientName: "Maria" });
    assert.deepEqual(ledger.incomes.map((e) => e.amountCents).sort((a, b) => a - b), [30000, 50000]);
    assert.deepEqual(ledger.expenses.map((e) => e.amountCents).sort((a, b) => a - b), [3000, 12000]);
    // The link never changes: an edit keeps it and has no field to move it.
    const edited = await json<FinanceEntryDetail>(
      await f.call(`finance/entries/${spent.id}`, "PATCH", editable(spent, { amountCents: 12500 }), provider),
      200,
    );
    assert.equal(edited.jobId, job.id);
    assert.equal(
      (await f.call(`finance/entries/${spent.id}`, "PATCH", editable(edited, { jobId: null }), provider)).status,
      400,
    );
    // Never both links; never another provider's service.
    const request = randomUUID();
    f.repo.completed.set(request, provider.user.id);
    assert.equal(
      (await f.call("finance/entries", "POST", expense({ jobId: job.id, requestId: request }), provider)).status,
      400,
    );
    const foreign = await f.call("finance/entries", "POST", expense({ jobId: job.id }), other);
    assert.equal(foreign.status, 422);
    assert.equal(((await foreign.json()) as { code: string }).code, "JOB_NOT_FOUND");
    assert.equal((await f.call(`finance/jobs/${job.id}`, "GET", undefined, other)).status, 404);
    assert.deepEqual(await json(await f.call("finance/jobs", "GET", undefined, other), 200), []);
    assert.deepEqual(await json(await f.call("finance/jobs", "GET", undefined, provider), 200), [
      { ...job, clientName: "Maria" },
    ]);
    assert.equal((await f.call("finance/jobs/not-a-uuid", "GET", undefined, provider)).status, 400);
  } finally {
    await f.app.close();
  }
});

test("Serviços lists app requests and outside services with what was left", async () => {
  const f = await fixture();
  try {
    const provider = await f.login();
    const other = await f.login();
    const request = randomUUID();
    f.repo.completed.set(request, provider.user.id);
    f.repo.requestInfo.set(request, {
      title: "Instalação de chuveiro",
      clientName: "Maria",
      completedAt: new Date("2026-12-12T02:30:00.000Z"),
    });
    // A request without anything noted can be linked, but is not in Serviços yet.
    const unused = randomUUID();
    f.repo.completed.set(unused, provider.user.id);
    f.repo.requestInfo.set(unused, {
      title: "Troca de tomada",
      clientName: "João",
      completedAt: new Date("2026-12-01T12:00:00.000Z"),
    });
    const linkable = await json<FinanceLinkableRequest[]>(
      await f.call("finance/requests", "GET", undefined, provider),
      200,
    );
    // Completion is shown as the Brasília date (02:30 UTC is still the 11th).
    assert.deepEqual(linkable, [
      { id: request, title: "Instalação de chuveiro", clientName: "Maria", completedOn: "2026-12-11" },
      { id: unused, title: "Troca de tomada", clientName: "João", completedOn: "2026-12-01" },
    ]);
    assert.deepEqual(await json(await f.call("finance/requests", "GET", undefined, other), 200), []);
    await json(await f.call("finance/entries", "POST", income({ requestId: request, amountCents: 35000 }), provider), 201);
    await json(
      await f.call("finance/entries", "POST", payable({ requestId: request, amountCents: 10000, occurredOn: "2026-12-12" }), provider),
      201,
    );
    const job = await json<FinanceJob>(
      await f.call("finance/jobs", "POST", { idempotencyKey: randomUUID(), name: "Pintura da cozinha" }, provider),
      201,
    );
    const empty = await json<FinanceJob>(
      await f.call("finance/jobs", "POST", { idempotencyKey: randomUUID(), name: "Muro da Dona Ana" }, provider),
      201,
    );
    await json(
      await f.call("finance/entries", "POST", income({ jobId: job.id, amountCents: 80000, occurredOn: "2026-12-05", receivedOn: "2026-12-05" }), provider),
      201,
    );
    const trashed = await json<FinanceEntryDetail>(
      await f.call("finance/entries", "POST", expense({ jobId: job.id, amountCents: 99999 }), provider),
      201,
    );
    await json(
      await f.call(`finance/entries/${trashed.id}/delete`, "POST", { idempotencyKey: randomUUID(), version: 1 }, provider),
      200,
    );
    // An entry with no link stays out of Serviços.
    await json(await f.call("finance/entries", "POST", income({ amountCents: 1000 }), provider), 201);
    const services = await json<FinanceServiceSummary[]>(
      await f.call("finance/services", "GET", undefined, provider),
      200,
    );
    assert.deepEqual(services, [
      // Created "today" (2026-12-17 in the test clock) with nothing noted yet.
      { type: "JOB", id: empty.id, title: "Muro da Dona Ana", clientName: null, lastOn: "2026-12-17", incomeCents: 0, expenseCents: 0, balanceCents: 0, entries: 0, pending: false },
      // A request's client is the request's.
      { type: "REQUEST", id: request, title: "Instalação de chuveiro", clientName: "Maria", lastOn: "2026-12-12", incomeCents: 35000, expenseCents: 10000, balanceCents: 25000, entries: 2, pending: true },
      // The trashed expense does not count.
      { type: "JOB", id: job.id, title: "Pintura da cozinha", clientName: "Maria", lastOn: "2026-12-05", incomeCents: 80000, expenseCents: 0, balanceCents: 80000, entries: 1, pending: false },
    ]);
    assert.deepEqual(await json(await f.call("finance/services", "GET", undefined, other), 200), []);
  } finally {
    await f.app.close();
  }
});

test("Serviços shows the last registered service first, whatever the dates noted", async () => {
  const f = await fixture();
  try {
    const provider = await f.login();
    const later = () => (f.repo.clock = new Date(f.repo.clock.getTime() + 60_000));
    const request = randomUUID();
    f.repo.completed.set(request, provider.user.id);
    f.repo.requestInfo.set(request, {
      title: "Troca de disjuntor",
      clientName: "Bruno",
      completedAt: new Date("2026-12-01T12:00:00.000Z"),
    });
    const first = await json<FinanceJob>(
      await f.call("finance/jobs", "POST", { idempotencyKey: randomUUID(), name: "Antena" }, provider),
      201,
    );
    // Its value has the newest date, but it was registered first.
    await json(
      await f.call("finance/entries", "POST", income({ jobId: first.id, occurredOn: "2026-12-16", receivedOn: "2026-12-16" }), provider),
      201,
    );
    later();
    await json(
      await f.call("finance/entries", "POST", income({ requestId: request, occurredOn: "2026-12-01", receivedOn: "2026-12-01" }), provider),
      201,
    );
    later();
    const last = await json<FinanceJob>(
      await f.call("finance/jobs", "POST", { idempotencyKey: randomUUID(), name: "Zelador" }, provider),
      201,
    );
    // A new value on an old service does not move it up.
    later();
    await json(
      await f.call("finance/entries", "POST", expense({ jobId: first.id }), provider),
      201,
    );
    const services = await json<FinanceServiceSummary[]>(
      await f.call("finance/services", "GET", undefined, provider),
      200,
    );
    assert.deepEqual(services.map((s) => s.id), [last.id, request, first.id]);
  } finally {
    await f.app.close();
  }
});

test("an outside service's client is the one on its latest income that names one", async () => {
  const f = await fixture();
  try {
    const provider = await f.login();
    const other = await f.login();
    const job = await json<FinanceJob>(
      await f.call("finance/jobs", "POST", { idempotencyKey: randomUUID(), name: "Instalação" }, provider),
      201,
    );
    const note = async (extra: Record<string, unknown>) =>
      json<FinanceEntryDetail>(await f.call("finance/entries", "POST", income({ jobId: job.id, ...extra }), provider), 201);
    const clientOf = async () =>
      (await json<FinanceServiceSummary[]>(await f.call("finance/services", "GET", undefined, provider), 200)).find(
        (s) => s.id === job.id,
      )?.clientName;
    // An expense never names the client.
    await json(await f.call("finance/entries", "POST", expense({ jobId: job.id }), provider), 201);
    assert.equal(await clientOf(), null);
    await note({ clientName: "Ana", occurredOn: "2026-12-01", receivedOn: "2026-12-01" });
    await note({ clientName: "Jorge", occurredOn: "2026-12-03", receivedOn: "2026-12-03" });
    // A later income with no client, and a trashed one, do not change it.
    await note({ clientName: null, occurredOn: "2026-12-10", receivedOn: "2026-12-10" });
    const trashed = await note({ clientName: "Zé", occurredOn: "2026-12-15", receivedOn: "2026-12-15" });
    await json(
      await f.call(`finance/entries/${trashed.id}/delete`, "POST", { idempotencyKey: randomUUID(), version: 1 }, provider),
      200,
    );
    assert.equal(await clientOf(), "Jorge");
    // A registered client shows by its current name.
    const maria = await json<FinanceClient>(
      await f.call("finance/clients", "POST", { idempotencyKey: randomUUID(), name: "Maria", document: null }, provider),
      201,
    );
    await note({ clientId: maria.id, clientName: null, occurredOn: "2026-12-16", receivedOn: "2026-12-16" });
    assert.equal(await clientOf(), "Maria");
    await json(
      await f.call(`finance/clients/${maria.id}`, "PATCH", { version: 1, name: "Dona Maria", document: null }, provider),
      200,
    );
    assert.equal(await clientOf(), "Dona Maria");
    const jobs = await json<FinanceJob[]>(await f.call("finance/jobs", "GET", undefined, provider), 200);
    assert.deepEqual(jobs.map((j) => [j.name, j.clientName]), [["Instalação", "Dona Maria"]]);
    const ledger = await json<FinanceJobLedger>(await f.call(`finance/jobs/${job.id}`, "GET", undefined, provider), 200);
    assert.equal(ledger.job.clientName, "Dona Maria");
    // Nobody else sees it.
    assert.deepEqual(await json(await f.call("finance/services", "GET", undefined, other), 200), []);
  } finally {
    await f.app.close();
  }
});

test("Onde comprou: a bill to pay keeps where it was bought, editable and only on expenses", async () => {
  const f = await fixture();
  try {
    const provider = await f.login();
    const bill = await json<FinanceEntryDetail>(
      await f.call(
        "finance/entries",
        "POST",
        payable({ supplierName: "  Elétrica   Silva ", description: "Fios e disjuntores" }),
        provider,
      ),
      201,
    );
    assert.equal(bill.supplierName, "Elétrica Silva");
    const open = await json<FinanceEntry[]>(await f.call("finance/payables", "GET", undefined, provider), 200);
    assert.equal(open[0].supplierName, "Elétrica Silva");
    // Blank means not informed; an older client that never sends it gets null.
    const blank = await json<FinanceEntryDetail>(
      await f.call("finance/entries", "POST", expense({ supplierName: "   " }), provider),
      201,
    );
    assert.equal(blank.supplierName, null);
    const older = expense();
    assert.equal("supplierName" in older, false);
    assert.equal((await json<FinanceEntryDetail>(await f.call("finance/entries", "POST", older, provider), 201)).supplierName, null);
    // The same retry with and without an empty field is the same operation.
    const key = randomUUID();
    const first = await json<FinanceEntryDetail>(
      await f.call("finance/entries", "POST", expense({ idempotencyKey: key }), provider),
      201,
    );
    const again = await json<FinanceEntryDetail>(
      await f.call("finance/entries", "POST", expense({ idempotencyKey: key, supplierName: null }), provider),
      201,
    );
    assert.equal(again.id, first.id);
    // Editing changes where it was bought.
    const edited = await json<FinanceEntryDetail>(
      await f.call(`finance/entries/${bill.id}`, "PATCH", editable(bill, { supplierName: "Casa do Construtor" }), provider),
      200,
    );
    assert.equal(edited.supplierName, "Casa do Construtor");
    // Installments carry it to every month.
    const parts = await json<FinanceBatchResult>(
      await f.call(
        "finance/entries/installments",
        "POST",
        {
          idempotencyKey: randomUUID(),
          installments: 2,
          amountCents: 10000,
          occurredOn: "2026-12-11",
          description: "Furadeira",
          category: "TOOLS",
          paymentMethod: null,
          supplierName: "Ferragens Centro",
          dueOn: "2027-01-10",
        },
        provider,
      ),
      201,
    );
    assert.deepEqual(parts.items.map((e) => e.supplierName), ["Ferragens Centro", "Ferragens Centro"]);
    // Income has a client, never a store; multi-line names are refused.
    const wrong = await f.call("finance/entries", "POST", income({ supplierName: "Elétrica Silva" }), provider);
    assert.equal(wrong.status, 400);
    assert.match(
      ((await wrong.json()) as { details: { problems: Record<string, string> } }).details.problems.supplierName,
      /só vale para gastos/,
    );
    assert.equal(
      (await f.call("finance/entries", "POST", expense({ supplierName: "Loja\nCentro" }), provider)).status,
      400,
    );
    assert.equal(
      (await f.call("finance/entries", "POST", expense({ supplierName: "x".repeat(81) }), provider)).status,
      400,
    );
  } finally {
    await f.app.close();
  }
});

test("Clientes: name and optional CPF/CNPJ, picked on an income, private to the provider", async () => {
  const f = await fixture();
  try {
    const provider = await f.login();
    const other = await f.login();
    const key = randomUUID();
    const maria = await json<FinanceClient>(
      await f.call("finance/clients", "POST", { idempotencyKey: key, name: "  Maria   Souza ", document: "529.982.247-25" }, provider),
      201,
    );
    assert.equal(maria.name, "Maria Souza");
    assert.equal(maria.document, "52998224725");
    assert.equal(maria.version, 1);
    // A retry returns the same client; the same key with other data is refused.
    const again = await json<FinanceClient>(
      await f.call("finance/clients", "POST", { idempotencyKey: key, name: "Maria Souza", document: "52998224725" }, provider),
      201,
    );
    assert.equal(again.id, maria.id);
    assert.equal(
      (await f.call("finance/clients", "POST", { idempotencyKey: key, name: "Outra", document: null }, provider)).status,
      409,
    );
    const invalid = await f.call("finance/clients", "POST", { idempotencyKey: randomUUID(), name: "João", document: "529.982.247-24" }, provider);
    assert.equal(invalid.status, 400);
    assert.match(
      ((await invalid.json()) as { details: { problems: Record<string, string> } }).details.problems.document,
      /CPF não existe/,
    );
    assert.equal((await f.call("finance/clients", "POST", { idempotencyKey: randomUUID(), name: "", document: null }, provider)).status, 400);
    assert.equal((await f.call("finance/clients", "POST", { idempotencyKey: randomUUID(), name: "Linha\nDois", document: null }, provider)).status, 400);
    // One client per CPF/CNPJ for this provider; another provider may use it.
    const taken = await f.call("finance/clients", "POST", { idempotencyKey: randomUUID(), name: "Maria S.", document: "52998224725" }, provider);
    assert.equal(taken.status, 409);
    const takenBody = (await taken.json()) as { code: string; details: { clientId: string } };
    assert.equal(takenBody.code, "CLIENT_DOCUMENT_TAKEN");
    assert.equal(takenBody.details.clientId, maria.id);
    await json(await f.call("finance/clients", "POST", { idempotencyKey: randomUUID(), name: "Maria", document: "52998224725" }, other), 201);
    // Alphanumeric CNPJ (2026) and no document at all.
    const company = await json<FinanceClient>(
      await f.call("finance/clients", "POST", { idempotencyKey: randomUUID(), name: "Condomínio Azul", document: "12.abc.345/01de-35" }, provider),
      201,
    );
    assert.equal(company.document, "12ABC34501DE35");
    const ana = await json<FinanceClient>(
      await f.call("finance/clients", "POST", { idempotencyKey: randomUUID(), name: "Ana", document: "" }, provider),
      201,
    );
    assert.equal(ana.document, null);
    assert.deepEqual(
      (await json<FinanceClient[]>(await f.call("finance/clients", "GET", undefined, provider), 200)).map((c) => c.name),
      ["Ana", "Condomínio Azul", "Maria Souza"],
    );
    assert.deepEqual(
      (await json<FinanceClient[]>(await f.call("finance/clients", "GET", undefined, other), 200)).map((c) => c.name),
      ["Maria"],
    );

    // Picked on an income: the server keeps the client's name on the entry.
    const entry = await json<FinanceEntryDetail>(
      await f.call("finance/entries", "POST", income({ clientId: maria.id, clientName: "digitado" }), provider),
      201,
    );
    assert.equal(entry.clientId, maria.id);
    assert.equal(entry.clientName, "Maria Souza");
    assert.equal(f.repo.revisionRows.find((r) => r.entryId === entry.id)?.clientId, maria.id);
    const onExpense = await f.call("finance/entries", "POST", expense({ clientId: maria.id }), provider);
    assert.equal(onExpense.status, 400);
    assert.match(
      ((await onExpense.json()) as { details: { problems: Record<string, string> } }).details.problems.clientId,
      /só vale para ganhos/,
    );
    const foreign = await f.call("finance/entries", "POST", income({ clientId: maria.id }), other);
    assert.equal(foreign.status, 422);
    assert.equal(((await foreign.json()) as { code: string }).code, "CLIENT_NOT_FOUND");

    // Fixing the name: a repeat of the same change returns it; a stale change is refused.
    const renamed = await json<FinanceClient>(
      await f.call(`finance/clients/${maria.id}`, "PATCH", { version: 1, name: "Maria de Souza", document: "52998224725" }, provider),
      200,
    );
    assert.equal(renamed.version, 2);
    assert.equal(
      (await json<FinanceClient>(
        await f.call(`finance/clients/${maria.id}`, "PATCH", { version: 1, name: "Maria de Souza", document: "52998224725" }, provider),
        200,
      )).version,
      2,
    );
    assert.equal(
      (await f.call(`finance/clients/${maria.id}`, "PATCH", { version: 1, name: "Outra Maria", document: null }, provider)).status,
      409,
    );
    assert.equal(
      (await f.call(`finance/clients/${maria.id}`, "PATCH", { version: 2, name: "Maria", document: "12ABC34501DE35" }, provider)).status,
      409,
    );
    assert.equal(
      (await f.call(`finance/clients/${maria.id}`, "PATCH", { version: 2, name: "Maria", document: null }, other)).status,
      404,
    );
    // The entry keeps the name of that day; editing it to another client copies the new name.
    assert.equal((await json<FinanceEntryDetail>(await f.call(`finance/entries/${entry.id}`, "GET", undefined, provider), 200)).clientName, "Maria Souza");
    const moved = await json<FinanceEntryDetail>(
      await f.call(`finance/entries/${entry.id}`, "PATCH", editable(entry, { clientId: company.id }), provider),
      200,
    );
    assert.equal(moved.clientId, company.id);
    assert.equal(moved.clientName, "Condomínio Azul");
    const unlinked = await json<FinanceEntryDetail>(
      await f.call(`finance/entries/${entry.id}`, "PATCH", editable(moved, { clientId: null, clientName: "Cliente avulso" }), provider),
      200,
    );
    assert.equal(unlinked.clientId, null);
    assert.equal(unlinked.clientName, "Cliente avulso");
  } finally {
    await f.app.close();
  }
});

test("Cliente pagou: incomes of a client marked as received together, all or none", async () => {
  const f = await fixture();
  try {
    const provider = await f.login();
    const late = (dueOn: string, amountCents: number) =>
      f.call("finance/entries", "POST", income({ status: "PENDING", receivedOn: null, dueOn, amountCents, occurredOn: "2026-11-20" }), provider);
    const a = await json<FinanceEntryDetail>(await late("2026-12-01", 10000), 201);
    const b = await json<FinanceEntryDetail>(await late("2026-12-10", 25000), 201);
    const c = await json<FinanceEntryDetail>(await late("2026-12-05", 5000), 201);
    const paid = await json<FinanceEntryDetail>(await f.call("finance/entries", "POST", income(), provider), 201);
    const before = await json<FinanceSummary>(await f.call("finance/summary?month=2026-12", "GET", undefined, provider), 200);
    assert.equal(before.overdueCount, 3);

    // All or none: one item that is not to receive refuses the whole request.
    for (const items of [
      [{ id: a.id, version: 1 }, { id: paid.id, version: paid.version }],
      [{ id: a.id, version: 1 }, { id: b.id, version: 9 }],
    ]) {
      const refused = await f.call("finance/entries/receive-many", "POST", { idempotencyKey: randomUUID(), items }, provider);
      assert.equal(refused.status, 409);
    }
    assert.equal(f.repo.entries.get(a.id)!.status, "PENDING");
    for (const body of [
      { idempotencyKey: randomUUID(), items: [{ id: a.id, version: 1 }, { id: a.id, version: 1 }] },
      { idempotencyKey: randomUUID(), receivedOn: "2026-12-18", items: [{ id: a.id, version: 1 }] },
      { idempotencyKey: randomUUID(), items: [] },
    ])
      assert.equal((await f.call("finance/entries/receive-many", "POST", body, provider)).status, 400);

    const key = randomUUID();
    const body = { idempotencyKey: key, receivedOn: "2026-12-16", items: [{ id: a.id, version: 1 }, { id: b.id, version: 1 }] };
    const done = await json<FinanceReceiveManyResult>(await f.call("finance/entries/receive-many", "POST", body, provider), 200);
    assert.deepEqual(done.items.map((e) => [e.id, e.status, e.receivedOn, e.version]), [
      [a.id, "RECEIVED", "2026-12-16", 2],
      [b.id, "RECEIVED", "2026-12-16", 2],
    ]);
    // A retry returns the same result without writing again.
    const revisions = f.repo.revisionRows.length;
    const replay = await json<FinanceReceiveManyResult>(await f.call("finance/entries/receive-many", "POST", body, provider), 200);
    assert.deepEqual(replay.items.map((e) => e.id), [a.id, b.id]);
    assert.equal(f.repo.revisionRows.length, revisions);
    assert.equal(
      (await f.call("finance/entries/receive-many", "POST", { ...body, receivedOn: "2026-12-15" }, provider)).status,
      409,
    );
    assert.deepEqual(
      f.repo.revisionRows.filter((r) => r.entryId === a.id).map((r) => r.action),
      ["CREATE", "RECEIVE"],
    );
    const after = await json<FinanceSummary>(await f.call("finance/summary?month=2026-12", "GET", undefined, provider), 200);
    assert.equal(after.overdueCount, 1);
    assert.equal(after.overdueCents, c.amountCents);
    assert.equal(after.receivedCents, before.receivedCents + 35000);
    // Another account cannot receive these.
    const other = await f.login();
    assert.equal(
      (await f.call("finance/entries/receive-many", "POST", { idempotencyKey: randomUUID(), items: [{ id: c.id, version: 1 }] }, other)).status,
      404,
    );
  } finally {
    await f.app.close();
  }
});

// ---------------------------------------------------------------- receipts (round 6)

type Problem = { code: string; fields?: string[]; details?: Record<string, unknown> };
const ISSUER = { version: null, name: "Ana Eletricista", document: "529.982.247-25", city: "Florianópolis", state: "sc" };

test("Dados do recibo: suggested from the profile, saved once, then edited at the right version", async () => {
  const f = await fixture();
  try {
    const provider = await f.login();
    f.repo.issuerHints.set(provider.user.id, { name: "Ana Eletricista", city: "Florianópolis", state: "SC" });
    const empty = await json<FinanceIssuerView>(await f.call("finance/issuer", "GET", undefined, provider), 200);
    assert.deepEqual(empty, {
      issuer: null,
      suggestion: { name: "Ana Eletricista", city: "Florianópolis", state: "SC" },
    });
    for (const body of [
      { ...ISSUER, name: "" },
      { ...ISSUER, name: "Linha\nDois" },
      { ...ISSUER, document: "529.982.247-24" },
      { ...ISSUER, city: "" },
      { ...ISSUER, state: "XX" },
    ])
      assert.equal((await f.call("finance/issuer", "PUT", body, provider)).status, 400, JSON.stringify(body));
    const saved = await json<FinanceIssuer>(await f.call("finance/issuer", "PUT", ISSUER, provider), 200);
    assert.deepEqual(
      [saved.name, saved.document, saved.city, saved.state, saved.version],
      ["Ana Eletricista", "52998224725", "Florianópolis", "SC", 1],
    );
    // Sending the first save again returns it; different data needs the version.
    assert.equal((await json<FinanceIssuer>(await f.call("finance/issuer", "PUT", ISSUER, provider), 200)).version, 1);
    assert.equal(
      (await json<Problem>(await f.call("finance/issuer", "PUT", { ...ISSUER, city: "São José" }, provider), 409)).code,
      "VERSION_CONFLICT",
    );
    const edited = { ...ISSUER, version: 1, name: "Ana Serviços Elétricos", document: null };
    assert.equal((await json<FinanceIssuer>(await f.call("finance/issuer", "PUT", edited, provider), 200)).version, 2);
    assert.equal((await json<FinanceIssuer>(await f.call("finance/issuer", "PUT", edited, provider), 200)).version, 2);
    assert.equal((await f.call("finance/issuer", "PUT", { ...edited, city: "Palhoça" }, provider)).status, 409);
    // Nobody else sees it.
    const other = await f.login();
    assert.equal((await json<FinanceIssuerView>(await f.call("finance/issuer", "GET", undefined, other), 200)).issuer, null);
  } finally {
    await f.app.close();
  }
});

test("a receipt is issued for a received income only, with a copy of what it says", async () => {
  const f = await fixture();
  try {
    const provider = await f.login();
    const received = await json<FinanceEntryDetail>(await f.call("finance/entries", "POST", income(), provider), 201);
    const receipt = (id: string, extra: Record<string, unknown> = {}) =>
      f.call(`finance/entries/${id}/receipt`, "POST", { idempotencyKey: randomUUID(), ...extra }, provider);
    assert.equal((await json<Problem>(await receipt(received.id), 409)).code, "ISSUER_REQUIRED");
    await json(await f.call("finance/issuer", "PUT", ISSUER, provider), 200);
    const pending = await json<FinanceEntryDetail>(
      await f.call("finance/entries", "POST", income({ status: "PENDING", receivedOn: null, dueOn: "2026-12-30" }), provider),
      201,
    );
    const spent = await json<FinanceEntryDetail>(await f.call("finance/entries", "POST", expense(), provider), 201);
    assert.equal((await json<Problem>(await receipt(pending.id), 409)).code, "NOT_RECEIVED");
    assert.equal((await json<Problem>(await receipt(spent.id), 409)).code, "NOT_RECEIVED");
    assert.equal((await receipt(randomUUID())).status, 404);

    const key = randomUUID();
    const issued = await json<FinanceReceipt>(await receipt(received.id, { idempotencyKey: key }), 201);
    assert.match(issued.code, /^[2-9A-HJ-NP-Z]{10}$/);
    assert.deepEqual(
      {
        number: issued.number,
        entryId: issued.entryId,
        amountCents: issued.amountCents,
        paidOn: issued.paidOn,
        description: issued.description,
        payerName: issued.payerName,
        payerDocument: issued.payerDocument,
        paymentMethod: issued.paymentMethod,
        issuerName: issued.issuerName,
        issuerDocument: issued.issuerDocument,
        city: issued.city,
        state: issued.state,
        canceledAt: issued.canceledAt,
      },
      {
        number: 1,
        entryId: received.id,
        amountCents: 15000,
        paidOn: "2026-12-10",
        description: "Instalação de chuveiro",
        payerName: "Maria",
        payerDocument: null,
        paymentMethod: "PIX",
        issuerName: "Ana Eletricista",
        issuerDocument: "52998224725",
        city: "Florianópolis",
        state: "SC",
        canceledAt: null,
      },
    );
    // A retry returns the same receipt; the same key with other data is refused.
    assert.equal((await json<FinanceReceipt>(await receipt(received.id, { idempotencyKey: key }), 201)).id, issued.id);
    assert.equal(f.repo.receiptRows.length, 1);
    assert.equal(
      (await json<Problem>(await receipt(received.id, { idempotencyKey: key, payerName: "Outra" }), 409)).code,
      "IDEMPOTENCY_KEY_REUSED",
    );
    const again = await json<Problem>(await receipt(received.id), 409);
    assert.equal(again.code, "RECEIPT_ALREADY_ISSUED");
    assert.equal(again.details?.receiptId, issued.id);
    // It shows in the entry and can be opened; nobody else sees it.
    const detail = await json<FinanceEntryDetail>(await f.call(`finance/entries/${received.id}`, "GET", undefined, provider), 200);
    assert.deepEqual(detail.receipts?.map((r) => r.id), [issued.id]);
    assert.equal((await json<FinanceReceipt>(await f.call(`finance/receipts/${issued.id}`, "GET", undefined, provider), 200)).number, 1);
    const other = await f.login();
    assert.equal((await f.call(`finance/receipts/${issued.id}`, "GET", undefined, other)).status, 404);
    assert.equal((await f.call(`finance/receipts/${issued.id}/cancel`, "POST", {}, other)).status, 404);
    // Later changes to the receipt data do not touch a receipt already issued.
    await json(await f.call("finance/issuer", "PUT", { ...ISSUER, version: 1, name: "Outro Nome" }, provider), 200);
    assert.equal(
      (await json<FinanceReceipt>(await f.call(`finance/receipts/${issued.id}`, "GET", undefined, provider), 200)).issuerName,
      "Ana Eletricista",
    );
  } finally {
    await f.app.close();
  }
});

test("while a receipt is active the income keeps what it says; canceled, it can change and numbers move on", async () => {
  const f = await fixture();
  try {
    const provider = await f.login();
    await json(await f.call("finance/issuer", "PUT", ISSUER, provider), 200);
    const entry = await json<FinanceEntryDetail>(await f.call("finance/entries", "POST", income(), provider), 201);
    const issued = await json<FinanceReceipt>(
      await f.call(`finance/entries/${entry.id}/receipt`, "POST", { idempotencyKey: randomUUID() }, provider),
      201,
    );
    for (const change of [
      { amountCents: 16000 },
      { receivedOn: "2026-12-11" },
      { description: "Outra coisa" },
      { clientName: "Outra pessoa" },
      { paymentMethod: "CASH" },
      { status: "PENDING", receivedOn: null, dueOn: "2026-12-30" },
    ]) {
      const refused = await json<Problem>(
        await f.call(`finance/entries/${entry.id}`, "PATCH", editable(entry, change), provider),
        409,
      );
      assert.equal(refused.code, "RECEIPT_ACTIVE", JSON.stringify(change));
      assert.match(JSON.stringify(refused), /Nº 0001/);
    }
    // The other fields stay free.
    const moved = await json<FinanceEntryDetail>(
      await f.call(`finance/entries/${entry.id}`, "PATCH", editable(entry, { occurredOn: "2026-12-09" }), provider),
      200,
    );
    assert.equal(moved.occurredOn, "2026-12-09");
    assert.equal(
      (await json<Problem>(await f.call(`finance/entries/${entry.id}/delete`, "POST", { idempotencyKey: randomUUID(), version: moved.version }, provider), 409)).code,
      "RECEIPT_ACTIVE",
    );
    assert.equal((await f.call(`finance/receipts/${issued.id}/cancel`, "POST", { reason: "Linha\nDois" }, provider)).status, 400);
    const canceled = await json<FinanceReceipt>(
      await f.call(`finance/receipts/${issued.id}/cancel`, "POST", { reason: "Valor errado" }, provider),
      200,
    );
    assert.ok(canceled.canceledAt);
    assert.equal(canceled.cancelReason, "Valor errado");
    // Canceling again returns it as it is.
    assert.deepEqual(
      await json<FinanceReceipt>(await f.call(`finance/receipts/${issued.id}/cancel`, "POST", {}, provider), 200),
      canceled,
    );
    const fixed = await json<FinanceEntryDetail>(
      await f.call(`finance/entries/${entry.id}`, "PATCH", editable(moved, { amountCents: 16000 }), provider),
      200,
    );
    const second = await json<FinanceReceipt>(
      await f.call(`finance/entries/${entry.id}/receipt`, "POST", { idempotencyKey: randomUUID() }, provider),
      201,
    );
    assert.deepEqual([second.number, second.amountCents], [2, 16000]);
    const detail = await json<FinanceEntryDetail>(await f.call(`finance/entries/${entry.id}`, "GET", undefined, provider), 200);
    assert.deepEqual(detail.receipts?.map((r) => [r.number, !!r.canceledAt]), [[2, false], [1, true]]);
    // Cancel the new one too: the income goes to the trash, and after 30 days
    // the purge takes its canceled receipts with it.
    await json(await f.call(`finance/receipts/${second.id}/cancel`, "POST", {}, provider), 200);
    await json(await f.call(`finance/entries/${entry.id}/delete`, "POST", { idempotencyKey: randomUUID(), version: fixed.version }, provider), 200);
    f.repo.clock = new Date(f.repo.clock.getTime() + 31 * 86_400_000);
    await json(await f.call("finance/entries", "POST", income({ occurredOn: "2027-01-10", receivedOn: "2027-01-10" }), provider), 201);
    assert.equal(f.repo.receiptRows.length, 0);
    assert.equal(f.repo.entries.has(entry.id), false);
  } finally {
    await f.app.close();
  }
});

test("who paid: the registered client with its document, or a name given when the income has none", async () => {
  const f = await fixture();
  try {
    const provider = await f.login();
    await json(await f.call("finance/issuer", "PUT", ISSUER, provider), 200);
    const maria = await json<FinanceClient>(
      await f.call("finance/clients", "POST", { idempotencyKey: randomUUID(), name: "Maria Souza", document: "11.222.333/0001-81" }, provider),
      201,
    );
    const job = await json<FinanceJob>(await f.call("finance/jobs", "POST", { idempotencyKey: randomUUID(), name: "Quadro de luz" }, provider), 201);
    const linked = await json<FinanceEntryDetail>(
      await f.call("finance/entries", "POST", income({ jobId: job.id, clientId: maria.id, clientName: null }), provider),
      201,
    );
    const issued = await json<FinanceReceipt>(
      await f.call(`finance/entries/${linked.id}/receipt`, "POST", { idempotencyKey: randomUUID(), payerName: "Ignorado" }, provider),
      201,
    );
    assert.deepEqual([issued.payerName, issued.payerDocument], ["Maria Souza", "11222333000181"]);
    // Renaming the client later does not lock the income for other changes.
    await json(await f.call(`finance/clients/${maria.id}`, "PATCH", { version: 1, name: "Dona Maria", document: "11222333000181" }, provider), 200);
    await json(
      await f.call(`finance/entries/${linked.id}`, "PATCH", editable(linked, { clientId: maria.id, occurredOn: "2026-12-08" }), provider),
      200,
    );
    // The service screen knows which incomes have a receipt.
    const ledger = await json<FinanceJobLedger>(await f.call(`finance/jobs/${job.id}`, "GET", undefined, provider), 200);
    assert.deepEqual(ledger.receipts, [{ id: issued.id, entryId: linked.id, number: 1 }]);

    const anonymous = await json<FinanceEntryDetail>(
      await f.call("finance/entries", "POST", income({ clientName: null }), provider),
      201,
    );
    const path = `finance/entries/${anonymous.id}/receipt`;
    const missing = await json<Problem>(await f.call(path, "POST", { idempotencyKey: randomUUID() }, provider), 422);
    assert.deepEqual([missing.code, missing.fields], ["PAYER_REQUIRED", ["payerName"]]);
    assert.equal(
      (await f.call(path, "POST", { idempotencyKey: randomUUID(), payerName: "João", payerDocument: "123" }, provider)).status,
      400,
    );
    const named = await json<FinanceReceipt>(
      await f.call(path, "POST", { idempotencyKey: randomUUID(), payerName: " João  Lima ", payerDocument: "529.982.247-25" }, provider),
      201,
    );
    assert.deepEqual([named.number, named.payerName, named.payerDocument], [2, "João Lima", "52998224725"]);

    // A request of the app: its ledger lists the receipt of its income.
    const request = randomUUID();
    f.repo.completed.set(request, provider.user.id);
    const fromApp = await json<FinanceEntryDetail>(
      await f.call("finance/entries", "POST", income({ requestId: request }), provider),
      201,
    );
    const third = await json<FinanceReceipt>(
      await f.call(`finance/entries/${fromApp.id}/receipt`, "POST", { idempotencyKey: randomUUID() }, provider),
      201,
    );
    const requestLedger = await json<FinanceRequestLedger>(await f.call(`finance/requests/${request}`, "GET", undefined, provider), 200);
    assert.deepEqual(requestLedger.receipts, [{ id: third.id, entryId: fromApp.id, number: 3 }]);
  } finally {
    await f.app.close();
  }
});

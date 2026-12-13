import assert from "node:assert/strict";
import { test } from "node:test";
import { AdminApi, AdminApiError } from "../src/api";

interface Call {
  url: string;
  method: string;
  auth: string | null;
  body: unknown;
}
type Reply = { status: number; body?: unknown };

/** Fake fetch: answers in order and records what the panel sent. */
function fake(replies: Reply[]) {
  const calls: Call[] = [];
  const fetcher = async (url: string, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({
      url,
      method: init?.method ?? "GET",
      auth: headers.authorization ?? null,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    });
    const reply = replies.shift();
    if (!reply) throw new Error(`unexpected call ${url}`);
    return new Response(
      reply.body === undefined ? null : JSON.stringify(reply.body),
      {
        status: reply.status,
        headers: { "content-type": "application/json" },
      },
    );
  };
  return { calls, fetcher };
}

const tokens = (n: number) => ({
  user: {
    id: "u",
    displayName: "Admin",
    email: "a@x.test",
    profiles: { client: false, provider: false },
  },
  accessToken: `access-${n}`,
  refreshToken: `refresh-${n}`,
  accessExpiresAt: "",
  refreshExpiresAt: "",
});
const admin = {
  id: "u",
  displayName: "Admin",
  email: "a@x.test",
  grantedAt: "2026-12-11T00:00:00Z",
};

test("login opens the admin session with the new access token", async () => {
  const { calls, fetcher } = fake([
    { status: 200, body: tokens(1) },
    { status: 200, body: admin },
  ]);
  const api = new AdminApi(fetcher);
  assert.deepEqual(await api.login("a@x.test", "secret"), admin);
  assert.equal(api.signedIn, true);
  assert.equal(calls[0].url, "/api/auth/login");
  assert.equal(calls[0].auth, null);
  assert.equal(calls[1].url, "/api/admin/session");
  assert.equal(calls[1].method, "POST");
  assert.equal(calls[1].auth, "Bearer access-1");
});

test("an account without admin access is signed out again", async () => {
  const { calls, fetcher } = fake([
    { status: 200, body: tokens(1) },
    {
      status: 403,
      body: {
        code: "ADMIN_REQUIRED",
        message: "Acesso restrito a administradores.",
      },
    },
    { status: 204 },
  ]);
  const api = new AdminApi(fetcher);
  await assert.rejects(api.login("a@x.test", "secret"), (e: unknown) => {
    assert.ok(e instanceof AdminApiError);
    assert.equal(e.status, 403);
    assert.equal(e.message, "Acesso restrito a administradores.");
    return true;
  });
  assert.equal(api.signedIn, false);
  assert.equal(calls[2].url, "/api/auth/logout");
  assert.deepEqual(calls[2].body, { refreshToken: "refresh-1" });
});

test("a suspended account never sees suspension details in the panel", async () => {
  const { fetcher } = fake([
    {
      status: 403,
      body: {
        code: "ACCOUNT_SUSPENDED",
        message: "Sua conta está suspensa.",
        details: {},
      },
    },
  ]);
  const api = new AdminApi(fetcher);
  await assert.rejects(api.login("a@x.test", "secret"), (e: unknown) => {
    assert.ok(e instanceof AdminApiError);
    assert.equal(e.code, "ADMIN_REQUIRED");
    return true;
  });
  assert.equal(api.signedIn, false);
});

test("an expired access token is renewed once and the call is retried", async () => {
  const { calls, fetcher } = fake([
    { status: 200, body: tokens(1) },
    { status: 200, body: admin },
    { status: 401, body: { code: "UNAUTHORIZED" } },
    { status: 200, body: tokens(2) },
    { status: 200, body: { items: [], total: 0, page: 1, pageSize: 20 } },
  ]);
  const api = new AdminApi(fetcher);
  await api.login("a@x.test", "secret");
  const page = await api.reports("OPEN", 2);
  assert.equal(page.total, 0);
  assert.equal(calls[2].url, "/api/admin/reports?status=OPEN&page=2");
  assert.equal(calls[3].url, "/api/auth/refresh");
  assert.deepEqual(calls[3].body, { refreshToken: "refresh-1" });
  assert.equal(calls[4].auth, "Bearer access-2");
});

test("a session that cannot be renewed ends and notifies the panel", async () => {
  const { fetcher } = fake([
    { status: 200, body: tokens(1) },
    { status: 200, body: admin },
    { status: 401 },
    { status: 401 },
  ]);
  const api = new AdminApi(fetcher);
  let expired = 0;
  api.onExpired = () => expired++;
  await api.login("a@x.test", "secret");
  await assert.rejects(
    api.audit(),
    (e: unknown) => e instanceof AdminApiError && e.status === 401,
  );
  assert.equal(api.signedIn, false);
  assert.equal(expired, 1);
});

test("API errors keep the server message and fields", async () => {
  const { fetcher } = fake([
    { status: 200, body: tokens(1) },
    { status: 200, body: admin },
    {
      status: 409,
      body: {
        code: "ALREADY_SUSPENDED",
        message: "Esta conta já está suspensa.",
        fields: [],
      },
    },
  ]);
  const api = new AdminApi(fetcher);
  await api.login("a@x.test", "secret");
  await assert.rejects(
    api.sanction("id", {
      kind: "WARNING",
      reason: "FRAUD",
      note: "x".repeat(20),
    }),
    (e: unknown) =>
      e instanceof AdminApiError &&
      e.code === "ALREADY_SUSPENDED" &&
      e.message === "Esta conta já está suspensa.",
  );
});

test("query strings skip empty filters and encode e-mails", async () => {
  const { calls, fetcher } = fake([
    { status: 200, body: tokens(1) },
    { status: 200, body: admin },
    { status: 200, body: { items: [], total: 0, page: 1, pageSize: 20 } },
    { status: 200, body: {} },
  ]);
  const api = new AdminApi(fetcher);
  await api.login("a@x.test", "secret");
  await api.appeals(null);
  await api.userByEmail("Pessoa+teste@example.com");
  assert.equal(calls[2].url, "/api/admin/appeals?page=1");
  assert.equal(
    calls[3].url,
    "/api/admin/users?email=Pessoa%2Bteste%40example.com",
  );
});

test("network failures become a readable error", async () => {
  const api = new AdminApi(async () => {
    throw new TypeError("fetch failed");
  });
  await assert.rejects(
    api.login("a@x.test", "x"),
    (e: unknown) => e instanceof AdminApiError && e.status === 0,
  );
});

test("catalog moderation calls send the reason to the right routes", async () => {
  const { calls, fetcher } = fake([
    { status: 200, body: tokens(1) },
    { status: 200, body: admin },
    { status: 201, body: {} },
    { status: 201, body: {} },
    { status: 200, body: {} },
    { status: 200, body: {} },
    { status: 200, body: { items: [], total: 0, page: 1, pageSize: 20 } },
  ]);
  const api = new AdminApi(fetcher);
  await api.login("a@x.test", "secret");
  const note = "Motivo registrado pela equipe Omini.";
  await api.hideProvider("p1", note);
  await api.hideService("s1", note);
  await api.liftHide("h1", note);
  await api.setCategory("c1", false, note);
  await api.providers("Elé tri");
  assert.deepEqual(
    calls.slice(2).map((c) => [c.method, c.url, c.body]),
    [
      ["POST", "/api/admin/providers/p1/hide", { note }],
      ["POST", "/api/admin/services/s1/hide", { note }],
      ["POST", "/api/admin/catalog-hides/h1/lift", { note }],
      ["POST", "/api/admin/categories/c1/status", { active: false, note }],
      ["GET", "/api/admin/providers?q=El%C3%A9+tri&page=1", undefined],
    ],
  );
});

test("signals are read with a plain GET and no body", async () => {
  const { calls, fetcher } = fake([
    { status: 200, body: tokens(1) },
    { status: 200, body: admin },
    { status: 200, body: { sharedPhones: [] } },
  ]);
  const api = new AdminApi(fetcher);
  await api.login("a@x.test", "secret");
  await api.signals();
  assert.deepEqual(
    [calls[2].method, calls[2].url, calls[2].body],
    ["GET", "/api/admin/signals", undefined],
  );
});

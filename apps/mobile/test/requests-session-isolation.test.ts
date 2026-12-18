import { RequestsApi } from "../src/requests/api";
import { MarketplaceHttp } from "../src/marketplace/api";
import { SessionManager } from "../src/auth/session-manager";
import { AuthFailure } from "../src/auth/api";
import { FakeAuthApi, FakeStorage, user } from "./support/auth-fakes";
import type { CreateRequestInput, ServiceRequestDetail } from "@omini/shared";

const input: CreateRequestInput = {
  providerId: "30000000-0000-4000-8000-000000000001",
  providerServiceId: "40000000-0000-4000-8000-000000000001",
  description: "Instalar duas tomadas na sala.",
  city: "Araranguá",
  state: "SC",
  idempotencyKey: "60000000-0000-4000-8000-000000000001",
};
const request: ServiceRequestDetail = {
  id: "20000000-0000-4000-8000-000000000001",
  providerId: input.providerId,
  providerServiceId: input.providerServiceId,
  description: input.description,
  city: input.city,
  state: input.state,
  neighborhood: "",
  clientNameSnapshot: "Pessoa Teste",
  providerNameSnapshot: "Oficina Teste",
  serviceTitleSnapshot: "Instalação de tomadas",
  status: "REQUESTED",
  version: 1,
  viewer: "client",
  allowedActions: ["cancel"],
  createdAt: "2026-12-01T12:00:00.000Z",
  updatedAt: "2026-12-01T12:00:00.000Z",
  acceptedAt: null,
  startedAt: null,
  completedAt: null,
  completionProposedAt: null,
  cancelledAt: null,
  eventTotal: 1,
  events: [
    {
      id: "50000000-0000-4000-8000-000000000001",
      actor: "client",
      previousStatus: null,
      newStatus: "REQUESTED",
      occurredAt: "2026-12-01T12:00:00.000Z",
      reason: null,
      version: 1,
    },
  ],
};
const emptyPage = { items: [], total: 0, page: 1, pageSize: 10 };

afterEach(() => jest.restoreAllMocks());

test.each([false, true])(
  "retained request actions cannot run after a new login (round trip through another account=%s)",
  async (roundTrip) => {
    const auth = new FakeAuthApi();
    const manager = new SessionManager(auth, new FakeStorage());
    await manager.login(user.email, "fixture");
    const retained = new RequestsApi(manager);
    await manager.logout();
    if (roundTrip) {
      auth.value = {
        ...auth.value,
        id: "10000000-0000-4000-8000-000000000002",
      };
      await manager.login(auth.value.email, "fixture");
      await manager.logout();
      auth.value = { ...user };
    }
    await manager.login(user.email, "fixture");
    const http = jest
      .spyOn(MarketplaceHttp.prototype, "request")
      .mockRejectedValue(Error("stale action reached HTTP"));
    for (const operation of [
      () => retained.detail("request"),
      () =>
        retained.act("request", "propose-completion", {
          version: 3,
          idempotencyKey: "old-intent",
        }),
      () =>
        retained.act("request", "confirm-completion", {
          version: 4,
          idempotencyKey: "old-confirmation",
        }),
    ])
      await expect(operation()).rejects.toMatchObject({
        code: "ACCOUNT_CHANGED",
      });
    expect(http).not.toHaveBeenCalled();
  },
);
test("an old completion queued behind logout/login never uses the new credentials", async () => {
  const auth = new FakeAuthApi();
  const manager = new SessionManager(auth, new FakeStorage());
  await manager.login(user.email, "fixture");
  const retained = new RequestsApi(manager);
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const pending = manager.request(async () => gate);
  const logout = manager.logout();
  const login = manager.login(user.email, "fixture");
  const http = jest
    .spyOn(MarketplaceHttp.prototype, "request")
    .mockRejectedValue(Error("must not reach HTTP"));
  const action = retained.act("request", "propose-completion", {
    version: 3,
    idempotencyKey: "old-intent",
  });
  const rejected = expect(action).rejects.toMatchObject({
    code: "ACCOUNT_CHANGED",
  });
  release();
  await Promise.all([pending, logout, login, rejected]);
  expect(http).not.toHaveBeenCalled();
});
test("refresh rotation within the same login keeps the request adapter valid", async () => {
  const auth = new FakeAuthApi();
  const manager = new SessionManager(auth, new FakeStorage());
  await manager.login(user.email, "fixture");
  const current = new RequestsApi(manager);
  jest
    .spyOn(MarketplaceHttp.prototype, "request")
    .mockRejectedValueOnce(new AuthFailure(401, "SESSION_EXPIRED", "expired"))
    .mockResolvedValueOnce({ items: [], total: 0, page: 1, pageSize: 10 });
  await expect(current.list("provider")).resolves.toMatchObject({ total: 0 });
  expect(auth.refreshCalls).toBe(1);
});

test("switching directly to another account rejects every retained request operation before HTTP", async () => {
  const auth = new FakeAuthApi();
  const manager = new SessionManager(auth, new FakeStorage());
  await manager.login(user.email, "fixture");
  const retained = new RequestsApi(manager);
  await manager.logout();
  auth.value = { ...auth.value, id: "10000000-0000-4000-8000-000000000002" };
  await manager.login(auth.value.email, "fixture");
  const http = jest.spyOn(MarketplaceHttp.prototype, "request");
  for (const operation of [
    () => retained.create(input),
    () => retained.byKey(input.idempotencyKey),
    () => retained.detail(request.id),
    () => retained.list("client"),
    () => retained.history(request.id, 0),
    () =>
      retained.act(request.id, "propose-completion", {
        version: 3,
        idempotencyKey: input.idempotencyKey,
      }),
    () =>
      retained.cancel(request.id, {
        reasonCode: "PRICE_DISAGREEMENT",
        confirmed: true,
        version: 2,
        idempotencyKey: input.idempotencyKey,
      }),
  ])
    await expect(operation()).rejects.toMatchObject({
      code: "ACCOUNT_CHANGED",
    });
  expect(http).not.toHaveBeenCalled();
});

test("expiry rejects the retained request adapter and a later login cannot revive it", async () => {
  const auth = new FakeAuthApi();
  const storage = new FakeStorage();
  const manager = new SessionManager(auth, storage);
  await manager.login(user.email, "fixture");
  const retained = new RequestsApi(manager);
  const http = jest
    .spyOn(MarketplaceHttp.prototype, "request")
    .mockRejectedValue(new AuthFailure(401, "SESSION_EXPIRED", "expired"));
  auth.failRefresh = new AuthFailure(401, "SESSION_EXPIRED", "expired");
  await expect(retained.create(input)).rejects.toMatchObject({
    code: "SESSION_EXPIRED",
  });
  expect(manager.state.status).toBe("expired");
  expect(storage.record).toBeNull();
  auth.failRefresh = null;
  await manager.login(user.email, "fixture");
  http.mockResolvedValue(emptyPage);
  await expect(retained.list("client")).rejects.toMatchObject({
    code: "ACCOUNT_CHANGED",
  });
  expect(http).toHaveBeenCalledTimes(1);
  await expect(new RequestsApi(manager).list("client")).resolves.toEqual(
    emptyPage,
  );
});

test.each([true, false])(
  "restart reconstructs request access from the optional persisted session (remember=%s)",
  async (remember) => {
    const auth = new FakeAuthApi();
    const storage = new FakeStorage();
    const first = new SessionManager(auth, storage);
    await first.login(user.email, "fixture", remember);
    // A fresh JS runtime creates new objects; no transient adapter is persisted.
    const restarted = new SessionManager(auth, storage);
    const premature = new RequestsApi(restarted);
    await restarted.restore();
    const http = jest
      .spyOn(MarketplaceHttp.prototype, "request")
      .mockResolvedValue(emptyPage);
    expect(restarted.state.status).toBe(remember ? "authenticated" : "guest");
    await expect(premature.list("client")).rejects.toMatchObject({
      code: remember ? "ACCOUNT_CHANGED" : "SESSION_EXPIRED",
    });
    expect(http).not.toHaveBeenCalled();
    if (!remember) {
      expect(storage.record).toBeNull();
      await restarted.login(user.email, "fixture", false);
    }
    await expect(new RequestsApi(restarted).list("client")).resolves.toEqual(
      emptyPage,
    );
    expect(storage.record ? Object.keys(storage.record).sort() : []).toEqual(
      remember ? ["intent", "token"] : [],
    );
  },
);

test("restoration creates a new generation even when the same manager is retained", async () => {
  const auth = new FakeAuthApi();
  const manager = new SessionManager(auth, new FakeStorage());
  await manager.login(user.email, "fixture");
  const retained = new RequestsApi(manager);
  await manager.restore();
  const http = jest
    .spyOn(MarketplaceHttp.prototype, "request")
    .mockResolvedValue(emptyPage);
  await expect(retained.list("client")).rejects.toMatchObject({
    code: "ACCOUNT_CHANGED",
  });
  expect(http).not.toHaveBeenCalled();
  await expect(new RequestsApi(manager).list("client")).resolves.toEqual(
    emptyPage,
  );
});

test("a delayed HTTP response finishes under its original credentials before queued logout/login", async () => {
  const auth = new FakeAuthApi();
  const manager = new SessionManager(auth, new FakeStorage());
  await manager.login(user.email, "fixture");
  const retained = new RequestsApi(manager);
  const generation = manager.state.entryRevision;
  let release!: () => void, started!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const began = new Promise<void>((r) => {
    started = r;
  });
  const http = jest
    .spyOn(MarketplaceHttp.prototype, "request")
    .mockImplementationOnce(async () => {
      started();
      await gate;
      return emptyPage;
    })
    .mockResolvedValue(emptyPage);
  const pending = retained.list("client");
  await began;
  const logout = manager.logout();
  const login = manager.login(user.email, "fixture");
  expect(manager.state.entryRevision).toBe(generation);
  expect(auth.logoutCalls).toHaveLength(0);
  release();
  await Promise.all([pending, logout, login]);
  await expect(retained.create(input)).rejects.toMatchObject({
    code: "ACCOUNT_CHANGED",
  });
  await new RequestsApi(manager).list("client");
  expect(http.mock.calls.map((args) => args[3])).toEqual([
    "access-1",
    "access-2",
  ]);
});

test("a legitimate refresh keeps the exact creation intent, key and generation", async () => {
  const auth = new FakeAuthApi();
  const manager = new SessionManager(auth, new FakeStorage());
  await manager.login(user.email, "fixture");
  const adapter = new RequestsApi(manager);
  const generation = manager.state.entryRevision;
  const http = jest
    .spyOn(MarketplaceHttp.prototype, "request")
    .mockRejectedValueOnce(new AuthFailure(401, "SESSION_EXPIRED", "expired"))
    .mockResolvedValueOnce(request);
  await expect(adapter.create(input)).resolves.toEqual(request);
  expect(http.mock.calls.map((args) => args.slice(0, 3))).toEqual([
    ["requests", "POST", input],
    ["requests", "POST", input],
  ]);
  expect(auth.refreshCalls).toBe(1);
  expect(manager.state.entryRevision).toBe(generation);
});

test("profile enrollment and sync do not invalidate a legitimate request adapter", async () => {
  const auth = new FakeAuthApi();
  const manager = new SessionManager(auth, new FakeStorage());
  await manager.login(user.email, "fixture");
  const adapter = new RequestsApi(manager);
  const generation = manager.state.entryRevision;
  await manager.addProfile("provider");
  await manager.sync();
  jest.spyOn(MarketplaceHttp.prototype, "request").mockResolvedValue(emptyPage);
  await expect(adapter.list("provider")).resolves.toEqual(emptyPage);
  expect(manager.state.entryRevision).toBe(generation);
});

test("offline logout blocks requests while keeping only the existing revocation intent", async () => {
  const auth = new FakeAuthApi();
  const storage = new FakeStorage();
  const manager = new SessionManager(auth, storage);
  await manager.login(user.email, "fixture", false);
  const retained = new RequestsApi(manager);
  auth.failLogout = true;
  await manager.logout();
  const http = jest.spyOn(MarketplaceHttp.prototype, "request");
  await expect(retained.create(input)).rejects.toMatchObject({
    code: "SESSION_EXPIRED",
  });
  expect(http).not.toHaveBeenCalled();
  expect(storage.record?.intent).toBe("revoke");
  expect(Object.keys(storage.record!).sort()).toEqual(["intent", "token"]);
});

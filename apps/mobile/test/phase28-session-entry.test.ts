import { initialExperience, entryIntentMode } from "../src/auth/entry";
import { SessionManager } from "../src/auth/session-manager";
import {
  FakeAuthApi,
  FakeStorage,
  user,
  refreshValue,
} from "./support/auth-fakes";
function fixture() {
  const api = new FakeAuthApi(),
    storage = new FakeStorage();
  return { api, storage, manager: new SessionManager(api, storage) };
}
for (const [profiles, hasProviderServices, expected] of [
  [{ client: true, provider: false }, false, "client"],
  [{ client: false, provider: true }, false, "provider"],
  [{ client: true, provider: true }, false, "client"],
  [{ client: true, provider: true }, true, "provider"],
  [{ client: true, provider: false }, true, "client"],
  [{ client: false, provider: false }, true, null],
] as const)
  test(`entry uses server roles and registered services: ${JSON.stringify(profiles)} services=${hasProviderServices}`, () => {
    expect(initialExperience({ ...user, profiles, hasProviderServices })).toBe(
      expected,
    );
  });
test("absent old-API projection preserves legacy dual-profile entry without a catalog query", () => {
  expect(
    initialExperience({ ...user, profiles: { client: true, provider: true } }),
  ).toBe("client");
});
test("explicit authenticated deep links and valid hiring intents precede the home preference", () => {
  const id = "10000000-0000-4000-8000-000000000001";
  expect(entryIntentMode("/login", { requestProvider: id })).toBe("client");
  expect(
    entryIntentMode("/login", { requestProvider: "arbitrary" }),
  ).toBeNull();
  expect(entryIntentMode("/client/requests/" + id, {})).toBe("client");
  expect(entryIntentMode("/provider/services", {})).toBe("provider");
  expect(
    entryIntentMode("/login", { requestId: id, requestSide: "provider" }),
  ).toBe("provider");
});
test("remember disabled keeps refresh only in memory, rotates in memory and restart is guest", async () => {
  const f = fixture();
  await f.manager.login(user.email, "fixture", false);
  expect(f.manager.state.status).toBe("authenticated");
  expect(f.storage.record).toBeNull();
  f.api.counter = 5;
  await Promise.all([f.manager.sync(), f.manager.sync()]);
  expect(f.api.refreshCalls).toBe(1);
  expect(f.storage.record).toBeNull();
  const restarted = new SessionManager(f.api, f.storage);
  await restarted.restore();
  expect(restarted.state.status).toBe("guest");
  expect(f.api.refreshCalls).toBe(1);
});
test("remember remains enabled by default and restores with rotation and absolute expiration supplied by server", async () => {
  const f = fixture();
  await f.manager.login(user.email, "fixture");
  expect(f.storage.record?.intent).toBe("refresh");
  const restarted = new SessionManager(f.api, f.storage);
  await restarted.restore();
  expect(restarted.state.status).toBe("authenticated");
  expect(f.storage.record?.token).toBe(refreshValue(2));
});
test("offline logout of nonpersistent session persists only a revocation intent, never an automatic-restoration credential", async () => {
  const f = fixture();
  await f.manager.login(user.email, "fixture", false);
  f.api.failLogout = true;
  await f.manager.logout();
  expect(f.storage.record?.intent).toBe("revoke");
  const restarted = new SessionManager(f.api, f.storage);
  await restarted.restore();
  expect(restarted.state.user).toBeNull();
  expect(f.api.refreshCalls).toBe(0);
  f.api.failLogout = false;
  await restarted.restore();
  expect(f.storage.record).toBeNull();
});
test("new login changes the entry generation, but sync and refresh do not overwrite the current session's manual choice", async () => {
  const f = fixture();
  await f.manager.login(user.email, "fixture");
  const generation = f.manager.state.entryRevision;
  await f.manager.sync();
  expect(f.manager.state.entryRevision).toBe(generation);
  f.api.counter = 5;
  await f.manager.sync();
  expect(f.manager.state.entryRevision).toBe(generation);
  await f.manager.logout();
  await f.manager.login(user.email, "fixture", false);
  expect(f.manager.state.entryRevision).not.toBe(generation);
});
test("failure clearing secure storage prevents nonpersistent login from leaving a restorable credential", async () => {
  const f = fixture();
  f.storage.clear = async () => {
    throw new Error("private");
  };
  await expect(
    f.manager.login(user.email, "fixture", false),
  ).rejects.toMatchObject({ code: "SECURE_STORAGE" });
  expect(f.manager.state.user).toBeNull();
  expect(f.api.logoutCalls).toHaveLength(1);
});

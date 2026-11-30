import { ContactApi } from "../src/contact/api";
import { MarketplaceHttp } from "../src/marketplace/api";
import { SessionManager } from "../src/auth/session-manager";
import { FakeAuthApi, FakeStorage, user } from "./support/auth-fakes";
afterEach(() => jest.restoreAllMocks());
for (const switchAccount of [false, true])
  test(`stale contact operations reject after a new login, different account=${switchAccount}`, async () => {
    const auth = new FakeAuthApi(),
      manager = new SessionManager(auth, new FakeStorage());
    await manager.login(user.email, "fixture");
    const retained = new ContactApi(manager);
    const http = jest
      .spyOn(MarketplaceHttp.prototype, "request")
      .mockRejectedValue(Error("must not reach server"));
    await manager.logout();
    if (switchAccount)
      auth.value = {
        ...auth.value,
        id: "10000000-0000-4000-8000-000000000002",
      };
    await manager.login(auth.value.email, "fixture");
    for (const operation of [
      () => retained.own(),
      () =>
        retained.update({
          phone: "+5548998765432",
          hasWhatsapp: true,
          shareContact: true,
        }),
      () => retained.request("request"),
    ])
      await expect(operation()).rejects.toMatchObject({
        code: "ACCOUNT_CHANGED",
      });
    expect(http).not.toHaveBeenCalled();
  });
test("contact work queued behind logout/login cannot modify the new session", async () => {
  const auth = new FakeAuthApi(),
    manager = new SessionManager(auth, new FakeStorage());
  await manager.login(user.email, "fixture");
  const retained = new ContactApi(manager);
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const pending = manager.request(async () => gate);
  const logout = manager.logout(),
    login = manager.login(user.email, "fixture");
  const http = jest
    .spyOn(MarketplaceHttp.prototype, "request")
    .mockRejectedValue(Error("stale mutation"));
  const update = retained.update({
    phone: "+5548998765432",
    hasWhatsapp: false,
    shareContact: false,
  });
  const rejected = expect(update).rejects.toMatchObject({
    code: "ACCOUNT_CHANGED",
  });
  release();
  await Promise.all([pending, logout, login, rejected]);
  expect(http).not.toHaveBeenCalled();
});

import { AuthApi, AuthFailure } from "../src/auth/api";
import { IdentityApi } from "../src/auth/identity-api";
import { SessionManager } from "../src/auth/session-manager";
import { FakeAuthApi, FakeStorage, user } from "./support/auth-fakes";
afterEach(() => jest.restoreAllMocks());
const verified = {
  emailVerified: true,
  phoneVerified: false,
  emailDeliveryAvailable: true,
  smsDeliveryAvailable: false,
};
test("recovery does not put credentials in navigation or public responses; reset uses a separate endpoint", async () => {
  const request = jest
    .spyOn(AuthApi.prototype, "request")
    .mockResolvedValue({ message: "neutral" });
  await IdentityApi.recover(" PESSOA@example.test ");
  expect(request).toHaveBeenCalledWith("password/forgot", {
    email: user.email,
  });
  await IdentityApi.reset(user.email, "x".repeat(43), "new-fixture-password");
  expect(request).toHaveBeenLastCalledWith("password/reset", {
    email: user.email,
    token: "x".repeat(43),
    password: "new-fixture-password",
  });
});
test("private status and confirmation reuse the current session authorization and validate responses", async () => {
  const manager = new SessionManager(new FakeAuthApi(), new FakeStorage());
  await manager.login(user.email, "fixture");
  const api = new IdentityApi(manager);
  const request = jest
    .spyOn(AuthApi.prototype, "request")
    .mockResolvedValue(verified);
  expect(await api.status()).toEqual(verified);
  expect(request).toHaveBeenCalledWith("identity", undefined, "access-1");
  await api.confirm("phone", "123456");
  expect(request).toHaveBeenLastCalledWith(
    "phone/verification/confirm",
    { code: "123456" },
    "access-1",
  );
  request.mockResolvedValue({ phoneVerified: "true" });
  await expect(api.status()).rejects.toMatchObject({
    code: "INVALID_RESPONSE",
  });
});
test("an API instance belonging to a former login cannot request verification with the next login, even on the same account", async () => {
  const manager = new SessionManager(new FakeAuthApi(), new FakeStorage());
  await manager.login(user.email, "fixture");
  const old = new IdentityApi(manager);
  const request = jest
    .spyOn(AuthApi.prototype, "request")
    .mockResolvedValue(verified);
  await manager.logout();
  await manager.login(user.email, "fixture");
  await expect(old.request("email")).rejects.toMatchObject({
    code: "IDENTITY_CHANGED",
  });
  expect(request).not.toHaveBeenCalled();
});
test("wire failures present safe identity messages instead of arbitrary provider details", async () => {
  const fetch = jest.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(
      JSON.stringify({
        code: "IDENTITY_PROOF_INVALID",
        message: "private code/token",
      }),
      { status: 400 },
    ),
  );
  const api = new AuthApi(() => "http://192.0.2.10:3001/api");
  await expect(
    api.request(
      "email/verification/confirm",
      { code: "123456" },
      "header.payload.signature",
    ),
  ).rejects.toMatchObject({
    message:
      "Código inválido, expirado ou indisponível. Solicite outro código.",
  });
  fetch.mockResolvedValue(
    new Response(JSON.stringify({ code: "IDENTITY_DELIVERY_UNAVAILABLE" }), {
      status: 503,
    }),
  );
  await expect(
    api.request("password/forgot", { email: user.email }),
  ).rejects.toBeInstanceOf(AuthFailure);
});
test("rate limits preserve bounded Retry-After and invalid proof is never resent automatically", async () => {
  const fetch = jest
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(
      new Response(JSON.stringify({ code: "TOO_MANY_ATTEMPTS" }), {
        status: 429,
        headers: { "Retry-After": "120" },
      }),
    );
  const api = new AuthApi(() => "http://192.0.2.10:3001/api");
  await expect(
    api.request("password/forgot", { email: user.email }),
  ).rejects.toMatchObject({ retryAfterSeconds: 120 });
  expect(fetch).toHaveBeenCalledTimes(1);
  fetch.mockResolvedValue(
    new Response(JSON.stringify({ code: "IDENTITY_PROOF_INVALID" }), {
      status: 400,
      headers: { "Retry-After": "999999" },
    }),
  );
  await expect(
    api.request(
      "email/verification/confirm",
      { code: "123456" },
      "header.payload.signature",
    ),
  ).rejects.toMatchObject({
    code: "IDENTITY_PROOF_INVALID",
    retryAfterSeconds: undefined,
  });
  expect(fetch).toHaveBeenCalledTimes(2);
});

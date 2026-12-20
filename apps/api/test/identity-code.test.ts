import {
  identityFixture,
  registration,
  passwords,
  seedHash,
} from "./support/identity-fixture";
import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { ConfigService } from "@nestjs/config";
import { IDENTITY_DAILY_MAX, IDENTITY_MAX_ATTEMPTS } from "@omini/shared";
import { recoveryCode } from "../src/auth/identity.service";
import {
  HttpsIdentityDelivery,
  RESEND_EMAILS_URL,
  type IdentityMessage,
} from "../src/auth/identity.delivery";
import { validateEnvironment } from "../src/config";
const other = "outra@example.test";
async function recover(f: Awaited<ReturnType<typeof identityFixture>>) {
  await f.service.requestRecovery(registration.email);
  await f.queue.idle();
  return f.delivery.sent.at(-1)!.secret;
}
const wrong = (code: string) =>
  String((Number(code) + 1) % 1000000).padStart(6, "0");
test("recovery code is 6 digits and the same for retries of one job", () => {
  const key = "k".repeat(64);
  const code = recoveryCode(key, "job-1");
  assert.match(code, /^\d{6}$/);
  assert.equal(recoveryCode(key, "job-1"), code);
  const codes = new Set(
    Array.from({ length: 50 }, (_, i) => recoveryCode(key, `job-${i}`)),
  );
  assert.ok(codes.size > 45);
});
test("after 5 wrong codes the right code no longer works and the password stays", async () => {
  const f = await identityFixture();
  const code = await recover(f);
  for (let i = 0; i < IDENTITY_MAX_ATTEMPTS; i++)
    await assert.rejects(
      f.service.reset(registration.email, wrong(code), "uma nova senha boa"),
      { code: "IDENTITY_PROOF_INVALID" },
    );
  await assert.rejects(
    f.service.reset(registration.email, code, "uma nova senha boa"),
    { code: "IDENTITY_PROOF_INVALID" },
  );
  const hash = f.auth.users.get(registration.email)!.passwordHash;
  assert.equal(await passwords.verify(hash, registration.password), true);
  assert.deepEqual(f.delivery.notices, []);
});
test("a code only works for the account that received it; unknown e-mail gets the same answer", async () => {
  const f = await identityFixture();
  await f.auth.register(
    { ...registration, email: other, contact: undefined },
    await seedHash,
  );
  const code = await recover(f);
  for (const email of [other, "ninguem@example.test"])
    await assert.rejects(f.service.reset(email, code, "uma nova senha boa"), {
      code: "IDENTITY_PROOF_INVALID",
    });
  await f.service.reset(registration.email, code, "uma nova senha boa");
  const hash = f.auth.users.get(other)!.passwordHash;
  assert.equal(await passwords.verify(hash, registration.password), true);
});
test("a failed 'password changed' e-mail does not undo the reset", async () => {
  const f = await identityFixture();
  const code = await recover(f);
  f.delivery.failNotice = true;
  await f.service.reset(registration.email, code, "uma nova senha boa");
  const hash = f.auth.users.get(registration.email)!.passwordHash;
  assert.equal(await passwords.verify(hash, "uma nova senha boa"), true);
});
test(`no more than ${IDENTITY_DAILY_MAX} codes per e-mail in 24 hours`, async () => {
  const f = await identityFixture();
  for (let i = 0; i < IDENTITY_DAILY_MAX; i++) {
    await f.service.requestVerification(f.id, "EMAIL_VERIFY");
    f.repo.now += 400000;
  }
  await assert.rejects(f.service.requestVerification(f.id, "EMAIL_VERIFY"), {
    code: "IDENTITY_COOLDOWN",
  });
  f.repo.now += 86400000;
  await f.service.requestVerification(f.id, "EMAIL_VERIFY");
  assert.equal(f.delivery.sent.length, IDENTITY_DAILY_MAX + 1);
});
const resendConfig = (transport = "resend") =>
  new ConfigService({
    IDENTITY_EMAIL_TRANSPORT: transport,
    IDENTITY_EMAIL_URL: "https://relay.example.test/send",
    IDENTITY_EMAIL_TOKEN: "fixture-only",
    RESEND_API_KEY: "re_fixture_only_0123456789",
    IDENTITY_EMAIL_FROM: "Omini <nao-responda@omini.cloud>",
  });
const message: IdentityMessage = {
  channel: "EMAIL",
  destination: "pessoa@example.test",
  purpose: "PASSWORD_RESET",
  secret: "482915",
  expiresInSeconds: 900,
  deliveryId: "job-1",
};
test("Resend adapter sends the code in the body only and needs an e-mail ID back", async (t) => {
  const adapter = new HttpsIdentityDelivery(resendConfig());
  assert.equal(adapter.available("EMAIL"), true);
  assert.equal(adapter.available("SMS"), false);
  const calls: { url: unknown; options?: RequestInit }[] = [];
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async (url: unknown, options?: RequestInit) => {
      calls.push({ url, options });
      return new Response(JSON.stringify({ id: "email-1" }), { status: 200 });
    },
  );
  await adapter.send(message);
  assert.equal(calls[0].url, RESEND_EMAILS_URL);
  assert.equal(calls[0].options?.redirect, "error");
  const headers = calls[0].options?.headers as Record<string, string>;
  assert.equal(headers.Authorization, "Bearer re_fixture_only_0123456789");
  assert.equal(headers["Idempotency-Key"], "identity/job-1");
  const body = JSON.parse(String(calls[0].options?.body));
  assert.equal(body.from, "Omini <nao-responda@omini.cloud>");
  assert.deepEqual(body.to, ["pessoa@example.test"]);
  assert.ok(!body.subject.includes("482915"));
  assert.ok(body.html.includes("482915") && body.text.includes("482915"));
  assert.match(body.text, /15 minutos/);
  for (const response of [
    new Response("{}", { status: 200 }),
    new Response(JSON.stringify({ id: "x" }), { status: 202 }),
    new Response("private", { status: 422 }),
    new Response("private", { status: 429 }),
  ]) {
    fetch.mock.mockImplementation(async () => response);
    await assert.rejects(adapter.send(message), {
      message: "Delivery unavailable",
    });
  }
  fetch.mock.mockImplementation(async () => {
    throw new Error("private key/code");
  });
  await assert.rejects(adapter.send(message), {
    message: "Delivery unavailable",
  });
});
test("'password changed' notice goes through Resend without a code, and is skipped on the relay", async (t) => {
  const bodies: Record<string, unknown>[] = [];
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async (_url: unknown, options?: RequestInit) => {
      bodies.push(JSON.parse(String(options?.body)));
      assert.equal(
        (options?.headers as Record<string, string>)["Idempotency-Key"],
        undefined,
      );
      return new Response(JSON.stringify({ id: "email-2" }), { status: 200 });
    },
  );
  const notice = {
    destination: "pessoa@example.test",
    kind: "PASSWORD_CHANGED" as const,
  };
  await new HttpsIdentityDelivery(resendConfig()).notify(notice);
  assert.equal(bodies[0].subject, "A senha da sua conta no Omini foi trocada");
  assert.match(String(bodies[0].text), /Esqueci minha senha/);
  await new HttpsIdentityDelivery(resendConfig("https")).notify(notice);
  await new HttpsIdentityDelivery(resendConfig("disabled")).notify(notice);
  assert.equal(fetch.mock.callCount(), 1);
  fetch.mock.mockImplementation(async () => new Response("x", { status: 500 }));
  await assert.rejects(
    new HttpsIdentityDelivery(resendConfig()).notify(notice),
    {
      message: "Delivery unavailable",
    },
  );
});
test("Resend configuration needs a key and a sender of the right shape, and never shows them in errors", () => {
  const env = {
    AUTH_ENABLED: "true",
    PERSISTENCE_ENABLED: "true",
    IDENTITY_ENABLED: "true",
    PORT: "3001",
    JWT_ACCESS_SECRET: "x".repeat(64),
    IDENTITY_CHALLENGE_SECRET: "y".repeat(64),
    DATABASE_URL:
      "sqlserver://127.0.0.1:15433;database=OminiDB;user=omini_app;password={fixture-only};encrypt=true",
    IDENTITY_EMAIL_TRANSPORT: "resend",
    RESEND_API_KEY: "re_fixture_secret_0123456789",
    IDENTITY_EMAIL_FROM: "Omini <nao-responda@omini.cloud>",
  };
  assert.equal(
    (validateEnvironment(env) as Record<string, unknown>)
      .IDENTITY_EMAIL_TRANSPORT,
    "resend",
  );
  for (const extra of [
    { RESEND_API_KEY: undefined },
    { RESEND_API_KEY: "fixture_secret_0123456789" },
    { RESEND_API_KEY: "re_short" },
    { IDENTITY_EMAIL_FROM: "nao-responda@omini.cloud" },
    { IDENTITY_EMAIL_FROM: "Omini <nao-responda@omini.cloud>\r\nBcc: x@y.z" },
    { IDENTITY_SMS_TRANSPORT: "resend" },
    { IDENTITY_ENABLED: "false" },
  ])
    assert.throws(
      () => validateEnvironment({ ...env, ...extra }),
      (e: Error) =>
        !e.message.includes("fixture_secret") &&
        !e.message.includes("omini.cloud"),
    );
});

import {
  identityFixture,
  registration,
  passwords,
} from "./support/identity-fixture";
import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { IDENTITY_TTL_MS, RECOVERY_MESSAGE } from "@omini/shared";
import { identityDigest } from "../src/auth/identity.service";
import {
  HttpsIdentityDelivery,
  type IdentityMessage,
} from "../src/auth/identity.delivery";
import { validateEnvironment } from "../src/config";
import { parseInput, registerSchema } from "../src/auth/auth.validation";
import {
  resetPasswordSchema,
  verificationCodeSchema,
} from "../src/auth/identity.validation";
test("versioned registration validates contact for client, provider and both; legacy provider remains compatible", () => {
  for (const profiles of [["client"], ["provider"], ["client", "provider"]])
    for (const hasWhatsapp of [false, true]) {
      const value = parseInput(registerSchema, {
        ...registration,
        registrationVersion: 2,
        profiles,
        contact: {
          ...registration.contact,
          phone: "(48) 99876-5432",
          hasWhatsapp,
          shareContact: profiles.includes("client"),
        },
      });
      assert.equal(value.contact?.phone, "+5548998765432");
      assert.equal(value.contact?.hasWhatsapp, hasWhatsapp);
    }
  for (const body of [
    { ...registration, profiles: [] },
    {
      ...registration,
      registrationVersion: 2,
      profiles: ["provider"],
      contact: undefined,
    },
    { ...registration, contact: { ...registration.contact, phone: "123" } },
    {
      ...registration,
      contact: { ...registration.contact, shareContact: false },
    },
  ])
    assert.throws(() => parseInput(registerSchema, body));
  assert.ok(
    parseInput(registerSchema, {
      ...registration,
      profiles: ["provider"],
      contact: undefined,
    }),
  );
});
test("public recovery is neutral for existing, disabled, unknown and failed delivery, and never returns the code", async () => {
  const f = await identityFixture();
  for (const email of [registration.email, "unknown@example.test"])
    assert.deepEqual(await f.service.requestRecovery(email), {
      message: RECOVERY_MESSAGE,
    });
  await f.queue.idle();
  assert.equal(f.delivery.sent.length, 1);
  assert.match(f.delivery.sent[0].secret, /^\d{6}$/);
  assert.ok(
    !JSON.stringify(f.repo.rows).includes(
      JSON.stringify(f.delivery.sent[0].secret),
    ),
  );
  f.repo.now += 61000;
  f.delivery.fail = true;
  assert.deepEqual(await f.service.requestRecovery(registration.email), {
    message: RECOVERY_MESSAGE,
  });
  await f.queue.idle();
  assert.equal(f.repo.rows.at(-1)?.deliveryState, "PENDING");
  assert.equal([...f.outbox.rows.values()].at(-1)?.attempts, 1);
  // Retained for retry; no proof can be consumed before a positive provider ACK.
  f.auth.users.get(registration.email)!.active = false;
  assert.deepEqual(await f.service.requestRecovery(registration.email), {
    message: RECOVERY_MESSAGE,
  });
  await f.queue.idle();
  assert.equal(f.delivery.sent.length, 1);
});
test("no configured transport is unavailable equally for all emails and cannot verify anything", async () => {
  const f = await identityFixture();
  f.delivery.enabled = false;
  for (const email of [registration.email, "unknown@example.test"])
    await assert.rejects(f.service.requestRecovery(email), {
      code: "IDENTITY_DELIVERY_UNAVAILABLE",
    });
  await assert.rejects(f.service.requestVerification(f.id, "PHONE_VERIFY"), {
    code: "IDENTITY_DELIVERY_UNAVAILABLE",
  });
  assert.equal(f.repo.rows.length, 0);
  assert.equal((await f.service.status(f.id)).phoneVerified, false);
});
test("SMS can remain unavailable while email verification works; WhatsApp declaration never grants a verified receipt", async () => {
  const f = await identityFixture();
  f.delivery.disabled.add("SMS");
  const before = await f.service.status(f.id);
  assert.equal(before.emailDeliveryAvailable, true);
  assert.equal(before.smsDeliveryAvailable, false);
  assert.equal(before.phoneVerified, false);
  await assert.rejects(f.service.requestVerification(f.id, "PHONE_VERIFY"), {
    code: "IDENTITY_DELIVERY_UNAVAILABLE",
  });
  await f.service.requestVerification(f.id, "EMAIL_VERIFY");
  await f.service.confirm(f.id, "EMAIL_VERIFY", f.delivery.sent[0].secret);
  assert.equal((await f.service.status(f.id)).phoneVerified, false);
});
test("reset is Argon2id, single-use, revokes every session including access authorization and warns by e-mail", async () => {
  const f = await identityFixture();
  await f.auth.createSession(f.id, "hash", new Date());
  await f.service.requestRecovery(registration.email);
  await f.queue.idle();
  const token = f.delivery.sent[0].secret;
  assert.deepEqual(f.delivery.notices, []);
  await f.service.reset(registration.email, token, "uma nova senha bem segura");
  assert.deepEqual(f.delivery.notices, [
    { destination: registration.email, kind: "PASSWORD_CHANGED" },
  ]);
  const hash = f.auth.users.get(registration.email)!.passwordHash;
  assert.match(hash, /^\$argon2id\$/);
  assert.equal(await passwords.verify(hash, registration.password), false);
  assert.equal(await passwords.verify(hash, "uma nova senha bem segura"), true);
  assert.ok([...f.auth.sessions.values()].every((s) => s.revoked));
  await assert.rejects(
    f.service.reset(registration.email, token, "outra senha de teste segura"),
    { code: "IDENTITY_PROOF_INVALID" },
  );
});
for (const purpose of ["EMAIL_VERIFY", "PHONE_VERIFY"] as const) {
  test(`${purpose}: proof marks only the current contact, is single-use and is invalidated even on A-B-A changes`, async () => {
    const f = await identityFixture();
    await f.service.requestVerification(f.id, purpose);
    const code = f.delivery.sent[0].secret;
    assert.match(code, /^\d{6}$/);
    const status = await f.service.confirm(f.id, purpose, code);
    assert.equal(
      purpose === "EMAIL_VERIFY" ? status.emailVerified : status.phoneVerified,
      true,
    );
    await assert.rejects(f.service.confirm(f.id, purpose, code), {
      code: "IDENTITY_PROOF_INVALID",
    });
    const original =
      purpose === "EMAIL_VERIFY"
        ? registration.email
        : registration.contact.phone;
    f.repo.changeContact(
      f.id,
      purpose,
      purpose === "EMAIL_VERIFY" ? "changed@example.test" : "+5548997654321",
    );
    f.repo.changeContact(f.id, purpose, original);
    const changed = await f.service.status(f.id);
    assert.equal(
      purpose === "EMAIL_VERIFY"
        ? changed.emailVerified
        : changed.phoneVerified,
      false,
    );
  });
  test(`${purpose}: five failed attempts exhaust the code; resend respects cooldown and supersedes old proofs`, async () => {
    const f = await identityFixture();
    await f.service.requestVerification(f.id, purpose);
    const old = f.delivery.sent[0].secret;
    const bad = (old[0] === "0" ? "1" : "0") + old.slice(1);
    await assert.rejects(f.service.requestVerification(f.id, purpose), {
      code: "IDENTITY_COOLDOWN",
    });
    for (let i = 0; i < 5; i++)
      await assert.rejects(f.service.confirm(f.id, purpose, bad), {
        code: "IDENTITY_PROOF_INVALID",
      });
    await assert.rejects(f.service.confirm(f.id, purpose, old), {
      code: "IDENTITY_PROOF_INVALID",
    });
    assert.equal(f.repo.rows[0].attempts, 5);
    f.repo.now += 61000;
    await f.service.requestVerification(f.id, purpose);
    await f.service.confirm(f.id, purpose, f.delivery.sent.at(-1)!.secret);
  });
  test(`${purpose}: exact deadline, another user, wrong purpose and stale destination cannot acquire verification`, async () => {
    const f = await identityFixture();
    await f.service.requestVerification(f.id, purpose);
    const code = f.delivery.sent[0].secret;
    await assert.rejects(
      f.service.confirm(
        f.id,
        purpose === "EMAIL_VERIFY" ? "PHONE_VERIFY" : "EMAIL_VERIFY",
        code,
      ),
      { code: "IDENTITY_PROOF_INVALID" },
    );
    await assert.rejects(
      f.service.confirm("20000000-0000-4000-8000-000000000001", purpose, code),
      { code: "IDENTITY_PROOF_INVALID" },
    );
    f.repo.now += IDENTITY_TTL_MS;
    await assert.rejects(f.service.confirm(f.id, purpose, code), {
      code: "IDENTITY_PROOF_INVALID",
    });
  });
}
test("two concurrent consumers cannot reset twice; replacing reset or account deactivation rejects old proof", async () => {
  const f = await identityFixture();
  await f.service.requestRecovery(registration.email);
  await f.queue.idle();
  const old = f.delivery.sent[0].secret;
  f.repo.now += 61000;
  await f.service.requestRecovery(registration.email);
  await f.queue.idle();
  await assert.rejects(
    f.service.reset(registration.email, old, "outra senha segura de teste"),
    { code: "IDENTITY_PROOF_INVALID" },
  );
  const token = f.delivery.sent.at(-1)!.secret;
  const results = await Promise.allSettled([
    f.service.reset(registration.email, token, "uma nova senha valida 123"),
    f.service.reset(registration.email, token, "outra nova senha valida 456"),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  f.repo.now += 61000;
  await f.service.requestRecovery(registration.email);
  await f.queue.idle();
  f.auth.users.get(registration.email)!.active = false;
  await assert.rejects(
    f.service.reset(
      registration.email,
      f.delivery.sent.at(-1)!.secret,
      "uma senha segura de teste",
    ),
    { code: "IDENTITY_PROOF_INVALID" },
  );
});
test("HMAC binds purpose, user and recipient; raw hashes do not enable guessing short codes", () => {
  const key = randomBytes(64).toString("hex"),
    base = identityDigest(key, "EMAIL_VERIFY", "user", "target", "123456");
  for (const parts of [
    ["PHONE_VERIFY", "user", "target", "123456"],
    ["EMAIL_VERIFY", "other", "target", "123456"],
    ["EMAIL_VERIFY", "user", "changed", "123456"],
  ])
    assert.notEqual(base, identityDigest(key, ...parts));
  assert.notEqual(
    base,
    identityDigest("other-key", "EMAIL_VERIFY", "user", "target", "123456"),
  );
});
test("input schemas reject spoofed identities, weak passwords and cross-purpose token shapes", () => {
  for (const body of [
    { email: registration.email, code: "123456", password: "short" },
    {
      email: registration.email,
      token: "123456",
      password: registration.password,
    },
    {
      email: registration.email,
      code: "x".repeat(43),
      password: registration.password,
    },
    {
      email: registration.email,
      code: "12345",
      password: registration.password,
    },
    {
      email: registration.email,
      code: "123456",
      password: registration.password,
      userId: "other",
    },
  ])
    assert.throws(() => parseInput(resetPasswordSchema, body));
  assert.throws(() =>
    parseInput(verificationCodeSchema, { code: "123456", userId: "other" }),
  );
  assert.throws(() =>
    parseInput(verificationCodeSchema, { code: "x".repeat(43) }),
  );
});
test("identity configuration rejects principal, port 1433, unknown destinations and incomplete or insecure transports without exposing values", () => {
  const env = {
    AUTH_ENABLED: "true",
    PERSISTENCE_ENABLED: "true",
    IDENTITY_ENABLED: "true",
    PORT: "3001",
    JWT_ACCESS_SECRET: "x".repeat(64),
    IDENTITY_CHALLENGE_SECRET: "y".repeat(64),
    DATABASE_URL:
      "sqlserver://127.0.0.1:15433;database=OminiDB;user=omini_app;password={fixture-only};encrypt=true",
  };
  assert.equal(validateEnvironment(env).IDENTITY_ENABLED, true);
  for (const extra of [
    { DATABASE_URL: env.DATABASE_URL.replace(":15433", ":1433") },
    { DATABASE_URL: env.DATABASE_URL.replace("127.0.0.1", "localhost") },
    { DATABASE_URL: env.DATABASE_URL.replace("OminiDB", "OtherDB") },
    { DATABASE_URL: env.DATABASE_URL.replace("omini_app", "omini_migrator") },
    { IDENTITY_CHALLENGE_SECRET: env.JWT_ACCESS_SECRET },
    { NODE_ENV: "production" },
    { IDENTITY_EMAIL_TRANSPORT: "https" },
    {
      IDENTITY_EMAIL_TRANSPORT: "https",
      IDENTITY_EMAIL_URL: "http://relay.example.test",
      IDENTITY_EMAIL_TOKEN: "z".repeat(64),
    },
  ])
    assert.throws(
      () => validateEnvironment({ ...env, ...extra }),
      (e: Error) =>
        !e.message.includes("fixture-only") &&
        !e.message.includes("sqlserver://"),
    );
  assert.equal(validateEnvironment({}).IDENTITY_ENABLED, false);
});
test("HTTPS adapter requires positive acceptance, rejects redirect/error/malformed responses and sanitizes provider exceptions", async (t) => {
  const config = new ConfigService({
    IDENTITY_EMAIL_TRANSPORT: "https",
    IDENTITY_EMAIL_URL: "https://relay.example.test/send",
    IDENTITY_EMAIL_TOKEN: "fixture-only",
  });
  const adapter = new HttpsIdentityDelivery(config);
  const m: IdentityMessage = {
    channel: "EMAIL",
    destination: "pessoa@example.test",
    purpose: "EMAIL_VERIFY",
    secret: "123456",
  };
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async (_url: unknown, options?: RequestInit) => {
      assert.equal(options?.redirect, "error");
      return new Response(JSON.stringify({ accepted: true }), { status: 202 });
    },
  );
  await adapter.send(m);
  for (const response of [
    new Response("{}", { status: 200 }),
    new Response("bad", { status: 202 }),
    new Response("private", { status: 503 }),
  ]) {
    fetch.mock.mockImplementation(async () => response);
    await assert.rejects(adapter.send(m), { message: "Delivery unavailable" });
  }
  fetch.mock.mockImplementation(async () => {
    throw new Error("private token/password/code");
  });
  await assert.rejects(adapter.send(m), { message: "Delivery unavailable" });
});
test("durable recovery work remains globally bounded and refuses storage failure without claiming acceptance", async () => {
  const f = await identityFixture();
  await f.queue.onModuleDestroy();
  for (let i = 0; i < 200; i++)
    await f.service.requestRecovery(`unknown${i}@example.test`);
  assert.equal(f.outbox.rows.size, 200);
  await assert.rejects(f.service.requestRecovery("overflow@example.test"), {
    code: "IDENTITY_UNAVAILABLE",
  });
  assert.equal(f.delivery.sent.length, 0);
  f.outbox.failWrites = true;
  await assert.rejects(f.service.requestRecovery(registration.email), {
    code: "IDENTITY_UNAVAILABLE",
  });
});

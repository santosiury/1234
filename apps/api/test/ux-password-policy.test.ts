import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { passwordProblem } from "@omini/shared";
import { passwordSchema, loginSchema } from "../src/auth/auth.validation";
import { resetPasswordSchema } from "../src/auth/identity.validation";
import { newPasswordProblem } from "../src/auth/password-policy";
import { PasswordService } from "../src/auth/password.service";
import { fixture } from "./support/phase25.fixture";
import {
  identityFixture,
  registration,
  passwords,
} from "./support/identity-fixture";
for (const [password, accepted] of [
  ["rio lag", false],
  ["rio lago", true],
  ["uma frase exclusiva e longa", true],
  ["x".repeat(129), false],
  ["password123", false],
  ["senha123", false],
  ["sunshine", false],
  ["        ", false],
  ["aaaaaaaa", false],
] as const)
  test(`new password policy: length=${password.length}, accepted=${accepted}`, () => {
    assert.equal(passwordSchema.safeParse(password).success, accepted);
    assert.equal(
      resetPasswordSchema.safeParse({
        email: "pessoa@example.test",
        token: "t".repeat(43),
        password,
      }).success,
      accepted,
    );
  });
test("public compromised-password lookup is local and does not modify the credential", () => {
  assert.equal(passwordProblem("sunshine"), null); // The server additionally checks the full local hash corpus.
  assert.ok(newPasswordProblem("sunshine"));
  assert.equal(newPasswordProblem("rio lago"), null);
  assert.equal(
    loginSchema.safeParse({
      email: "pessoa@example.test",
      password: "password123",
    }).success,
    true,
  );
});
test("HTTP registers and authenticates eight-character passwords, keeps Argon2id and accepts preexisting passwords", async () => {
  const f = await fixture();
  try {
    const email = "oito@example.test";
    const body = {
      displayName: "Pessoa Teste",
      email,
      password: "rio lago",
      profiles: ["provider"],
      registrationVersion: 2,
      contact: {
        phone: "+5548998765432",
        hasWhatsapp: true,
        shareContact: false,
      },
    };
    assert.equal(
      (await f.call("auth/register", "POST", { ...body, password: "rio lag" }))
        .status,
      400,
    );
    assert.equal(
      (await f.call("auth/register", "POST", { ...body, password: "sunshine" }))
        .status,
      400,
    );
    const created = await f.call("auth/register", "POST", body);
    assert.equal(created.status, 202);
    assert.ok(!JSON.stringify(await created.json()).includes(body.password));
    assert.match(f.auth.users.get(email)!.passwordHash, /^\$argon2id\$/);
    assert.equal(
      (await f.call("auth/login", "POST", { email, password: body.password }))
        .status,
      200,
    );
    // Legacy stored credentials are not subjected to new-registration policy at login.
    f.auth.users.get(email)!.passwordHash = await new PasswordService().hash(
      "password123",
    );
    assert.equal(
      (await f.call("auth/login", "POST", { email, password: "password123" }))
        .status,
      200,
    );
  } finally {
    await f.app.close();
  }
});
test("a validated eight-character reset is single-use, Argon2id and revokes all sessions", async () => {
  const f = await identityFixture();
  await f.auth.createSession(f.id, "fixture-session", new Date());
  await f.service.requestRecovery(registration.email);
  await f.queue.idle();
  const token = f.delivery.sent[0].secret;
  const parsed = resetPasswordSchema.parse({
    email: registration.email,
    token,
    password: "rio lago",
  });
  await f.service.reset(parsed.email, parsed.token, parsed.password);
  const hash = f.auth.users.get(registration.email)!.passwordHash;
  assert.match(hash, /^\$argon2id\$/);
  assert.equal(await passwords.verify(hash, "rio lago"), true);
  assert.equal(await passwords.verify(hash, registration.password), false);
  assert.ok([...f.auth.sessions.values()].every((v) => v.revoked));
  await assert.rejects(
    f.service.reset(parsed.email, parsed.token, "outra frase segura"),
    { code: "IDENTITY_PROOF_INVALID" },
  );
});

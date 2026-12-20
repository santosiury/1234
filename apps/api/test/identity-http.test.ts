import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { Test } from "@nestjs/testing";
import { ConfigService } from "@nestjs/config";
import type { AuthTokens } from "@omini/shared";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/configure-app";
import { AuthRepository } from "../src/auth/auth.repository";
import { IdentityRepository } from "../src/auth/identity.repository";
import { IdentityDelivery } from "../src/auth/identity.delivery";
import { RecoveryOutboxRepository } from "../src/auth/identity-recovery.repository";
import { IdentityRecoveryQueue } from "../src/auth/identity-recovery.queue";
import { identityFixture, registration } from "./support/identity-fixture";
async function fixture() {
  const f = await identityFixture();
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(AuthRepository)
    .useValue(f.auth)
    .overrideProvider(IdentityRepository)
    .useValue(f.repo)
    .overrideProvider(RecoveryOutboxRepository)
    .useValue(f.outbox)
    .overrideProvider(IdentityDelivery)
    .useValue(f.delivery)
    .overrideProvider(ConfigService)
    .useValue(
      new ConfigService({
        AUTH_ENABLED: true,
        PERSISTENCE_ENABLED: false,
        IDENTITY_ENABLED: true,
        IDENTITY_CHALLENGE_SECRET: randomBytes(64).toString("hex"),
        JWT_ACCESS_SECRET: randomBytes(64).toString("hex"),
        NODE_ENV: "test",
        CORS_ORIGINS: [],
      }),
    )
    .compile();
  const app = module.createNestApplication({ logger: false });
  configureApp(app);
  await app.listen(0, "127.0.0.1");
  const base = await app.getUrl();
  const call = (path: string, body?: unknown, access?: string) =>
    fetch(base + "/api/auth/" + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        "Content-Type": "application/json",
        ...(access ? { Authorization: "Bearer " + access } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const login = async (password = registration.password) =>
    (await (
      await call("login", { email: registration.email, password })
    ).json()) as AuthTokens;
  return { ...f, app, module, call, login };
}
test("HTTP recovery, reset, Argon2 login and immediate access/refresh revocation are integrated through real controllers and guards", async () => {
  const f = await fixture();
  try {
    const first = await f.login(),
      second = await f.login();
    const known = await f.call("password/forgot", {
        email: registration.email,
      }),
      unknown = await f.call("password/forgot", {
        email: "unknown@example.test",
      });
    assert.equal(known.status, 202);
    assert.equal(unknown.status, 202);
    assert.deepEqual(await known.json(), await unknown.json());
    assert.equal(known.headers.get("cache-control"), "no-store");
    await f.module.get(IdentityRecoveryQueue).idle();
    const code = f.delivery.sent[0].secret;
    assert.match(code, /^\d{6}$/);
    const reset = await f.call("password/reset", {
      email: registration.email,
      code,
      password: "uma nova senha de teste segura",
    });
    assert.equal(reset.status, 200);
    assert.ok(!(await reset.text()).includes(code));
    for (const t of [first, second]) {
      assert.equal((await f.call("me", undefined, t.accessToken)).status, 401);
      assert.equal(
        (await f.call("refresh", { refreshToken: t.refreshToken })).status,
        401,
      );
    }
    assert.equal(
      (
        await f.call("login", {
          email: registration.email,
          password: registration.password,
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await f.call("login", {
          email: registration.email,
          password: "uma nova senha de teste segura",
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await f.call("password/reset", {
          email: registration.email,
          code,
          password: "outra senha de teste segura",
        })
      ).status,
      400,
    );
  } finally {
    await f.app.close();
  }
});
test("HTTP verification is authenticated, private, purpose-bound and cannot accept arbitrary user IDs or WhatsApp declarations", async () => {
  const f = await fixture();
  try {
    assert.equal((await f.call("identity")).status, 401);
    const t = await f.login();
    const before = await (
      await f.call("identity", undefined, t.accessToken)
    ).json();
    assert.equal(before.phoneVerified, false);
    assert.equal(before.emailVerified, false);
    assert.equal(
      (await f.call("email/verification/request", {}, t.accessToken)).status,
      202,
    );
    const code = f.delivery.sent[0].secret;
    assert.equal(
      (
        await f.call(
          "email/verification/confirm",
          { code, userId: "other" },
          t.accessToken,
        )
      ).status,
      400,
    );
    assert.equal(
      (await f.call("phone/verification/confirm", { code }, t.accessToken))
        .status,
      400,
    );
    const response = await f.call(
      "email/verification/confirm",
      { code },
      t.accessToken,
    );
    assert.equal(response.status, 200);
    const body = await response.text();
    assert.equal(JSON.parse(body).emailVerified, true);
    for (const secret of [
      registration.contact.phone,
      code,
      "recipientHash",
      "secretHash",
    ])
      assert.ok(!body.includes(secret));
    assert.equal(
      (await f.call("email/verification/confirm", { code }, t.accessToken))
        .status,
      400,
    );
    await f.call("logout", { refreshToken: t.refreshToken });
    assert.equal(
      (await f.call("phone/verification/request", {}, t.accessToken)).status,
      401,
    );
  } finally {
    await f.app.close();
  }
});
test("HTTP identity sensitive request limits apply before deliveries; Swagger documents private and public recovery separately", async () => {
  const f = await fixture();
  try {
    for (let i = 0; i < 5; i++)
      assert.equal(
        (await f.call("password/forgot", { email: registration.email })).status,
        202,
      );
    const limited = await f.call("password/forgot", {
      email: registration.email,
    });
    assert.equal(limited.status, 429);
    assert.ok(limited.headers.get("retry-after"));
    await f.module.get(IdentityRecoveryQueue).idle();
    assert.equal(f.delivery.sent.length, 1);
    const spec = await (
      await fetch((await f.app.getUrl()) + "/docs-json")
    ).json();
    for (const path of [
      "/api/auth/password/forgot",
      "/api/auth/password/reset",
      "/api/auth/identity",
      "/api/auth/email/verification/confirm",
      "/api/auth/phone/verification/confirm",
    ])
      assert.ok(spec.paths[path], path);
    assert.ok(spec.paths["/api/auth/identity"].get.security);
  } finally {
    await f.app.close();
  }
});

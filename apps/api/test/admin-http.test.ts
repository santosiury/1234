import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { Test } from "@nestjs/testing";
import { ConfigService } from "@nestjs/config";
import type { AdminAuditPage, AdminProfile, AuthTokens } from "@omini/shared";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/configure-app";
import { AuthRepository } from "../src/auth/auth.repository";
import { AdminRepository } from "../src/admin/admin.repository";
import { MemoryAuthRepository } from "./support/memory-auth.repository";
import { MemoryAdminRepository } from "./support/memory-admin.repository";
const account = (email: string) => ({
  displayName: "Pessoa " + email.split("@")[0],
  email,
  password: "uma senha de teste segura",
  profiles: ["client", "provider"],
  contact: { phone: "+5548998765432", hasWhatsapp: true, shareContact: true },
});
async function fixture() {
  const auth = new MemoryAuthRepository();
  const admin = new MemoryAdminRepository();
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(AuthRepository)
    .useValue(auth)
    .overrideProvider(AdminRepository)
    .useValue(admin)
    .overrideProvider(ConfigService)
    .useValue(
      new ConfigService({
        AUTH_ENABLED: true,
        PERSISTENCE_ENABLED: false,
        NODE_ENV: "test",
        JWT_ACCESS_SECRET: randomBytes(64).toString("base64"),
        CORS_ORIGINS: [],
      }),
    )
    .compile();
  const app = module.createNestApplication({ logger: false });
  configureApp(app);
  await app.listen(0, "127.0.0.1");
  const base = (await app.getUrl()) + "/api/";
  const call = (path: string, init: { access?: string; post?: unknown } = {}) =>
    fetch(base + path, {
      method: init.post === undefined ? "GET" : "POST",
      headers: {
        "Content-Type": "application/json",
        ...(init.access ? { Authorization: "Bearer " + init.access } : {}),
      },
      ...(init.post === undefined ? {} : { body: JSON.stringify(init.post) }),
    });
  async function login(email: string) {
    assert.equal(
      (await call("auth/register", { post: account(email) })).status,
      202,
    );
    const res = await call("auth/login", {
      post: { email, password: account(email).password },
    });
    assert.equal(res.status, 200);
    return (await res.json()) as AuthTokens;
  }
  function grant(tokens: AuthTokens) {
    admin.grants.set(tokens.user.id, {
      id: tokens.user.id,
      displayName: tokens.user.displayName,
      email: tokens.user.email,
      grantedAt: new Date().toISOString(),
    });
  }
  return { app, call, login, grant, admin };
}
test("admin routes require a session and an active grant; client/provider profiles never imply it", async () => {
  const f = await fixture();
  try {
    for (const path of ["admin/me", "admin/audit"])
      assert.equal((await f.call(path)).status, 401);
    assert.equal((await f.call("admin/session", { post: {} })).status, 401);
    const user = await f.login("cliente@example.test");
    assert.deepEqual(user.user.profiles, { client: true, provider: true });
    for (const res of [
      await f.call("admin/me", { access: user.accessToken }),
      await f.call("admin/audit", { access: user.accessToken }),
      await f.call("admin/session", { access: user.accessToken, post: {} }),
    ]) {
      assert.equal(res.status, 403);
      assert.equal(
        ((await res.json()) as { code: string }).code,
        "ADMIN_REQUIRED",
      );
    }
    assert.equal(f.admin.entries.length, 0);
    // Admin status is never part of the public user projection.
    f.grant(user);
    const me = await f.call("auth/me", { access: user.accessToken });
    assert.equal(JSON.stringify(await me.json()).includes("grantedAt"), false);
  } finally {
    await f.app.close();
  }
});
test("opening the panel is audited, the audit trail is read-only and paginated, revocation is immediate", async () => {
  const f = await fixture();
  try {
    const admin = await f.login("admin@example.test");
    f.grant(admin);
    const session = await f.call("admin/session", {
      access: admin.accessToken,
      post: {},
    });
    assert.equal(session.status, 200);
    assert.equal(session.headers.get("cache-control"), "no-store");
    const profile = (await session.json()) as AdminProfile;
    assert.equal(profile.email, "admin@example.test");
    assert.equal(f.admin.entries.length, 1);
    assert.equal(f.admin.entries[0].action, "ADMIN_ACCESS");
    assert.equal(f.admin.entries[0].actorId, admin.user.id);
    await f.call("admin/session", { access: admin.accessToken, post: {} });
    const page = await f.call("admin/audit?page=1&pageSize=1", {
      access: admin.accessToken,
    });
    assert.equal(page.status, 200);
    const body = (await page.json()) as AdminAuditPage;
    assert.equal(body.total, 2);
    assert.equal(body.items.length, 1);
    assert.equal(body.items[0].actorName, admin.user.displayName);
    assert.equal("actorId" in body.items[0], false);
    for (const query of ["pageSize=101", "page=0", "page=abc", "extra=1"])
      assert.equal(
        (await f.call("admin/audit?" + query, { access: admin.accessToken }))
          .status,
        400,
        query,
      );
    // No route edits or deletes audit rows.
    for (const method of ["PUT", "PATCH", "DELETE"]) {
      const res = await fetch((await f.app.getUrl()) + "/api/admin/audit", {
        method,
        headers: { Authorization: "Bearer " + admin.accessToken },
      });
      assert.equal(res.status, 404, method);
    }
    f.admin.grants.clear();
    assert.equal(
      (await f.call("admin/me", { access: admin.accessToken })).status,
      403,
    );
  } finally {
    await f.app.close();
  }
});
test("database failures surface as 503 without details", async () => {
  const f = await fixture();
  try {
    const admin = await f.login("admin@example.test");
    f.grant(admin);
    f.admin.fail = true;
    const res = await f.call("admin/me", { access: admin.accessToken });
    assert.equal(res.status, 503);
    assert.equal(JSON.stringify(await res.json()).includes("offline"), false);
  } finally {
    await f.app.close();
  }
});

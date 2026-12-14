import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { Test } from "@nestjs/testing";
import { ConfigService } from "@nestjs/config";
import type {
  AdminAuditPage,
  AdminCategory,
  AdminMetrics,
  AdminProviderDetail,
  AdminProvidersPage,
  AuthTokens,
  ProviderWorkspace,
} from "@omini/shared";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/configure-app";
import { AuthRepository } from "../src/auth/auth.repository";
import { AuthRateGuard } from "../src/auth/auth-rate.guard";
import { AdminRepository } from "../src/admin/admin.repository";
import { AdminRateGuard } from "../src/admin/admin-rate.guard";
import { MarketplaceRepository } from "../src/marketplace/marketplace.repository";
import { CatalogModerationRepository } from "../src/catalog-moderation/catalog-moderation.repository";
import { MemoryAuthRepository } from "./support/memory-auth.repository";
import { MemoryAdminRepository } from "./support/memory-admin.repository";
import { MemoryMarketplaceRepository } from "./support/memory-marketplace.repository";
import { MemoryCatalogModerationRepository } from "./support/memory-catalog-moderation.repository";
const pass = { canActivate: () => true };
const PASSWORD = "uma senha de teste segura";
const NOTE = "Perfil com anúncio enganoso confirmado pela equipe.";
async function fixture() {
  const auth = new MemoryAuthRepository(),
    admin = new MemoryAdminRepository(),
    catalog = new MemoryMarketplaceRepository(auth),
    moderation = new MemoryCatalogModerationRepository(auth, admin, catalog);
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(AuthRepository)
    .useValue(auth)
    .overrideProvider(AdminRepository)
    .useValue(admin)
    .overrideProvider(MarketplaceRepository)
    .useValue(catalog)
    .overrideProvider(CatalogModerationRepository)
    .useValue(moderation)
    .overrideProvider(AuthRateGuard)
    .useValue(pass)
    .overrideProvider(AdminRateGuard)
    .useValue(pass)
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
  const call = (
    path: string,
    method = "GET",
    body?: unknown,
    who?: AuthTokens,
  ) =>
    fetch(base + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(who ? { Authorization: `Bearer ${who.accessToken}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  let seq = 0;
  async function login(profiles: ("client" | "provider")[] = ["client"]) {
    const email = `catalog${seq++}@example.test`;
    await call("auth/register", "POST", {
      contact: {
        phone: "+5548998765432",
        hasWhatsapp: true,
        shareContact: true,
      },
      displayName: `Pessoa ${seq}`,
      email,
      password: PASSWORD,
      profiles,
    });
    const res = await call("auth/login", "POST", { email, password: PASSWORD });
    assert.equal(res.status, 200);
    return (await res.json()) as AuthTokens;
  }
  const provider = await login(["client", "provider"]),
    other = await login(),
    moderator = await login(["client", "provider"]);
  admin.grants.set(moderator.user.id, {
    id: moderator.user.id,
    displayName: moderator.user.displayName,
    email: moderator.user.email,
    grantedAt: new Date().toISOString(),
  });
  const workspace = await catalog.own(provider.user.id);
  await catalog.updateProfile(provider.user.id, {
    professionalName: "Elétrica Exemplo",
  });
  const service = await catalog.createService(provider.user.id, {
    categoryId: catalog.categoryRows[0].id,
    title: "Instalação de tomadas",
  });
  const ownWorkspace = await catalog.own(moderator.user.id);
  return {
    app,
    call,
    admin,
    catalog,
    moderation,
    provider,
    other,
    moderator,
    workspace,
    service,
    ownWorkspace,
  };
}

test("catalog moderation is admin-only and validates input", async () => {
  const f = await fixture();
  try {
    assert.equal((await f.call("admin/providers")).status, 401);
    assert.equal(
      (await f.call("admin/providers", "GET", undefined, f.other)).status,
      403,
    );
    assert.equal(
      (await f.call("admin/metrics", "GET", undefined, f.provider)).status,
      403,
    );
    assert.equal(
      (
        await f.call(
          `admin/providers/${f.workspace.id}/hide`,
          "POST",
          { note: NOTE },
          f.other,
        )
      ).status,
      403,
    );
    const short = await f.call(
      `admin/providers/${f.workspace.id}/hide`,
      "POST",
      { note: "curto" },
      f.moderator,
    );
    assert.equal(short.status, 400);
    assert.deepEqual(((await short.json()) as { fields: string[] }).fields, [
      "note",
    ]);
    assert.equal(
      (
        await f.call(
          "admin/providers/nao-e-id/hide",
          "POST",
          { note: NOTE },
          f.moderator,
        )
      ).status,
      400,
    );
    assert.equal(
      (await f.call("admin/providers?q=a", "GET", undefined, f.moderator))
        .status,
      400,
    );
    assert.equal(
      (
        await f.call(
          `admin/providers/${randomUUID()}`,
          "GET",
          undefined,
          f.moderator,
        )
      ).status,
      404,
    );
    assert.equal(f.moderation.hides.length, 0);
  } finally {
    await f.app.close();
  }
});

test("hiding and lifting a provider and a service keeps history and audit", async () => {
  const f = await fixture();
  try {
    const list = await f.call(
      "admin/providers?q=el%C3%A9trica",
      "GET",
      undefined,
      f.moderator,
    );
    assert.equal(list.status, 200);
    const page = (await list.json()) as AdminProvidersPage;
    assert.deepEqual(
      page.items.map((p) => p.professionalName),
      ["Elétrica Exemplo"],
    );
    assert.equal(page.items[0].hidden, null);

    const hide = await f.call(
      `admin/providers/${f.workspace.id}/hide`,
      "POST",
      { note: NOTE },
      f.moderator,
    );
    assert.equal(hide.status, 201);
    assert.deepEqual(f.moderation.listed(f.workspace.id), []);
    const again = await f.call(
      `admin/providers/${f.workspace.id}/hide`,
      "POST",
      { note: NOTE },
      f.moderator,
    );
    assert.equal(again.status, 409);
    assert.equal(
      ((await again.json()) as { code: string }).code,
      "ALREADY_HIDDEN",
    );

    const hideService = await f.call(
      `admin/services/${f.service.id}/hide`,
      "POST",
      { note: NOTE },
      f.moderator,
    );
    assert.equal(hideService.status, 201);

    // The provider sees that both are hidden, with the date and never the reason.
    const mine = await f.call("provider/me", "GET", undefined, f.provider);
    assert.equal(mine.status, 200);
    const mineText = await mine.text();
    assert.equal(mineText.includes(NOTE), false);
    const own = JSON.parse(mineText) as ProviderWorkspace;
    assert.equal(typeof own.hiddenByModerationAt, "string");
    assert.equal(typeof own.services[0].hiddenByModerationAt, "string");

    const detailRes = await f.call(
      `admin/providers/${f.workspace.id}`,
      "GET",
      undefined,
      f.moderator,
    );
    assert.equal(detailRes.status, 200);
    const detail = (await detailRes.json()) as AdminProviderDetail;
    assert.ok(detail.hidden);
    assert.equal(
      detail.services[0].hidden?.serviceTitle,
      "Instalação de tomadas",
    );
    assert.equal(detail.history.length, 2);

    const lift = await f.call(
      `admin/catalog-hides/${detail.hidden!.id}/lift`,
      "POST",
      { note: NOTE },
      f.moderator,
    );
    assert.equal(lift.status, 200);
    assert.deepEqual(await lift.json(), { providerId: f.workspace.id });
    // The service hide is separate: the provider is back, that service is not.
    assert.deepEqual(f.moderation.listed(f.workspace.id), []);
    const liftService = await f.call(
      `admin/catalog-hides/${detail.services[0].hidden!.id}/lift`,
      "POST",
      { note: NOTE },
      f.moderator,
    );
    assert.equal(liftService.status, 200);
    assert.deepEqual(
      f.moderation.listed(f.workspace.id).map((s) => s.id),
      [f.service.id],
    );
    const back = (await (
      await f.call("provider/me", "GET", undefined, f.provider)
    ).json()) as ProviderWorkspace;
    assert.equal(back.hiddenByModerationAt, null);
    assert.equal(back.services[0].hiddenByModerationAt, null);
    const twice = await f.call(
      `admin/catalog-hides/${detail.hidden!.id}/lift`,
      "POST",
      { note: NOTE },
      f.moderator,
    );
    assert.equal(twice.status, 409);
    assert.equal(
      ((await twice.json()) as { code: string }).code,
      "HIDE_LIFTED",
    );
    assert.equal(
      (
        await f.call(
          `admin/catalog-hides/${randomUUID()}/lift`,
          "POST",
          { note: NOTE },
          f.moderator,
        )
      ).status,
      404,
    );

    const audit = (await (
      await f.call("admin/audit", "GET", undefined, f.moderator)
    ).json()) as AdminAuditPage;
    assert.deepEqual(audit.items.map((e) => e.action).reverse(), [
      "PROVIDER_HIDDEN",
      "SERVICE_HIDDEN",
      "PROVIDER_VIEWED",
      "CATALOG_HIDE_LIFTED",
      "CATALOG_HIDE_LIFTED",
    ]);
    assert.equal(audit.items.at(-1)!.reason, NOTE);
  } finally {
    await f.app.close();
  }
});

test("an administrator never moderates their own provider profile", async () => {
  const f = await fixture();
  try {
    const res = await f.call(
      `admin/providers/${f.ownWorkspace.id}/hide`,
      "POST",
      { note: NOTE },
      f.moderator,
    );
    assert.equal(res.status, 403);
    assert.equal(
      ((await res.json()) as { code: string }).code,
      "SELF_MODERATION",
    );
    assert.equal(f.moderation.hides.length, 0);
  } finally {
    await f.app.close();
  }
});

test("categories switch on and off with a reason; indicators are counts only", async () => {
  const f = await fixture();
  try {
    const list = (await (
      await f.call("admin/categories", "GET", undefined, f.moderator)
    ).json()) as AdminCategory[];
    assert.equal(list.length, 2);
    assert.equal(list[0].activeServices, 1);
    const id = list[0].id;
    const off = await f.call(
      `admin/categories/${id}/status`,
      "POST",
      { active: false, note: NOTE },
      f.moderator,
    );
    assert.equal(off.status, 200);
    assert.deepEqual(await off.json(), { categoryId: id, isActive: false });
    const publicList = await f.catalog.categories();
    assert.ok(!publicList.some((c) => c.id === id));
    const same = await f.call(
      `admin/categories/${id}/status`,
      "POST",
      { active: false, note: NOTE },
      f.moderator,
    );
    assert.equal(same.status, 409);
    assert.equal(
      ((await same.json()) as { code: string }).code,
      "CATEGORY_UNCHANGED",
    );
    assert.equal(
      (
        await f.call(
          `admin/categories/${id}/status`,
          "POST",
          { active: "sim", note: NOTE },
          f.moderator,
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await f.call(
          `admin/categories/${id}/status`,
          "POST",
          { active: true, note: NOTE },
          f.moderator,
        )
      ).status,
      200,
    );

    const metricsRes = await f.call(
      "admin/metrics",
      "GET",
      undefined,
      f.moderator,
    );
    assert.equal(metricsRes.status, 200);
    const metrics = (await metricsRes.json()) as AdminMetrics;
    assert.equal(metrics.accounts.total, 3);
    assert.equal(metrics.providers.total, 2);
    assert.equal(metrics.categories.inactive, 0);
    // Counts only: nothing identifies a person.
    assert.doesNotMatch(JSON.stringify(metrics), /@|Pessoa|Elétrica/);

    f.moderation.fail = true;
    const down = await f.call("admin/metrics", "GET", undefined, f.moderator);
    assert.equal(down.status, 503);
    assert.equal(
      ((await down.json()) as { code: string }).code,
      "ADMIN_UNAVAILABLE",
    );
  } finally {
    await f.app.close();
  }
});

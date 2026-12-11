import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { Test } from "@nestjs/testing";
import { ConfigService } from "@nestjs/config";
import type {
  AuthTokens,
  BlockView,
  ProviderPage,
  ReportView,
  ReportsPage,
  ServiceRequestDetail,
} from "@omini/shared";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/configure-app";
import { AuthRepository } from "../src/auth/auth.repository";
import { MarketplaceRepository } from "../src/marketplace/marketplace.repository";
import { RequestsRepository } from "../src/requests/requests.repository";
import { RequestsRateGuard } from "../src/requests/requests-rate.guard";
import { ModerationRepository } from "../src/moderation/moderation.repository";
import { ModerationRateGuard } from "../src/moderation/moderation-rate.guard";
import { MemoryAuthRepository } from "./support/memory-auth.repository";
import { MemoryMarketplaceRepository } from "./support/memory-marketplace.repository";
import { MemoryRequestsRepository } from "./support/memory-requests.repository";
import { MemoryModerationRepository } from "./support/memory-moderation.repository";
const pass = { canActivate: () => true };
async function fixture() {
  const auth = new MemoryAuthRepository(),
    catalog = new MemoryMarketplaceRepository(auth),
    requests = new MemoryRequestsRepository(auth, catalog),
    moderation = new MemoryModerationRepository(catalog, requests);
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(AuthRepository)
    .useValue(auth)
    .overrideProvider(MarketplaceRepository)
    .useValue(catalog)
    .overrideProvider(RequestsRepository)
    .useValue(requests)
    .overrideProvider(ModerationRepository)
    .useValue(moderation)
    .overrideProvider(RequestsRateGuard)
    .useValue(pass)
    .overrideProvider(ModerationRateGuard)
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
    const email = `moderation${seq++}@example.test`;
    await call("auth/register", "POST", {
      contact: {
        phone: "+5548998765432",
        hasWhatsapp: true,
        shareContact: true,
      },
      displayName: `Pessoa ${seq}`,
      email,
      password: "uma senha de teste segura",
      profiles,
    });
    const res = await call("auth/login", "POST", {
      email,
      password: "uma senha de teste segura",
    });
    assert.equal(res.status, 200);
    return (await res.json()) as AuthTokens;
  }
  const provider = await login(["client", "provider"]),
    client = await login(),
    stranger = await login();
  const workspace = await catalog.own(provider.user.id);
  await catalog.updateProfile(provider.user.id, {
    professionalName: "Elétrica Exemplo",
  });
  const service = await catalog.createService(provider.user.id, {
    categoryId: catalog.categoryRows[0].id,
    title: "Instalação de tomadas",
  });
  await catalog.createArea(provider.user.id, {
    city: "Araranguá",
    state: "SC",
  });
  const newRequest = (who = client) =>
    call(
      "requests",
      "POST",
      {
        providerId: workspace.id,
        providerServiceId: service.id,
        description: "Preciso instalar duas tomadas.",
        city: "Araranguá",
        state: "SC",
        idempotencyKey: randomUUID(),
      },
      who,
    );
  async function request() {
    const res = await newRequest();
    assert.equal(res.status, 201);
    return (await res.json()) as ServiceRequestDetail;
  }
  const report = (body: unknown, who: AuthTokens) =>
    call("reports", "POST", body, who);
  return {
    app,
    call,
    login,
    provider,
    client,
    stranger,
    workspace,
    requests,
    moderation,
    newRequest,
    request,
    report,
  };
}
test("reports: provider profile by anyone signed in, never self, one open per target, reporter sees status only", async () => {
  const f = await fixture();
  try {
    const target = {
      targetType: "PROVIDER",
      targetId: f.workspace.id,
      reason: "OFFENSIVE_CONTENT",
      details: "  Texto ofensivo no Sobre.  ",
    };
    assert.equal((await f.call("reports", "POST", target)).status, 401);
    const created = await f.report(target, f.stranger);
    assert.equal(created.status, 201);
    const view = (await created.json()) as ReportView;
    assert.equal(view.status, "OPEN");
    assert.equal(view.targetName, "Elétrica Exemplo");
    assert.equal(f.moderation.reports[0].details, "Texto ofensivo no Sobre.");
    assert.equal(f.moderation.reports[0].subjectUserId, f.provider.user.id);
    // Nothing about the reporter or the subject account leaks back.
    assert.equal(JSON.stringify(view).includes(f.provider.user.id), false);
    const again = await f.report(target, f.stranger);
    assert.equal(again.status, 409);
    assert.equal(
      ((await again.json()) as { code: string }).code,
      "REPORT_ALREADY_OPEN",
    );
    assert.equal((await f.report(target, f.provider)).status, 400);
    const mine = (await (
      await f.call("reports/mine", "GET", undefined, f.stranger)
    ).json()) as ReportsPage;
    assert.equal(mine.total, 1);
    assert.deepEqual(Object.keys(mine.items[0]).sort(), [
      "createdAt",
      "id",
      "reason",
      "resolvedAt",
      "status",
      "targetName",
      "targetType",
    ]);
    const others = (await (
      await f.call("reports/mine", "GET", undefined, f.provider)
    ).json()) as ReportsPage;
    assert.equal(others.total, 0);
  } finally {
    await f.app.close();
  }
});
test("reports validate reason per target, details, unknown targets and the daily limit", async () => {
  const f = await fixture();
  try {
    for (const body of [
      {
        targetType: "PROVIDER",
        targetId: f.workspace.id,
        reason: "SERVICE_NOT_PROVIDED",
      },
      {
        targetType: "PROVIDER",
        targetId: f.workspace.id,
        reason: "REVIEW_DISPUTE",
        details: "x".repeat(30),
      },
      {
        targetType: "PROVIDER",
        targetId: f.workspace.id,
        reason: "OTHER",
        details: "curto",
      },
      {
        targetType: "PROVIDER",
        targetId: f.workspace.id,
        reason: "FRAUD",
        details: "x".repeat(1001),
      },
      { targetType: "PROVIDER", targetId: "nao-e-id", reason: "FRAUD" },
      {
        targetType: "PROVIDER",
        targetId: f.workspace.id,
        reason: "FRAUD",
        userId: f.client.user.id,
      },
      { targetType: "ADMIN", targetId: f.workspace.id, reason: "FRAUD" },
    ])
      assert.equal(
        (await f.report(body, f.stranger)).status,
        400,
        JSON.stringify(body).slice(0, 80),
      );
    const missing = await f.report(
      { targetType: "PROVIDER", targetId: randomUUID(), reason: "FRAUD" },
      f.stranger,
    );
    assert.equal(missing.status, 404);
    for (let i = 0; i < 10; i++)
      f.moderation.reports.push({
        ...f.moderation.reports[0],
        id: randomUUID(),
        reporterId: f.client.user.id,
        targetId: randomUUID(),
        status: "DISMISSED",
        createdAt: new Date().toISOString(),
      } as never);
    const limited = await f.report(
      { targetType: "PROVIDER", targetId: f.workspace.id, reason: "FRAUD" },
      f.client,
    );
    assert.equal(limited.status, 429);
    assert.equal(
      ((await limited.json()) as { code: string }).code,
      "REPORT_LIMIT",
    );
  } finally {
    await f.app.close();
  }
});
test("request reports: only participants, counterpart is the subject, no direct review disputes", async () => {
  const f = await fixture();
  try {
    const row = await f.request();
    const user = {
      targetType: "REQUEST_USER",
      targetId: row.id,
      reason: "HARASSMENT",
    };
    const outsider = await f.report(user, f.stranger);
    assert.equal(outsider.status, 404);
    // Same answer as a request that does not exist: existence is never confirmed.
    const ghost = await f.report(
      { ...user, targetId: randomUUID() },
      f.stranger,
    );
    const body = async (res: Response) => {
      const { timestamp: _ignored, ...rest } = (await res.json()) as Record<
        string,
        unknown
      >;
      void _ignored;
      return rest;
    };
    assert.deepEqual(await body(outsider), await body(ghost));
    const byProvider = await f.report(user, f.provider);
    assert.equal(byProvider.status, 201);
    assert.equal(f.moderation.reports.at(-1)!.subjectUserId, f.client.user.id);
    assert.equal(
      (await f.report({ ...user, reason: "SERVICE_NOT_PROVIDED" }, f.provider))
        .status,
      400,
    );
    assert.equal(
      (await f.report({ ...user, reason: "SERVICE_NOT_PROVIDED" }, f.client))
        .status,
      201,
    );
    assert.equal(
      f.moderation.reports.at(-1)!.subjectUserId,
      f.provider.user.id,
    );
    // The rated person never sees the rating, so there is nothing to dispute
    // directly: reporting the request is the way (B4 handles the rating).
    f.requests.rows.get(row.id)!.status = "COMPLETED";
    const before = f.moderation.reports.length;
    const dispute = await f.report(
      {
        targetType: "REQUEST_REVIEW",
        targetId: row.id,
        reason: "REVIEW_DISPUTE",
        details: "A avaliação recebida não corresponde ao serviço.",
      },
      f.client,
    );
    assert.equal(dispute.status, 400);
    assert.equal(f.moderation.reports.length, before);
  } finally {
    await f.app.close();
  }
});
test("blocks hide the provider from search both ways, stop new requests, keep open ones and are reversible", async () => {
  const f = await fixture();
  try {
    const open = await f.request();
    const search = async (who?: AuthTokens) =>
      (await (
        await f.call(
          "catalog/providers?city=Araranguá&state=SC",
          "GET",
          undefined,
          who,
        )
      ).json()) as ProviderPage;
    assert.equal((await search(f.client)).total, 1);
    const created = await f.call(
      "blocks",
      "POST",
      { providerId: f.workspace.id },
      f.client,
    );
    assert.equal(created.status, 200);
    const block = (await created.json()) as BlockView;
    assert.equal(block.name, "Elétrica Exemplo");
    const repeat = (await (
      await f.call("blocks", "POST", { providerId: f.workspace.id }, f.client)
    ).json()) as BlockView;
    assert.equal(repeat.id, block.id);
    assert.equal((await search(f.client)).total, 0);
    assert.equal(
      (
        await f.call(
          `catalog/providers/${f.workspace.id}`,
          "GET",
          undefined,
          f.client,
        )
      ).status,
      404,
    );
    // Anonymous and other accounts still see the provider; an expired token is anonymous.
    assert.equal((await search()).total, 1);
    assert.equal((await search(f.stranger)).total, 1);
    assert.equal(
      (await search({ ...f.client, accessToken: "token.invalido.x" })).total,
      1,
    );
    const denied = await f.newRequest();
    assert.equal(denied.status, 403);
    assert.equal(
      ((await denied.json()) as { code: string }).code,
      "PROVIDER_UNAVAILABLE",
    );
    // The open request keeps its normal flow.
    const accept = await f.call(
      `requests/${open.id}/accept`,
      "POST",
      { version: open.version, idempotencyKey: randomUUID() },
      f.provider,
    );
    assert.equal(accept.status, 200);
    const list = (await (
      await f.call("blocks", "GET", undefined, f.client)
    ).json()) as BlockView[];
    assert.deepEqual(
      list.map((b) => b.id),
      [block.id],
    );
    assert.equal(
      (await f.call(`blocks/${block.id}`, "DELETE", undefined, f.stranger))
        .status,
      404,
    );
    assert.equal(
      (await f.call(`blocks/${block.id}`, "DELETE", undefined, f.client))
        .status,
      204,
    );
    assert.equal(f.moderation.blocks[0].removedAt !== null, true);
    assert.equal((await search(f.client)).total, 1);
    assert.equal((await f.newRequest()).status, 201);
  } finally {
    await f.app.close();
  }
});
test("a provider blocking a client from a request hides itself from that client, never self-blocks", async () => {
  const f = await fixture();
  try {
    const row = await f.request();
    assert.equal(
      (await f.call("blocks", "POST", { requestId: row.id }, f.stranger))
        .status,
      404,
    );
    const res = await f.call(
      "blocks",
      "POST",
      { requestId: row.id },
      f.provider,
    );
    assert.equal(res.status, 200);
    assert.equal(
      ((await res.json()) as BlockView).name,
      row.clientNameSnapshot,
    );
    const page = (await (
      await f.call("catalog/providers", "GET", undefined, f.client)
    ).json()) as ProviderPage;
    assert.equal(page.total, 0);
    assert.equal((await f.newRequest()).status, 403);
    assert.equal(
      (
        await f.call(
          "blocks",
          "POST",
          { providerId: f.workspace.id },
          f.provider,
        )
      ).status,
      400,
    );
    for (const body of [
      {},
      { providerId: f.workspace.id, requestId: row.id },
      { userId: f.client.user.id },
    ])
      assert.equal(
        (await f.call("blocks", "POST", body, f.provider)).status,
        400,
      );
  } finally {
    await f.app.close();
  }
});
test("moderation storage failures are 503 without details", async () => {
  const f = await fixture();
  try {
    f.moderation.fail = true;
    const res = await f.call("blocks", "GET", undefined, f.client);
    assert.equal(res.status, 503);
    assert.equal(JSON.stringify(await res.json()).includes("offline"), false);
  } finally {
    await f.app.close();
  }
});

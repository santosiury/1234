import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { Test } from "@nestjs/testing";
import { ConfigService } from "@nestjs/config";
import type {
  AccountNotice,
  AdminAppealsPage,
  AdminReportCase,
  AdminReportsPage,
  AdminUserSummary,
  AuthTokens,
  ServiceRequestDetail,
  SuspensionNotice,
} from "@omini/shared";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/configure-app";
import { AuthRepository } from "../src/auth/auth.repository";
import { AuthRateGuard } from "../src/auth/auth-rate.guard";
import { AdminRepository } from "../src/admin/admin.repository";
import { AdminRateGuard } from "../src/admin/admin-rate.guard";
import { MarketplaceRepository } from "../src/marketplace/marketplace.repository";
import { RequestsRepository } from "../src/requests/requests.repository";
import { RequestsRateGuard } from "../src/requests/requests-rate.guard";
import { ModerationRepository } from "../src/moderation/moderation.repository";
import { ModerationRateGuard } from "../src/moderation/moderation-rate.guard";
import { AdminModerationRepository } from "../src/moderation/admin-moderation.repository";
import { SanctionsRepository } from "../src/sanctions/sanctions.repository";
import { MemoryAuthRepository } from "./support/memory-auth.repository";
import { MemoryAdminRepository } from "./support/memory-admin.repository";
import { MemoryMarketplaceRepository } from "./support/memory-marketplace.repository";
import { MemoryRequestsRepository } from "./support/memory-requests.repository";
import { MemoryModerationRepository } from "./support/memory-moderation.repository";
import {
  MemoryAdminModerationRepository,
  MemorySanctionsRepository,
  MemorySanctionsStore,
} from "./support/memory-sanctions.repository";
const pass = { canActivate: () => true };
const PASSWORD = "uma senha de teste segura";
const NOTE = "Conduta confirmada pelo histórico do atendimento.";
async function fixture() {
  const auth = new MemoryAuthRepository(),
    admin = new MemoryAdminRepository(),
    catalog = new MemoryMarketplaceRepository(auth),
    requests = new MemoryRequestsRepository(auth, catalog),
    moderation = new MemoryModerationRepository(catalog, requests),
    store = new MemorySanctionsStore(
      auth,
      admin,
      moderation,
      catalog,
      requests,
    );
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(AuthRepository)
    .useValue(auth)
    .overrideProvider(AdminRepository)
    .useValue(admin)
    .overrideProvider(MarketplaceRepository)
    .useValue(catalog)
    .overrideProvider(RequestsRepository)
    .useValue(requests)
    .overrideProvider(ModerationRepository)
    .useValue(moderation)
    .overrideProvider(SanctionsRepository)
    .useValue(new MemorySanctionsRepository(store))
    .overrideProvider(AdminModerationRepository)
    .useValue(new MemoryAdminModerationRepository(store))
    .overrideProvider(AuthRateGuard)
    .useValue(pass)
    .overrideProvider(AdminRateGuard)
    .useValue(pass)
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
    who?: AuthTokens | string,
  ) =>
    fetch(base + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(who
          ? {
              Authorization: `Bearer ${typeof who === "string" ? who : who.accessToken}`,
            }
          : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  let seq = 0;
  const emails = new Map<string, string>();
  const signIn = (email: string) =>
    call("auth/login", "POST", { email, password: PASSWORD });
  async function login(profiles: ("client" | "provider")[] = ["client"]) {
    const email = `sanction${seq++}@example.test`;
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
    const res = await signIn(email);
    assert.equal(res.status, 200);
    const tokens = (await res.json()) as AuthTokens;
    emails.set(tokens.user.id, email);
    return tokens;
  }
  const provider = await login(["client", "provider"]),
    client = await login(),
    stranger = await login(),
    moderator = await login();
  admin.grants.set(moderator.user.id, {
    id: moderator.user.id,
    displayName: moderator.user.displayName,
    email: moderator.user.email,
    grantedAt: new Date().toISOString(),
  });
  const workspace = await catalog.own(provider.user.id);
  await catalog.updateProfile(provider.user.id, {
    professionalName: "Elétrica Exemplo",
    bio: "Texto do perfil que será analisado pela moderação.",
  });
  const service = await catalog.createService(provider.user.id, {
    categoryId: catalog.categoryRows[0].id,
    title: "Instalação de tomadas",
  });
  await catalog.createArea(provider.user.id, {
    city: "Araranguá",
    state: "SC",
  });
  async function request() {
    const res = await call(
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
      client,
    );
    assert.equal(res.status, 201);
    return (await res.json()) as ServiceRequestDetail;
  }
  async function report(body: unknown, who: AuthTokens) {
    const res = await call("reports", "POST", body, who);
    assert.equal(res.status, 201);
    return ((await res.json()) as { id: string }).id;
  }
  const loginAgain = (who: AuthTokens) => signIn(emails.get(who.user.id)!);
  return {
    app,
    call,
    provider,
    client,
    stranger,
    moderator,
    workspace,
    catalog,
    admin,
    store,
    request,
    report,
    loginAgain,
  };
}
const body = async <T>(res: Response) => (await res.json()) as T;
test("moderation routes need an active admin grant", async () => {
  const f = await fixture();
  try {
    assert.equal((await f.call("admin/reports")).status, 401);
    const denied = await f.call("admin/reports", "GET", undefined, f.client);
    assert.equal(denied.status, 403);
    assert.equal((await body<{ code: string }>(denied)).code, "ADMIN_REQUIRED");
    assert.equal(
      (await f.call("admin/appeals", "GET", undefined, f.moderator)).status,
      200,
    );
  } finally {
    await f.app.close();
  }
});
test("upheld request report excludes the rating, suspends, ends sessions; appeal lifts it", async () => {
  const f = await fixture();
  try {
    const row = await f.request();
    const reportId = await f.report(
      { targetType: "REQUEST_USER", targetId: row.id, reason: "HARASSMENT" },
      f.client,
    );
    const queue = await body<AdminReportsPage>(
      await f.call("admin/reports?status=OPEN", "GET", undefined, f.moderator),
    );
    assert.deepEqual(
      queue.items.map((i) => [i.id, i.subjectUserId]),
      [[reportId, f.provider.user.id]],
    );
    const seen = await body<AdminReportCase>(
      await f.call(`admin/reports/${reportId}`, "GET", undefined, f.moderator),
    );
    assert.equal(seen.request?.id, row.id);
    assert.equal(seen.request?.excluded, false);
    assert.equal(
      seen.subjectBio,
      "Texto do perfil que será analisado pela moderação.",
    );
    assert.equal(
      (await f.call(`admin/reports/${reportId}/claim`, "POST", {}, f.moderator))
        .status,
      200,
    );
    const decide = (decision: unknown) =>
      f.call(
        `admin/reports/${reportId}/decision`,
        "POST",
        decision,
        f.moderator,
      );
    for (const invalid of [
      { outcome: "DISMISSED", note: NOTE, removeBio: true },
      { outcome: "UPHELD", note: "curto" },
      {
        outcome: "UPHELD",
        note: NOTE,
        sanction: { kind: "SUSPENSION", reason: "HARASSMENT" },
      },
      {
        outcome: "UPHELD",
        note: NOTE,
        sanction: { kind: "WARNING", reason: "HARASSMENT", duration: "D7" },
      },
      {
        outcome: "UPHELD",
        note: NOTE,
        sanction: { kind: "SUSPENSION", reason: "HARASSMENT", duration: "D3" },
      },
    ])
      assert.equal(
        (await decide(invalid)).status,
        400,
        JSON.stringify(invalid),
      );
    const decided = await decide({
      outcome: "UPHELD",
      note: NOTE,
      sanction: { kind: "SUSPENSION", reason: "HARASSMENT", duration: "D7" },
    });
    assert.equal(decided.status, 200);
    assert.deepEqual(await decided.json(), { id: reportId, status: "UPHELD" });
    assert.equal(
      (await decide({ outcome: "DISMISSED", note: NOTE })).status,
      409,
    );
    // The provider's rating of the client in this request stops counting.
    assert.deepEqual(f.store.exclusions, [
      { requestId: row.id, direction: "PROVIDER_TO_CLIENT", reportId },
    ]);
    // Sessions end at once and the profile leaves the catalog.
    assert.equal(
      (await f.call("auth/me", "GET", undefined, f.provider)).status,
      401,
    );
    assert.equal(
      (await f.call(`catalog/providers/${f.workspace.id}`)).status,
      404,
    );
    // The reporter only sees the outcome.
    const mine = await body<{ items: { status: string }[] }>(
      await f.call("reports/mine", "GET", undefined, f.client),
    );
    assert.equal(mine.items[0].status, "UPHELD");
    const blocked = await f.loginAgain(f.provider);
    assert.equal(blocked.status, 403);
    const answer = await body<{ code: string; details: SuspensionNotice }>(
      blocked,
    );
    assert.equal(answer.code, "ACCOUNT_SUSPENDED");
    assert.equal(answer.details.reason, "HARASSMENT");
    assert.equal(answer.details.appeal, null);
    const days =
      (Date.parse(answer.details.endsAt!) -
        Date.parse(answer.details.createdAt)) /
      86400000;
    assert.equal(Math.round(days), 7);
    assert.equal(JSON.stringify(answer).includes(NOTE), false);
    const token = answer.details.appealToken!;
    // The appeal token is not an access token.
    assert.equal(
      (await f.call("auth/me", "GET", undefined, token)).status,
      401,
    );
    const appeal = (message: string, appealToken = token) =>
      f.call("auth/suspension/appeal", "POST", { appealToken, message });
    assert.equal((await appeal("curto")).status, 400);
    const expired = await appeal(
      "Peço a revisão: a conversa foi mal interpretada.",
      token.slice(0, -4) + "AAAA",
    );
    assert.equal(expired.status, 401);
    assert.equal(
      (await body<{ code: string }>(expired)).code,
      "APPEAL_EXPIRED",
    );
    const sent = await appeal(
      "  Peço a revisão: a conversa foi mal interpretada.  ",
    );
    assert.equal(sent.status, 201);
    assert.deepEqual(await sent.json(), { status: "OPEN" });
    const twice = await appeal(
      "Peço a revisão: a conversa foi mal interpretada.",
    );
    assert.equal((await body<{ code: string }>(twice)).code, "APPEAL_EXISTS");
    const again = await body<{ details: SuspensionNotice }>(
      await f.loginAgain(f.provider),
    );
    assert.equal(again.details.appeal?.status, "OPEN");
    assert.equal(again.details.appealToken, null);
    const appeals = await body<AdminAppealsPage>(
      await f.call("admin/appeals?status=OPEN", "GET", undefined, f.moderator),
    );
    assert.equal(appeals.items.length, 1);
    assert.equal(
      appeals.items[0].message,
      "Peço a revisão: a conversa foi mal interpretada.",
    );
    const accepted = await f.call(
      `admin/appeals/${appeals.items[0].id}/decision`,
      "POST",
      { accept: true, note: "Revisão aceita após nova leitura do caso." },
      f.moderator,
    );
    assert.deepEqual(await accepted.json(), {
      id: appeals.items[0].id,
      status: "ACCEPTED",
    });
    assert.equal((await f.loginAgain(f.provider)).status, 200);
    assert.deepEqual(
      f.admin.entries.map((e) => e.action),
      [
        "REPORT_VIEWED",
        "REPORT_CLAIMED",
        "REPORT_DECIDED",
        "REVIEW_EXCLUDED",
        "SANCTION_APPLIED",
        "APPEAL_DECIDED",
        "SANCTION_LIFTED",
      ],
    );
  } finally {
    await f.app.close();
  }
});
test("warnings show once; direct suspensions expire or are lifted; nobody moderates themselves", async () => {
  const f = await fixture();
  try {
    const sanction = (userId: string, input: unknown) =>
      f.call(`admin/users/${userId}/sanctions`, "POST", input, f.moderator);
    assert.equal(
      (
        await sanction(f.client.user.id, {
          kind: "WARNING",
          reason: "TERMS_VIOLATION",
          duration: "D7",
          note: NOTE,
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await sanction(f.client.user.id, {
          kind: "WARNING",
          reason: "TERMS_VIOLATION",
          note: NOTE,
        })
      ).status,
      201,
    );
    // A warning does not stop the account.
    assert.equal(
      (await f.call("auth/me", "GET", undefined, f.client)).status,
      200,
    );
    const notices = await body<AccountNotice[]>(
      await f.call("notices", "GET", undefined, f.client),
    );
    assert.deepEqual(
      notices.map((n) => n.reason),
      ["TERMS_VIOLATION"],
    );
    assert.equal(JSON.stringify(notices).includes(NOTE), false);
    // Only the warned account can acknowledge it, once.
    assert.equal(
      (await f.call(`notices/${notices[0].id}/ack`, "POST", {}, f.stranger))
        .status,
      404,
    );
    assert.equal(
      (await f.call(`notices/${notices[0].id}/ack`, "POST", {}, f.client))
        .status,
      204,
    );
    assert.deepEqual(
      await body(await f.call("notices", "GET", undefined, f.client)),
      [],
    );
    const self = await sanction(f.moderator.user.id, {
      kind: "WARNING",
      reason: "TERMS_VIOLATION",
      note: NOTE,
    });
    assert.equal((await body<{ code: string }>(self)).code, "SELF_MODERATION");
    const suspend = (duration: string) =>
      sanction(f.stranger.user.id, {
        kind: "SUSPENSION",
        reason: "FRAUD",
        duration,
        note: NOTE,
      });
    assert.equal((await suspend("D30")).status, 201);
    assert.equal(
      (await body<{ code: string }>(await suspend("D7"))).code,
      "ALREADY_SUSPENDED",
    );
    assert.equal((await f.loginAgain(f.stranger)).status, 403);
    // An expired suspension is lifted at the next sign-in.
    f.store.sanctions.at(-1)!.endsAt = new Date(Date.now() - 1000);
    assert.equal((await f.loginAgain(f.stranger)).status, 200);
    assert.equal((await suspend("INDEFINITE")).status, 201);
    const indefinite = await body<{ details: SuspensionNotice }>(
      await f.loginAgain(f.stranger),
    );
    assert.equal(indefinite.details.endsAt, null);
    const summary = await body<AdminUserSummary>(
      await f.call(
        `admin/users?email=${encodeURIComponent(f.stranger.user.email.toUpperCase())}`,
        "GET",
        undefined,
        f.moderator,
      ),
    );
    assert.equal(summary.isActive, false);
    assert.deepEqual(
      summary.sanctions.map((s) => [s.kind, s.liftedAt === null]),
      [
        ["SUSPENSION", true],
        ["SUSPENSION", false],
      ],
    );
    const lift = (note: string) =>
      f.call(
        `admin/sanctions/${summary.sanctions[0].id}/lift`,
        "POST",
        { note },
        f.moderator,
      );
    assert.equal((await lift("curto")).status, 400);
    assert.equal((await lift("Engano na identificação da conta.")).status, 200);
    assert.equal((await lift("Engano na identificação da conta.")).status, 409);
    assert.equal((await f.loginAgain(f.stranger)).status, 200);
    assert.equal(
      (
        await f.call(
          `admin/users/${randomUUID()}`,
          "GET",
          undefined,
          f.moderator,
        )
      ).status,
      404,
    );
  } finally {
    await f.app.close();
  }
});
test("removing a provider's text keeps the previous value; nothing to remove is refused", async () => {
  const f = await fixture();
  try {
    const target = {
      targetType: "PROVIDER",
      targetId: f.workspace.id,
      reason: "OFFENSIVE_CONTENT",
    };
    const first = await f.report(target, f.stranger);
    const decided = await f.call(
      `admin/reports/${first}/decision`,
      "POST",
      { outcome: "UPHELD", note: NOTE, removeBio: true },
      f.moderator,
    );
    assert.equal(decided.status, 200);
    assert.equal(f.catalog.profiles.get(f.provider.user.id)!.bio, null);
    assert.deepEqual(f.store.removals, [
      {
        userId: f.provider.user.id,
        previousValue: "Texto do perfil que será analisado pela moderação.",
        reportId: first,
      },
    ]);
    // A provider report never excludes ratings.
    assert.deepEqual(f.store.exclusions, []);
    const second = await f.report(target, f.client);
    const nothing = await f.call(
      `admin/reports/${second}/decision`,
      "POST",
      { outcome: "UPHELD", note: NOTE, removeBio: true },
      f.moderator,
    );
    assert.equal((await body<{ code: string }>(nothing)).code, "NO_BIO");
    // Refused as a whole: the report is still open.
    const still = await body<AdminReportsPage>(
      await f.call("admin/reports?status=OPEN", "GET", undefined, f.moderator),
    );
    assert.deepEqual(
      still.items.map((i) => i.id),
      [second],
    );
    f.store.fail = true;
    const offline = await f.call(
      "admin/reports",
      "GET",
      undefined,
      f.moderator,
    );
    assert.equal(offline.status, 503);
    assert.equal(
      (await body<{ code: string }>(offline)).code,
      "ADMIN_UNAVAILABLE",
    );
  } finally {
    await f.app.close();
  }
});

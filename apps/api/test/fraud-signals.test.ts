import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { Test } from "@nestjs/testing";
import { ConfigService } from "@nestjs/config";
import type {
  AdminAuditPage,
  AdminFraudSignals,
  AuthTokens,
} from "@omini/shared";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/configure-app";
import { AuthRepository } from "../src/auth/auth.repository";
import { AuthRateGuard } from "../src/auth/auth-rate.guard";
import { AdminRepository } from "../src/admin/admin.repository";
import { AdminRateGuard } from "../src/admin/admin-rate.guard";
import {
  computeFraudSignals,
  type SignalAccountRow,
  type SignalInput,
  type SignalReviewRow,
} from "../src/fraud-signals/fraud-signals";
import { FraudSignalsRepository } from "../src/fraud-signals/fraud-signals.repository";
import { MemoryAuthRepository } from "./support/memory-auth.repository";
import { MemoryAdminRepository } from "./support/memory-admin.repository";

const NOW = new Date("2026-12-12T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const ago = (hours: number) => new Date(NOW.getTime() - hours * HOUR);
const person = (name: string, ageHours: number): SignalAccountRow => ({
  id: randomUUID(),
  displayName: name,
  createdAt: ago(ageHours),
  isActive: true,
});
let seq = 0;
const review = (
  author: SignalAccountRow,
  subject: SignalAccountRow,
  hoursAgo: number,
  rating = 5,
): SignalReviewRow => ({
  id: `review-${++seq}`,
  requestId: randomUUID(),
  rating,
  submittedAt: ago(hoursAgo),
  author,
  subject,
});
const empty = (): SignalInput => ({
  now: NOW,
  phones: [],
  reviews: [],
  sharedPhoneReviews: [],
  completions: [],
});

test("same mobile in any format groups accounts and only shows its ending", () => {
  const a = person("Ana", 900),
    b = person("Bia", 100),
    c = person("Caio", 50);
  const result = computeFraudSignals({
    ...empty(),
    phones: [
      { ...a, phone: "(48) 99876-5432" },
      { ...b, phone: "+55 48 99876-5432" },
      { ...c, phone: "48 91111-2222" },
    ],
    sharedPhoneReviews: [review(b, a, 5), review(c, a, 4)],
  });
  assert.equal(result.sharedPhones.length, 1);
  assert.equal(result.sharedPhones[0].phoneEnding, "5432");
  assert.deepEqual(
    result.sharedPhones[0].accounts.map((x) => x.displayName),
    ["Ana", "Bia"],
  );
  // The full number never leaves the API.
  assert.doesNotMatch(JSON.stringify(result), /99876|98765/);
  // Only the review inside the shared group counts; no rating is exposed.
  assert.equal(result.sharedPhoneReviews.length, 1);
  assert.equal(result.sharedPhoneReviews[0].author.displayName, "Bia");
  assert.ok(!("rating" in result.sharedPhoneReviews[0]));
});

test("three completions between the same pair inside 7 days is a signal; spread out is not", () => {
  const client = person("Cliente", 2000),
    provider = person("Prestador", 2000),
    other = person("Outro", 2000);
  const done = (
    c: SignalAccountRow,
    p: SignalAccountRow,
    hoursAgo: number,
  ) => ({
    completedAt: ago(hoursAgo),
    client: c,
    provider: p,
  });
  const result = computeFraudSignals({
    ...empty(),
    completions: [
      done(client, provider, 24 * 20),
      done(client, provider, 24 * 6),
      done(client, provider, 24 * 3),
      done(client, provider, 24),
      // Same people, other direction or other provider: separate pairs.
      done(other, provider, 24 * 20),
      done(other, provider, 24 * 12),
      done(other, provider, 24 * 2),
    ],
  });
  assert.equal(result.frequentPairs.length, 1);
  assert.equal(result.frequentPairs[0].client.displayName, "Cliente");
  assert.equal(result.frequentPairs[0].completed, 3);
  assert.equal(
    result.frequentPairs[0].firstCompletedAt,
    ago(24 * 6).toISOString(),
  );
});

test("reviews by accounts under 24h and max ratings mostly from new accounts are flagged", () => {
  const target = person("Alvo", 5000),
    old1 = person("Antiga 1", 5000),
    old2 = person("Antiga 2", 5000),
    fresh1 = person("Nova 1", 30),
    fresh2 = person("Nova 2", 10),
    honest = person("Honesto", 5000),
    calm = person("Tranquilo", 5000);
  const result = computeFraudSignals({
    ...empty(),
    reviews: [
      review(fresh1, target, 2), // author 28h old at review: not under 24h
      review(fresh2, target, 1), // author 9h old: flagged
      review(old1, target, 3),
      review(old2, target, 4, 4), // not a max rating
      // Another subject: 3 max ratings, only 1 from a new account.
      review(old1, honest, 5),
      review(old2, honest, 6),
      review(fresh1, honest, 7),
      // Two max ratings only: below the minimum.
      review(fresh1, calm, 8),
      review(fresh2, calm, 0.5),
    ],
  });
  assert.deepEqual(
    result.newAccountReviews.map((r) => [
      r.author.displayName,
      r.authorAgeHours,
    ]),
    [
      ["Nova 2", 9],
      ["Nova 2", 9],
      ["Nova 1", 23],
      ["Nova 1", 22],
    ],
  );
  assert.deepEqual(
    result.newAccountRatings.map((r) => [
      r.subject.displayName,
      r.maxRatings,
      r.fromNewAccounts,
    ]),
    [["Alvo", 3, 2]],
  );
  assert.equal(result.windowDays, 30);
});

const PASSWORD = "uma senha de teste segura";
class MemoryFraudSignalsRepository extends FraudSignalsRepository {
  input = empty();
  fail = false;
  loads = 0;
  async load() {
    this.loads++;
    if (this.fail) throw Error("database offline");
    return this.input;
  }
}
async function fixture() {
  const auth = new MemoryAuthRepository(),
    admin = new MemoryAdminRepository(),
    signals = new MemoryFraudSignalsRepository();
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(AuthRepository)
    .useValue(auth)
    .overrideProvider(AdminRepository)
    .useValue(admin)
    .overrideProvider(FraudSignalsRepository)
    .useValue(signals)
    .overrideProvider(AuthRateGuard)
    .useValue({ canActivate: () => true })
    .overrideProvider(AdminRateGuard)
    .useValue({ canActivate: () => true })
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
  const call = (path: string, who?: AuthTokens) =>
    fetch(base + path, {
      headers: who ? { Authorization: `Bearer ${who.accessToken}` } : {},
    });
  async function login(email: string) {
    await fetch(base + "auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contact: {
          phone: "+5548998765432",
          hasWhatsapp: true,
          shareContact: true,
        },
        displayName: "Pessoa",
        email,
        password: PASSWORD,
        profiles: ["client"],
      }),
    });
    const res = await fetch(base + "auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: PASSWORD }),
    });
    return (await res.json()) as AuthTokens;
  }
  const user = await login("pessoa@example.test"),
    moderator = await login("moderacao@example.test");
  admin.grants.set(moderator.user.id, {
    id: moderator.user.id,
    displayName: moderator.user.displayName,
    email: moderator.user.email,
    grantedAt: new Date().toISOString(),
  });
  return { app, call, admin, signals, user, moderator };
}

test("signals are admin-only, audited and never change data", async () => {
  const f = await fixture();
  try {
    assert.equal((await f.call("admin/signals")).status, 401);
    assert.equal((await f.call("admin/signals", f.user)).status, 403);
    assert.equal(f.signals.loads, 0);

    const a = person("Ana", 900),
      b = person("Bia", 100);
    f.signals.input = {
      ...empty(),
      phones: [
        { ...a, phone: "+5548999990000" },
        { ...b, phone: "(48) 99999-0000" },
      ],
    };
    const res = await f.call("admin/signals", f.moderator);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const body = (await res.json()) as AdminFraudSignals;
    assert.equal(body.sharedPhones[0].accounts.length, 2);
    assert.equal(body.sharedPhones[0].phoneEnding, "0000");

    const audit = (await (
      await f.call("admin/audit", f.moderator)
    ).json()) as AdminAuditPage;
    assert.equal(audit.items[0].action, "FRAUD_SIGNALS_VIEWED");
    // Nothing besides the audit row was written: no report, no sanction.
    assert.deepEqual(
      f.admin.entries.map((e) => e.action),
      ["FRAUD_SIGNALS_VIEWED"],
    );

    f.signals.fail = true;
    const down = await f.call("admin/signals", f.moderator);
    assert.equal(down.status, 503);
    assert.equal(
      ((await down.json()) as { code: string }).code,
      "ADMIN_UNAVAILABLE",
    );
  } finally {
    await f.app.close();
  }
});

import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import type { IdentityMessage } from "../src/auth/identity.delivery";
import { Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { IdentityRecoveryQueue } from "../src/auth/identity-recovery.queue";
import { IdentityService } from "../src/auth/identity.service";
import {
  identityFixture,
  passwords,
  registration,
} from "./support/identity-fixture";
import { MemoryRecoveryOutboxRepository } from "./support/memory-recovery.repository";
import { RECOVERY_MESSAGE } from "@omini/shared";
function restart(f: Awaited<ReturnType<typeof identityFixture>>) {
  const queue = new IdentityRecoveryQueue(f.outbox, f.config);
  const service = new IdentityService(
    f.repo,
    f.delivery,
    passwords,
    f.config,
    queue,
  );
  return { queue, service };
}
test("202 requires durable storage for known and unknown emails, without lookup, plaintext or delivery claim", async (t) => {
  const f = await identityFixture();
  await f.queue.onModuleDestroy();
  t.mock.method(f.repo, "account", async () => {
    throw Error("must not lookup before acceptance");
  });
  for (const email of [registration.email, "unknown@example.test"])
    assert.deepEqual(await f.service.requestRecovery(email), {
      message: RECOVERY_MESSAGE,
    });
  assert.equal(f.outbox.rows.size, 2);
  const stored = JSON.stringify([...f.outbox.rows.values()]);
  assert.ok(!stored.includes(registration.email));
  assert.ok(!stored.includes("unknown@example.test"));
  assert.ok(!stored.includes("secretHash"));
  assert.equal(f.delivery.sent.length, 0);
  f.outbox.failWrites = true;
  await assert.rejects(f.service.requestRecovery(registration.email), {
    code: "IDENTITY_UNAVAILABLE",
  });
});
test("worker resumes committed jobs after restart and clears ciphertext only on completion", async () => {
  const f = await identityFixture();
  await f.queue.onModuleDestroy();
  await f.service.requestRecovery(registration.email);
  const row = [...f.outbox.rows.values()][0];
  assert.ok(row.payload);
  const next = restart(f);
  await next.queue.idle();
  assert.equal(f.delivery.sent.length, 1);
  assert.equal(row.completed, true);
  assert.equal(row.payload, null);
  assert.equal(f.delivery.sent[0].deliveryId, row.id);
  await next.queue.onModuleDestroy();
});
test("network retry reuses token/proof, honors backoff and never extends TTL", async () => {
  const f = await identityFixture();
  f.delivery.fail = true;
  await f.service.requestRecovery(registration.email);
  await f.queue.idle();
  const proof = f.repo.rows[0],
    expiry = proof.expiresAt,
    hash = proof.secretHash,
    row = [...f.outbox.rows.values()][0];
  assert.equal(row.attempts, 1);
  assert.equal(row.completed, false);
  assert.equal(proof.deliveryState, "PENDING");
  await f.queue.idle();
  assert.equal(row.attempts, 1);
  f.repo.now += 61000;
  f.delivery.fail = false;
  await f.queue.idle();
  assert.equal(row.attempts, 2);
  assert.equal(f.repo.rows.length, 1);
  assert.equal(proof.expiresAt, expiry);
  assert.equal(proof.secretHash, hash);
  assert.equal(proof.deliveryState, "SENT");
  assert.ok(f.delivery.sent[0].expiresInSeconds! < 900);
  await f.service.reset(
    registration.email,
    f.delivery.sent[0].secret,
    "nova senha de teste segura",
  );
});
test("crash after provider ACK and before database ACK retries the same delivery id and token", async (t) => {
  const f = await identityFixture(),
    original = f.repo.delivered.bind(f.repo);
  let fail = true;
  t.mock.method(f.repo, "delivered", async (id: string, accepted: boolean) => {
    if (fail) {
      fail = false;
      throw Error("private database error");
    }
    await original(id, accepted);
  });
  await f.service.requestRecovery(registration.email);
  await f.queue.idle();
  assert.equal(f.delivery.sent.length, 1);
  assert.equal(f.repo.rows[0].deliveryState, "PENDING");
  await f.queue.onModuleDestroy();
  f.repo.now += 61000;
  const next = restart(f);
  await next.queue.idle();
  assert.equal(f.delivery.sent.length, 2);
  assert.equal(f.delivery.sent[0].secret, f.delivery.sent[1].secret);
  assert.equal(f.delivery.sent[0].deliveryId, f.delivery.sent[1].deliveryId);
  assert.equal(f.repo.rows.length, 1);
  await next.queue.onModuleDestroy();
});
test("multiple workers and abandoned leases cannot complete a newer owner's job", async () => {
  const f = await identityFixture();
  await f.queue.onModuleDestroy();
  await f.service.requestRecovery(registration.email);
  const abandoned = await f.outbox.claim();
  assert.ok(abandoned);
  const a = restart(f),
    b = restart(f);
  await Promise.all([a.queue.idle(), b.queue.idle()]);
  assert.equal(f.delivery.sent.length, 0);
  f.repo.now += 61000;
  await Promise.all([a.queue.idle(), b.queue.idle()]);
  assert.equal(f.delivery.sent.length, 1);
  await f.outbox.finish(abandoned, false);
  assert.equal([...f.outbox.rows.values()][0].completed, true);
  await Promise.all([a.queue.onModuleDestroy(), b.queue.onModuleDestroy()]);
});
test("exhaustion, expiry and ciphertext tampering fail closed without verifying or exposing secrets", async () => {
  const f = await identityFixture();
  f.delivery.fail = true;
  await f.service.requestRecovery(registration.email);
  await f.queue.idle();
  for (let i = 1; i < 5; i++) {
    f.repo.now += i * 60000;
    await f.queue.idle();
  }
  const row = [...f.outbox.rows.values()][0];
  assert.equal(row.attempts, 5);
  assert.equal(row.failed, true);
  assert.equal(row.payload, null);
  assert.equal(f.delivery.sent.length, 0);
  assert.equal((await f.service.status(f.id)).emailVerified, false);
  const outbox = new MemoryRecoveryOutboxRepository(),
    q = new IdentityRecoveryQueue(outbox, f.config);
  let calls = 0;
  q.register(async () => {
    calls++;
  });
  await q.onModuleDestroy();
  await q.enqueue(registration.email);
  const pending = [...outbox.rows.values()][0];
  pending.payload = "invalid";
  const resumed = new IdentityRecoveryQueue(outbox, f.config);
  resumed.register(async () => {
    calls++;
  });
  await resumed.idle();
  assert.equal(calls, 0);
  assert.equal(pending.attempts, 1);
  outbox.now += 900000;
  await resumed.idle();
  assert.equal(pending.failed, true);
  assert.equal(pending.payload, null);
});
test("reset atomically cancels queued and retrying operations for the same recipient", async () => {
  const f = await identityFixture();
  await f.service.requestRecovery(registration.email);
  await f.queue.idle();
  const token = f.delivery.sent[0].secret;
  await f.queue.onModuleDestroy();
  f.repo.now += 61000;
  await f.service.requestRecovery(registration.email);
  assert.equal(
    [...f.outbox.rows.values()].filter((r) => !r.completed && !r.failed).length,
    1,
  );
  await f.service.reset(
    registration.email,
    token,
    "nova senha protegida de teste",
  );
  assert.equal(
    [...f.outbox.rows.values()].filter((r) => !r.completed && !r.failed).length,
    0,
  );
  const next = restart(f);
  await next.queue.idle();
  assert.equal(f.delivery.sent.length, 1);
});
test("disabled identity never polls storage or starts a worker", async () => {
  const outbox = new MemoryRecoveryOutboxRepository();
  let claims = 0;
  outbox.claim = async () => {
    claims++;
    throw Error("must not poll");
  };
  const q = new IdentityRecoveryQueue(
    outbox,
    new ConfigService({ IDENTITY_ENABLED: false }),
  );
  q.register(async () => {});
  q.onApplicationBootstrap();
  assert.equal(claims, 0);
  await q.onModuleDestroy();
});

test("provider and storage failures never log raw tokens, codes, destinations or keys", async (t) => {
  const f = await identityFixture();
  const logs: unknown[] = [];
  t.mock.method(Logger.prototype, "warn", (message: unknown) => {
    logs.push(message);
  });
  let token = "";
  t.mock.method(f.delivery, "send", async (message: IdentityMessage) => {
    token = message.secret;
    throw Error(
      `private ${message.secret} ${message.destination} ${f.config.get("IDENTITY_CHALLENGE_SECRET")}`,
    );
  });
  assert.deepEqual(await f.service.requestRecovery(registration.email), {
    message: RECOVERY_MESSAGE,
  });
  await f.queue.idle();
  assert.ok(logs.length > 0);
  const output = JSON.stringify(logs);
  for (const secret of [
    token,
    registration.email,
    registration.contact.phone,
    f.config.getOrThrow<string>("IDENTITY_CHALLENGE_SECRET"),
    "private",
  ])
    assert.ok(!output.includes(secret));
});

test("a worker storage failure cannot release the concurrency or shutdown guard while its sibling is delivering", async (t) => {
  const f = await identityFixture();
  await f.queue.onModuleDestroy();
  await f.service.requestRecovery(registration.email);
  const q = new IdentityRecoveryQueue(f.outbox, f.config),
    claim = f.outbox.claim.bind(f.outbox);
  let claims = 0,
    begin!: () => void,
    release!: () => void;
  const entered = new Promise<void>((r) => {
      begin = r;
    }),
    gate = new Promise<void>((r) => {
      release = r;
    });
  t.mock.method(f.outbox, "claim", async () => {
    if (++claims === 1) throw Error("private storage failure");
    return claim();
  });
  q.register(async () => {
    begin();
    await gate;
  });
  const running = q.idle();
  await entered;
  assert.equal(q.idle(), running);
  let stopped = false;
  const shutdown = q.onModuleDestroy().then(() => {
    stopped = true;
  });
  await Promise.resolve();
  assert.equal(stopped, false);
  release();
  await Promise.all([shutdown, running]);
  assert.equal(stopped, true);
  assert.equal(claims, 2);
});

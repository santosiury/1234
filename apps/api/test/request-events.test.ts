import { test } from "node:test";
import assert from "node:assert/strict";
import type { MessageEvent } from "@nestjs/common";
import { ApiError } from "../src/api-error";
import {
  MAX_STREAMS_PER_USER,
  RequestEvents,
} from "../src/requests/request-events";

const alice = "AAAAAAAA-0000-4000-8000-000000000001";
const bob = "bbbbbbbb-0000-4000-8000-000000000002";
const carol = "cccccccc-0000-4000-8000-000000000003";

function collect(events: RequestEvents, user: string) {
  const seen: MessageEvent[] = [];
  let done = false;
  const subscription = events.stream(user).subscribe({
    next: (e) => seen.push(e),
    complete: () => {
      done = true;
    },
  });
  return {
    seen,
    types: () => seen.map((e) => e.type),
    done: () => done,
    stop: () => subscription.unsubscribe(),
  };
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("streams start ready and deliver a change only to its participants", () => {
  const events = new RequestEvents();
  const a = collect(events, alice),
    b = collect(events, bob),
    c = collect(events, carol);
  try {
    // Participant ids are matched without regard to case (SQL Server GUIDs).
    events.publish({
      requestId: "r1",
      version: 2,
      participants: [alice.toLowerCase(), bob.toUpperCase()],
    });
    assert.deepEqual(a.types(), ["ready", "request"]);
    assert.deepEqual(b.types(), ["ready", "request"]);
    assert.deepEqual(c.types(), ["ready"]);
    // Only the request reference: never names, contacts or account ids.
    assert.deepEqual(a.seen[1].data, { id: "r1", version: 2 });
  } finally {
    a.stop();
    b.stop();
    c.stop();
  }
});

test("each account has a bounded number of open streams, released on disconnect", () => {
  const events = new RequestEvents();
  const open = Array.from({ length: MAX_STREAMS_PER_USER }, () =>
    collect(events, alice),
  );
  assert.equal(events.connections(alice), MAX_STREAMS_PER_USER);
  assert.throws(
    () => events.stream(alice.toLowerCase()),
    (e) => e instanceof ApiError && e.getStatus() === 429,
  );
  // Another account is unaffected.
  const other = collect(events, bob);
  open[0].stop();
  assert.equal(events.connections(alice), MAX_STREAMS_PER_USER - 1);
  const again = collect(events, alice);
  for (const s of [...open, other, again]) s.stop();
  assert.equal(events.connections(alice), 0);
  assert.equal(events.connections(bob), 0);
});

test("streams send heartbeats, end at their lifetime and on shutdown", async () => {
  const events = new RequestEvents();
  events.heartbeatMs = 15;
  events.lifetimeMs = 80;
  const timed = collect(events, alice);
  await wait(160);
  assert.ok(timed.types().includes("ping"));
  assert.equal(timed.done(), true);
  assert.equal(events.connections(alice), 0);

  events.lifetimeMs = 60_000;
  const open = collect(events, bob);
  assert.equal(open.done(), false);
  events.onModuleDestroy();
  assert.equal(open.done(), true);
  assert.equal(events.connections(bob), 0);
});

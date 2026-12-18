import assert from "node:assert/strict";
import { test } from "node:test";
import { formatRoute, parseRoute } from "../src/route";

const ID = "e8f8c824-8756-4736-b6c8-7b56810df0dd";

test("each screen has its own address and comes back the same", () => {
  for (const view of [
    { tab: "reports" as const },
    { tab: "reports" as const, reportId: ID },
    { tab: "appeals" as const },
    { tab: "users" as const },
    { tab: "users" as const, userId: ID },
    { tab: "audit" as const },
    { tab: "metrics" as const },
    { tab: "providers" as const },
    { tab: "providers" as const, providerId: ID },
    { tab: "categories" as const },
    { tab: "signals" as const },
  ])
    assert.deepEqual(parseRoute(formatRoute(view)), view);
  assert.equal(formatRoute({ tab: "users", userId: ID }), `#/contas/${ID}`);
});

test("unknown or empty addresses open the report queue", () => {
  assert.deepEqual(parseRoute(""), { tab: "reports" });
  assert.deepEqual(parseRoute("#/qualquer-coisa"), { tab: "reports" });
});

test("only record ids are accepted after the tab", () => {
  assert.deepEqual(parseRoute("#/contas/pessoa@example.com"), { tab: "users" });
  assert.deepEqual(parseRoute(`#/auditoria/${ID}`), { tab: "audit" });
  assert.deepEqual(parseRoute(`#/denuncias/${ID.toUpperCase()}`), {
    tab: "reports",
    reportId: ID,
  });
});

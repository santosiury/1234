import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  REQUEST_STATUSES,
  type RequestStatus,
  type ServiceRequestDetail,
} from "@omini/shared";
import { fixture } from "./support/phase25.fixture";

test("completion authorization is based on the real participant and persisted state, for every status", async () => {
  const f = await fixture(false, true);
  try {
    const at = async (status: RequestStatus) => {
      let row = await f.create();
      const actions =
        status === "REJECTED"
          ? (["reject"] as const)
          : status === "CANCELLED"
            ? (["cancel"] as const)
            : (
                [
                  "accept",
                  "start",
                  "propose-completion",
                  "confirm-completion",
                ] as const
              ).slice(
                0,
                [
                  "REQUESTED",
                  "ACCEPTED",
                  "IN_PROGRESS",
                  "AWAITING_CONFIRMATION",
                  "COMPLETED",
                ].indexOf(status),
              );
      for (const action of actions) {
        const who =
          action === "confirm-completion" || action === "cancel"
            ? f.client
            : f.provider;
        const response = await f.act(row, action, who);
        assert.equal(response.status, 200);
        row = (await response.json()) as ServiceRequestDetail;
      }
      assert.equal(row.status, status);
      if (status === "COMPLETED") {
        // Emulate the concrete repository's review window/projection in memory.
        f.protectedReviews.open(row.id);
        Object.assign(f.repo.rows.get(row.id)!, {
          reviewEligible: true,
          protectedReviews: {
            closesAt: f.protectedReviews.windows.get(row.id)!.closesAt,
            authors: [],
          },
        });
      }
      return row;
    };
    const otherProvider = await f.login(["client", "provider"]);
    for (const status of REQUEST_STATUSES) {
      const row = await at(status);
      for (const [side, who] of [
        ["client", f.client],
        ["provider", f.provider],
      ] as const) {
        const detail = (await (
          await f.call(`requests/${row.id}`, "GET", undefined, who)
        ).json()) as ServiceRequestDetail;
        assert.equal(detail.viewer, side);
        assert.equal(
          detail.allowedActions.includes("propose-completion"),
          side === "provider" && status === "IN_PROGRESS",
        );
        assert.equal(
          detail.allowedActions.includes("confirm-completion"),
          side === "client" && status === "AWAITING_CONFIRMATION",
        );
        assert.equal(detail.canReview, status === "COMPLETED");
      }
      const denied = await f.act(row, "propose-completion", f.client);
      assert.equal(denied.status, 403);
      assert.equal((await denied.json()).code, "ACTION_FORBIDDEN");
      assert.equal(
        (await f.act(row, "propose-completion", otherProvider)).status,
        404,
      );
      const proposal = await f.act(row, "propose-completion");
      assert.equal(proposal.status, status === "IN_PROGRESS" ? 200 : 409);
      const updated = (await (
        await f.call(`requests/${row.id}`, "GET", undefined, f.client)
      ).json()) as ServiceRequestDetail;
      assert.equal(
        updated.version,
        row.version + (status === "IN_PROGRESS" ? 1 : 0),
      );
      assert.equal(
        updated.eventTotal,
        row.eventTotal + (status === "IN_PROGRESS" ? 1 : 0),
      );
    }
  } finally {
    await f.app.close();
  }
});

test("proposal replay, stale versions and concurrent client decisions preserve a single completion history", async () => {
  const f = await fixture(false, true);
  try {
    let row = await f.create();
    row = (await (await f.act(row, "accept")).json()) as ServiceRequestDetail;
    row = (await (await f.act(row, "start")).json()) as ServiceRequestDetail;
    const input = { version: row.version, idempotencyKey: randomUUID() };
    const path = `requests/${row.id}/propose-completion`;
    const pair = await Promise.all([
      f.call(path, "POST", input, f.provider),
      f.call(path, "POST", input, f.provider),
    ]);
    assert.deepEqual(
      pair.map((r) => r.status),
      [200, 200],
    );
    const proposed = (await pair[0].json()) as ServiceRequestDetail;
    assert.equal(proposed.status, "AWAITING_CONFIRMATION");
    assert.equal(proposed.completedAt, null);
    assert.equal(proposed.canReview, false);
    assert.equal(proposed.eventTotal, row.eventTotal + 1);
    const stale = await f.call(
      path,
      "POST",
      { ...input, idempotencyKey: randomUUID() },
      f.provider,
    );
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).code, "CONCURRENT_UPDATE");
    const reused = await f.call(
      path,
      "POST",
      { ...input, reason: "payload diferente" },
      f.provider,
    );
    assert.equal(reused.status, 409);
    assert.equal((await reused.json()).code, "IDEMPOTENCY_CONFLICT");
    assert.equal(
      (await f.act(proposed, "confirm-completion", f.provider)).status,
      403,
    );
    assert.equal(
      (await f.act(proposed, "reopen", f.client, { reason: "curto" })).status,
      400,
    );
    const reopened = (await (
      await f.act(proposed, "reopen", f.client, {
        reason: "Ainda falta finalizar uma tomada.",
      })
    ).json()) as ServiceRequestDetail;
    assert.equal(reopened.status, "IN_PROGRESS");
    assert.equal(reopened.completionProposedAt, null);
    assert.equal(reopened.completedAt, null);
    assert.equal(reopened.canReview, false);
    row = (await (
      await f.act(reopened, "propose-completion")
    ).json()) as ServiceRequestDetail;
    const competing = await Promise.all([
      f.act(row, "confirm-completion", f.client),
      f.act(row, "reopen", f.client, {
        reason: "O reparo ainda precisa de ajuste.",
      }),
    ]);
    assert.deepEqual(competing.map((r) => r.status).sort(), [200, 409]);
    if (f.repo.rows.get(row.id)!.status === "COMPLETED") {
      f.protectedReviews.open(row.id);
      Object.assign(f.repo.rows.get(row.id)!, {
        reviewEligible: true,
        protectedReviews: {
          closesAt: f.protectedReviews.windows.get(row.id)!.closesAt,
          authors: [],
        },
      });
    }
    const current = (await (
      await f.call(`requests/${row.id}`, "GET", undefined, f.client)
    ).json()) as ServiceRequestDetail;
    assert.equal(current.version, row.version + 1);
    assert.equal(current.eventTotal, row.eventTotal + 1);
    assert.equal(
      new Set(current.events.map((e) => e.id)).size,
      current.events.length,
    );
    assert.equal(current.canReview, current.status === "COMPLETED");
    assert.equal(current.completedAt !== null, current.status === "COMPLETED");
  } finally {
    await f.app.close();
  }
});

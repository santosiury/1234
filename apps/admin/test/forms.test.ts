import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildDecision,
  buildSanction,
  checkEmail,
  checkNote,
  EMPTY_DECISION,
  EMPTY_SANCTION,
} from "../src/forms";

const NOTE = "Conferido o histórico do atendimento.";

test("notes follow the API rule (trimmed, 20 to 1000)", () => {
  assert.equal(checkNote("   curto   ").ok, false);
  assert.deepEqual(checkNote(`  ${NOTE}  `), { ok: true, value: NOTE });
  assert.equal(checkNote("x".repeat(1001)).ok, false);
});

test("a decision needs an outcome and a note", () => {
  assert.equal(buildDecision(EMPTY_DECISION).ok, false);
  assert.equal(
    buildDecision({ ...EMPTY_DECISION, outcome: "UPHELD", note: "curto" }).ok,
    false,
  );
});

test("dismissed never carries a sanction or bio removal", () => {
  const result = buildDecision({
    ...EMPTY_DECISION,
    outcome: "DISMISSED",
    note: NOTE,
    sanction: "SUSPENSION",
    reason: "FRAUD",
    duration: "D7",
    removeBio: true,
  });
  assert.deepEqual(result, {
    ok: true,
    value: { outcome: "DISMISSED", note: NOTE },
  });
});

test("upheld without sanction is allowed", () => {
  assert.deepEqual(
    buildDecision({ ...EMPTY_DECISION, outcome: "UPHELD", note: NOTE }),
    {
      ok: true,
      value: { outcome: "UPHELD", note: NOTE },
    },
  );
});

test("upheld with suspension needs reason and duration", () => {
  const base = {
    ...EMPTY_DECISION,
    outcome: "UPHELD" as const,
    note: NOTE,
    sanction: "SUSPENSION" as const,
  };
  assert.equal(buildDecision(base).ok, false);
  assert.equal(buildDecision({ ...base, reason: "FRAUD" }).ok, false);
  assert.deepEqual(
    buildDecision({
      ...base,
      reason: "FRAUD",
      duration: "D30",
      removeBio: true,
    }),
    {
      ok: true,
      value: {
        outcome: "UPHELD",
        note: NOTE,
        sanction: { kind: "SUSPENSION", reason: "FRAUD", duration: "D30" },
        removeBio: true,
      },
    },
  );
});

test("a warning drops any leftover duration", () => {
  const result = buildDecision({
    ...EMPTY_DECISION,
    outcome: "UPHELD",
    note: NOTE,
    sanction: "WARNING",
    reason: "HARASSMENT",
    duration: "D7",
  });
  assert.deepEqual(result, {
    ok: true,
    value: {
      outcome: "UPHELD",
      note: NOTE,
      sanction: { kind: "WARNING", reason: "HARASSMENT" },
    },
  });
});

test("direct sanctions validate kind, reason, duration and note", () => {
  assert.equal(buildSanction(EMPTY_SANCTION).ok, false);
  assert.equal(buildSanction({ ...EMPTY_SANCTION, kind: "WARNING" }).ok, false);
  assert.equal(
    buildSanction({
      ...EMPTY_SANCTION,
      kind: "SUSPENSION",
      reason: "FRAUD",
      note: NOTE,
    }).ok,
    false,
  );
  assert.deepEqual(
    buildSanction({
      kind: "SUSPENSION",
      reason: "FRAUD",
      duration: "INDEFINITE",
      note: NOTE,
    }),
    {
      ok: true,
      value: {
        kind: "SUSPENSION",
        reason: "FRAUD",
        duration: "INDEFINITE",
        note: NOTE,
      },
    },
  );
  assert.deepEqual(
    buildSanction({
      kind: "WARNING",
      reason: "FRAUD",
      duration: "D7",
      note: NOTE,
    }),
    {
      ok: true,
      value: { kind: "WARNING", reason: "FRAUD", note: NOTE },
    },
  );
});

test("account search needs a complete e-mail", () => {
  assert.equal(checkEmail("fulano").ok, false);
  assert.equal(checkEmail("fulano@").ok, false);
  assert.deepEqual(checkEmail("  pessoa@example.com "), {
    ok: true,
    value: "pessoa@example.com",
  });
});

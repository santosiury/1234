import assert from "node:assert/strict";
import { test } from "node:test";
import { formatDateTime, pageCount, shortId } from "../src/format";

test("dates are shown in Brasília time", () => {
  assert.equal(formatDateTime("2026-12-18T21:38:13.332Z"), "18/12/2026, 18:38");
  assert.equal(formatDateTime(null), "—");
  assert.equal(formatDateTime("not a date"), "—");
});

test("page count never goes below one", () => {
  assert.equal(pageCount(0, 20), 1);
  assert.equal(pageCount(41, 20), 3);
});

test("short ids keep the first block", () => {
  assert.equal(shortId("e8f8c824-8756-4736-b6c8-7b56810df0dd"), "e8f8c824");
  assert.equal(shortId(null), "—");
});

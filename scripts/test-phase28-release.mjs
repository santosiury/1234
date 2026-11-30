import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { verifyPhase28Release } from "./check-phase28-release.mjs";
const source = fileURLToPath(new URL("../", import.meta.url));
const hash = (text) =>
  createHash("sha256")
    .update(text.replace(/\r\n/g, "\n"), "utf8")
    .digest("hex");
function fixture(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), "omini-release-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const manifest = JSON.parse(
    readFileSync(
      path.join(source, "docs/releases/fase-2-8-manifest.json"),
      "utf8",
    ),
  );
  const files = new Set([
    "docs/releases/fase-2-8-manifest.json",
    ...[
      ...manifest.implementationFiles,
      ...manifest.preparationFiles,
      ...manifest.historicalMigrations,
      ...manifest.protectedBaseFiles,
    ].map((e) => e.path),
  ]);
  for (const p of files) {
    mkdirSync(path.dirname(path.join(root, p)), { recursive: true });
    writeFileSync(path.join(root, p), readFileSync(path.join(source, p)));
  }
  let branch = manifest.branch,
    extra = "";
  const git = (...args) => {
    if (args[0] === "branch") return branch;
    if (args[0] === "merge-base") return "";
    if (args[0] === "diff")
      return [
        ...new Set([
          "docs/releases/fase-2-8-manifest.json",
          ...[
            ...manifest.implementationFiles,
            ...manifest.preparationFiles,
          ].map((e) => e.path),
          ...(extra ? [extra] : []),
        ]),
      ].join("\n");
    if (args[0] === "ls-files") return "";
    if (args[0] === "rev-parse") return manifest.baseCommit;
    throw Error("Unexpected Git command");
  };
  return {
    root,
    manifest,
    git,
    branch: (value) => {
      branch = value;
    },
    extra: (value) => {
      extra = value;
    },
  };
}
test("complete reviewed inventory passes without SQL, network or real Git commands", (t) => {
  const f = fixture(t),
    r = verifyPhase28Release(f.root, f.git);
  assert.equal(r.implementationCount, 70);
  assert.equal(r.preparationCount, 7);
});
test("wrong branch is rejected", (t) => {
  const f = fixture(t);
  f.branch("work");
  assert.throws(() => verifyPhase28Release(f.root, f.git), /Wrong branch/);
});
test("missing formerly untracked route is rejected", (t) => {
  const f = fixture(t);
  rmSync(path.join(f.root, "apps/mobile/app/forgot-password.tsx"));
  assert.throws(() => verifyPhase28Release(f.root, f.git));
});
test("changed implementation is rejected without altering the real working tree", (t) => {
  const f = fixture(t),
    p = path.join(f.root, "apps/mobile/src/auth/api.ts");
  writeFileSync(p, readFileSync(p, "utf8") + "\n// mutation\n");
  assert.throws(() => verifyPhase28Release(f.root, f.git), /File changed/);
});
test("historical migration mutation is rejected", (t) => {
  const f = fixture(t),
    p = path.join(f.root, f.manifest.historicalMigrations[0].path);
  writeFileSync(p, "-- mutated\n");
  assert.throws(() => verifyPhase28Release(f.root, f.git), /File changed/);
});
test("extra files from other phases are rejected", (t) => {
  const f = fixture(t);
  f.extra("apps/mobile/push-unrelated.ts");
  assert.throws(() => verifyPhase28Release(f.root, f.git), /Delivery differs/);
});
test("Windows CRLF checkouts retain canonical integrity", (t) => {
  const f = fixture(t);
  for (const e of f.manifest.implementationFiles) {
    const p = path.join(f.root, e.path);
    writeFileSync(
      p,
      readFileSync(p, "utf8").replace(/\r\n/g, "\n").replace(/\n/g, "\r\n"),
    );
  }
  assert.equal(verifyPhase28Release(f.root, f.git).implementationCount, 70);
});
test("destination guard regression is rejected even if a preparation hash is refreshed", (t) => {
  const f = fixture(t),
    entry = f.manifest.preparationFiles.find((e) =>
      e.path.endsWith("preflight.sql"),
    ),
    p = path.join(f.root, entry.path);
  const changed = readFileSync(p, "utf8").replace(
    "<> 15433 THROW",
    "<> 1433 THROW",
  );
  writeFileSync(p, changed);
  entry.sha256_lf_utf8 = hash(changed);
  writeFileSync(
    path.join(f.root, "docs/releases/fase-2-8-manifest.json"),
    JSON.stringify(f.manifest),
  );
  assert.throws(
    () => verifyPhase28Release(f.root, f.git),
    /destination guards/,
  );
});

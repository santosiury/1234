import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { validateIdentityMigration } from "../scripts/identity-migration-validation";
test("identity migration preserves all fifteen historical models and adds only three protected tables, constraints, indexes and transactional invalidation", async () => {
  const previous = await readFile(
      "prisma/history/phase26.prisma.snapshot",
      "utf8",
    ),
    // Identity is validated against the schema as it was right after it
    // (phase 2.9); later phases only add models, checked by their own contracts.
    current = await readFile("prisma/history/phase29.prisma.snapshot", "utf8"),
    sql = await readFile(
      "prisma/migrations/20261129000000_identity_access/migration.sql",
      "utf8",
    );
  await validateIdentityMigration(previous, current, sql);
  for (const changed of [
    sql + "\nGO",
    sql.replace("<> 15433 THROW", "<> 1433 THROW"),
    sql.replace("BETWEEN 0 AND 5", "BETWEEN 0 AND 100"),
    sql.replace(
      "[RecoveryOutbox_attempts_check] CHECK ([attempts] BETWEEN 0 AND 5)",
      "[RecoveryOutbox_attempts_check] CHECK ([attempts] BETWEEN 0 AND 99)",
    ),
    sql.replace("UPDATE v SET [invalidatedAt]", "SELECT v.[invalidatedAt]"),
    sql.replace("JOIN deleted d", "JOIN inserted d"),
    sql.replace("i.[isActive]=0", "i.[isActive]=1"),
  ])
    await assert.rejects(validateIdentityMigration(previous, current, changed));
});
test("all seven existing migrations are byte-preserved and both provider identifiers remain correct", async () => {
  const hashes = JSON.parse(
    await readFile("prisma/history/phase28-baseline-hashes.json", "utf8"),
  ) as Record<string, string>;
  assert.equal(Object.keys(hashes).length, 7);
  for (const [p, h] of Object.entries(hashes))
    assert.equal(
      createHash("sha256")
        .update((await readFile(p, "utf8")).replace(/\r\n/g, "\n"))
        .digest("hex"),
      h,
      p,
    );
  assert.match(
    await readFile("prisma/schema.prisma", "utf8"),
    /provider\s*=\s*"sqlserver"/,
  );
  assert.match(
    await readFile("prisma/migrations/migration_lock.toml", "utf8"),
    /provider\s*=\s*"mssql"/,
  );
});
test("prepared identity grants are port-guarded, column-scoped and never administrative", async () => {
  const sql = await readFile(
    "../../docs/sql/identity-runtime-permissions.sql",
    "utf8",
  );
  assert.match(sql, /<> 15433 THROW/);
  assert.match(
    sql,
    /GRANT UPDATE ON OBJECT::\[dbo\]\.\[RecoveryOutbox\] \(\[payload\], \[availableAt\], \[leaseUntil\], \[leaseToken\], \[attempts\], \[completedAt\], \[failedAt\]\)/,
  );
  for (const grant of sql.match(/GRANT[^;]+;/g) ?? [])
    assert.doesNotMatch(
      grant,
      /DELETE|CONTROL|ALTER|db_owner|db_datawriter|\[email\]|\[phone\]|\[secretHash\]/i,
    );
  assert.match(
    sql,
    /GRANT UPDATE ON OBJECT::\[dbo\]\.\[AuthCredential\] \(\[passwordHash\], \[updatedAt\]\)/,
  );
  assert.match(
    sql,
    /GRANT UPDATE ON OBJECT::\[dbo\]\.\[AuthSession\] \(\[revokedAt\], \[updatedAt\]\)/,
  );
});

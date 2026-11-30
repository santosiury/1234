import assert from "node:assert/strict";
import { getDMMF } from "@prisma/internals";
import { validateInitialMigration } from "./migration-validation";
export async function validateIdentityMigration(
  previous: string,
  current: string,
  sql: string,
) {
  await validateInitialMigration(current, sql, [
    "IdentityChallenge",
    "ContactVerification",
    "RecoveryOutbox",
  ]);
  const [a, b] = await Promise.all([
    getDMMF({ datamodel: previous }),
    getDMMF({ datamodel: current }),
  ]);
  assert.equal(b.datamodel.models.length, a.datamodel.models.length + 3);
  for (const model of a.datamodel.models) {
    const next = b.datamodel.models.find((m) => m.name === model.name)!;
    for (const field of model.fields)
      assert.deepEqual(
        next.fields.find((f) => f.name === field.name),
        field,
        model.name + "." + field.name,
      );
    assert.deepEqual(
      b.datamodel.indexes.filter((i) => i.model === model.name),
      a.datamodel.indexes.filter((i) => i.model === model.name),
    );
  }
  assert.match(sql, /<> 15433 THROW/);
  for (const name of [
    "RecoveryOutbox_attempts_check",
    "RecoveryOutbox_lease_check",
    "RecoveryOutbox_terminal_check",
  ])
    assert.ok(sql.includes(name));
  assert.doesNotMatch(sql, /^\s*GO\s*$/im);
  assert.doesNotMatch(
    sql,
    /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|DROP|GRANT)\b/im,
  );
  for (const table of ["IdentityChallenge", "RecoveryOutbox"]) {
    assert.ok(
      sql.includes(
        `CONSTRAINT [${table}_attempts_check] CHECK ([attempts] BETWEEN 0 AND 5)`,
      ),
      `${table} attempts invariant`,
    );
  }
  assert.match(sql, /\[expiresAt\]>\[createdAt\]/);
  const batches = [
    ...sql.matchAll(/EXEC sys\.sp_executesql N'((?:''|[^'])*)';/g),
  ].map((m) => m[1].replaceAll("''", "'"));
  assert.equal(batches.length, 1);
  assert.match(
    batches[0],
    /^CREATE TRIGGER \[dbo\]\.\[User_InvalidateIdentity\]/,
  );
  assert.match(batches[0], /UPDATE v SET \[invalidatedAt\]/);
  assert.match(batches[0], /UPDATE c SET \[consumedAt\]/);
  assert.match(batches[0], /JOIN inserted i/);
  assert.match(batches[0], /JOIN deleted d/);
  assert.equal((batches[0].match(/JOIN deleted d/g) ?? []).length, 2);
  assert.equal((batches[0].match(/JOIN inserted i/g) ?? []).length, 2);
  assert.match(batches[0], /i\.\[isActive\]=0/);
  assert.doesNotMatch(batches[0], /UPDATE\s+\[dbo\]\.\[User\]|DELETE\b/);
  assert.ok(
    sql.indexOf("CREATE TABLE [dbo].[ContactVerification]") <
      sql.indexOf("EXEC sys.sp_executesql"),
  );
  assert.ok(
    sql.indexOf("EXEC sys.sp_executesql") < sql.indexOf("COMMIT TRANSACTION"),
  );
}

import assert from "node:assert/strict";
import { getDMMF } from "@prisma/internals";
import { validateInitialMigration } from "./migration-validation";
/** Static contract for B1 (admin grants + audit). SQL is never executed here. */
export async function validateAdminMigration(
  previous: string,
  current: string,
  sql: string,
) {
  await validateInitialMigration(current, sql, ["AdminGrant", "AdminAuditLog"]);
  const [a, b] = await Promise.all([
    getDMMF({ datamodel: previous }),
    getDMMF({ datamodel: current }),
  ]);
  assert.equal(b.datamodel.models.length, a.datamodel.models.length + 2);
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
  assert.doesNotMatch(sql, /^\s*GO\s*$/im);
  // Additive only: no data writes, grants or permission changes in the migration.
  assert.doesNotMatch(
    sql,
    /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|DROP|GRANT|DENY|REVOKE|ALTER ROLE)\b/im,
  );
  assert.ok(
    sql.includes(
      "CREATE UNIQUE NONCLUSTERED INDEX [AdminGrant_active_userId_key] ON [dbo].[AdminGrant] ([userId]) WHERE [revokedAt] IS NULL;",
    ),
    "one active grant per user",
  );
  assert.ok(
    sql.includes(
      "CONSTRAINT [AdminGrant_reason_check] CHECK (LEN([reason]) >= 10)",
    ),
  );
  assert.ok(sql.includes("[AdminGrant_revoke_check]"));
  const batches = [
    ...sql.matchAll(/EXEC sys\.sp_executesql N'((?:''|[^'])*)';/g),
  ].map((m) => m[1].replaceAll("''", "'"));
  assert.equal(batches.length, 3);
  assert.match(
    batches[0],
    /^CREATE TRIGGER \[dbo\]\.\[AdminGrant_NoDelete\] ON \[dbo\]\.\[AdminGrant\] INSTEAD OF DELETE AS BEGIN SET NOCOUNT ON; THROW /,
  );
  assert.match(
    batches[1],
    /^CREATE TRIGGER \[dbo\]\.\[AdminGrant_RevokeOnly\] ON \[dbo\]\.\[AdminGrant\] AFTER UPDATE /,
  );
  for (const guard of [
    "i.[userId]<>d.[userId]",
    "i.[grantedAt]<>d.[grantedAt]",
    "d.[revokedAt] IS NOT NULL AND (i.[revokedAt] IS NULL",
  ])
    assert.ok(batches[1].includes(guard), guard);
  assert.match(
    batches[2],
    /^CREATE TRIGGER \[dbo\]\.\[AdminAuditLog_AppendOnly\] ON \[dbo\]\.\[AdminAuditLog\] INSTEAD OF UPDATE, DELETE AS BEGIN SET NOCOUNT ON; THROW /,
  );
  for (const batch of batches)
    assert.doesNotMatch(batch, /\b(?:INSERT|DELETE FROM|UPDATE \[dbo\])\b/);
  assert.ok(
    sql.indexOf("EXEC sys.sp_executesql") > sql.indexOf("FOREIGN KEY") &&
      sql.lastIndexOf("EXEC sys.sp_executesql") <
        sql.indexOf("COMMIT TRANSACTION"),
  );
}

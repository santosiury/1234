import assert from "node:assert/strict";
import { getDMMF } from "@prisma/internals";

/**
 * Static contract for the in-app account-deletion migration. It adds exactly
 * one nullable column (`User.deletedAt`) and nothing else. The anonymisation of
 * personal data happens in the application at runtime, so this migration must
 * stay strictly additive and never touch data. SQL is never executed here.
 */
export async function validateAccountDeletionMigration(
  previous: string,
  current: string,
  sql: string,
) {
  const [a, b] = await Promise.all([
    getDMMF({ datamodel: previous }),
    getDMMF({ datamodel: current }),
  ]);

  // No new models, and every model keeps its indexes untouched.
  assert.equal(
    b.datamodel.models.length,
    a.datamodel.models.length,
    "Account deletion must not add or remove models",
  );
  assert.deepEqual(
    b.datamodel.indexes,
    a.datamodel.indexes,
    "Account deletion must not change any index",
  );

  for (const model of a.datamodel.models) {
    const next = b.datamodel.models.find((m) => m.name === model.name)!;
    assert.ok(next, `Model removed: ${model.name}`);
    // Existing fields are never altered.
    for (const field of model.fields)
      assert.deepEqual(
        next.fields.find((f) => f.name === field.name),
        field,
        model.name + "." + field.name,
      );
    // The only new field allowed anywhere is User.deletedAt.
    for (const field of next.fields.filter(
      (f) => !model.fields.some((old) => old.name === f.name),
    ))
      assert.ok(
        model.name === "User" &&
          field.name === "deletedAt" &&
          field.kind === "scalar" &&
          field.type === "DateTime" &&
          !field.isRequired &&
          !field.isList &&
          !field.hasDefaultValue,
        `Unexpected new field ${model.name}.${field.name}`,
      );
  }
  const user = b.datamodel.models.find((m) => m.name === "User")!;
  assert.ok(
    user.fields.some((f) => f.name === "deletedAt"),
    "User.deletedAt is missing from the schema",
  );

  // The SQL must be a single additive ALTER, with the usual environment guards.
  assert.match(sql, /IF DB_NAME\(\) <> N'OminiDB' THROW/);
  assert.match(sql, /<> 15433 THROW/);
  assert.match(sql, /SET XACT_ABORT ON/);
  assert.match(sql, /BEGIN TRANSACTION/);
  assert.match(sql, /COMMIT TRANSACTION/);
  assert.match(sql, /ROLLBACK TRANSACTION/);
  assert.match(
    sql,
    /ALTER TABLE \[dbo\]\.\[User\] ADD \[deletedAt\] DATETIME2 NULL;/,
  );
  // Strictly additive: no data changes, no new tables, no privilege changes.
  assert.doesNotMatch(sql, /^\s*GO\s*$/im);
  assert.doesNotMatch(sql, /CREATE TABLE/i);
  assert.doesNotMatch(
    sql,
    /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|DROP|MERGE|GRANT|DENY|REVOKE|ALTER ROLE)\b/im,
  );
  // Only the User table is altered, and only to add the column.
  for (const m of sql.matchAll(/ALTER TABLE \[dbo\]\.\[(\w+)\] ADD \[(\w+)\]/g))
    assert.ok(
      m[1] === "User" && m[2] === "deletedAt",
      `Unexpected ALTER TABLE ${m[1]} ADD ${m[2]}`,
    );
}

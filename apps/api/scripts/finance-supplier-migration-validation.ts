import assert from "node:assert/strict";
import { getDMMF } from "@prisma/internals";

const TRIGGERS = [
  "FinanceEntry_RequestOwner",
  "FinanceEntry_JobOwner",
  "FinanceEntry_Immutable",
  "FinanceEntry_PurgeGuard",
  "FinanceRevision_Consistent",
  "FinanceRevision_AppendOnly",
  "FinanceRevision_PurgeGuard",
  "FinanceJob_PurgeGuard",
];
const LINE = (column: string) =>
  `LEN([${column}]) >= 1 AND CHARINDEX(NCHAR(10), [${column}]) = 0 AND CHARINDEX(NCHAR(13), [${column}]) = 0`;

/**
 * Static contract for Phase 3.4 round 4 ("Onde comprou?"). One nullable
 * one-line column on FinanceEntry (expenses only) and the same column on its
 * history. No model, index, trigger or existing row changes. SQL is never executed.
 */
export async function validateFinanceSupplierMigration(
  previous: string,
  current: string,
  sql: string,
) {
  const [a, b] = await Promise.all([
    getDMMF({ datamodel: previous }),
    getDMMF({ datamodel: current }),
  ]);
  const names = (doc: typeof a) => doc.datamodel.models.map((m) => m.name).sort();
  assert.deepEqual(names(b), names(a), "No model is added or removed");
  for (const model of a.datamodel.models) {
    const next = b.datamodel.models.find((m) => m.name === model.name)!;
    for (const field of model.fields)
      assert.deepEqual(
        next.fields.find((f) => f.name === field.name),
        field,
        `${model.name}.${field.name} must not change`,
      );
    const added = next.fields
      .filter((f) => !model.fields.some((old) => old.name === f.name))
      .map((f) => f.name);
    const expected = ["FinanceEntry", "FinanceEntryRevision"].includes(model.name) ? ["supplierName"] : [];
    assert.deepEqual(added, expected, `Unexpected new fields in ${model.name}`);
    if (expected.length) {
      const field = next.fields.find((f) => f.name === "supplierName")!;
      assert.equal(field.type, "String");
      assert.deepEqual([field.nativeType?.[0], field.nativeType?.[1]], ["NVarChar", ["80"]], "supplierName is NVARCHAR(80)");
      assert.ok(!field.isRequired && !field.hasDefaultValue, "supplierName must be nullable");
    }
  }
  assert.deepEqual(b.datamodel.indexes, a.datamodel.indexes, "Indexes must not change");

  // Environment guards, prerequisites and a single transaction.
  assert.match(sql, /IF DB_NAME\(\) <> N'OminiDB' THROW/);
  assert.match(sql, /<> 15433 THROW/);
  assert.match(sql, /SET XACT_ABORT ON/);
  assert.match(sql, /COL_LENGTH\('dbo\.FinanceEntry', 'jobId'\) IS NULL/);
  assert.match(sql, /COL_LENGTH\('dbo\.FinanceEntry', 'supplierName'\) IS NOT NULL/);
  assert.match(sql, /COL_LENGTH\('dbo\.FinanceEntryRevision', 'supplierName'\) IS NOT NULL/);
  assert.doesNotMatch(sql, /^\s*GO\s*$/im);
  const code = sql.replace(/^--.*$/gm, "");
  assert.doesNotMatch(
    code,
    /\b(?:FLOAT|REAL|MONEY|SMALLMONEY|DECIMAL|NUMERIC|GRANT|DENY|REVOKE|TRUNCATE|MERGE|INSERT INTO|DISABLE|INDEX|CREATE TABLE|CASCADE)\b/i,
  );
  assert.doesNotMatch(code, /\b(?:CREATE|ALTER|ENABLE)\s+TRIGGER\b/i, "No trigger changes");
  assert.doesNotMatch(code, /\bUPDATE \[dbo\]|\bDELETE\s+(?:FROM\s+)?\[dbo\]|\bDROP\b/i);
  // Exactly the two reviewed columns and the two reviewed CHECKs.
  const plain = [...code.matchAll(/^ALTER TABLE .*$/gm)].map((m) => m[0]);
  assert.deepEqual(plain, [
    "ALTER TABLE [dbo].[FinanceEntry] ADD [supplierName] NVARCHAR(80) NULL;",
    "ALTER TABLE [dbo].[FinanceEntryRevision] ADD [supplierName] NVARCHAR(80) NULL;",
  ]);
  const statements = [...sql.matchAll(/EXEC sys\.sp_executesql N'((?:''|[^'])*)';/g)].map((m) =>
    m[1].replaceAll("''", "'"),
  );
  assert.deepEqual(statements, [
    `ALTER TABLE [dbo].[FinanceEntry] ADD CONSTRAINT [FinanceEntry_supplier_check] CHECK ([supplierName] IS NULL OR ([kind] = N'EXPENSE' AND ${LINE("supplierName")}));`,
    `ALTER TABLE [dbo].[FinanceEntryRevision] ADD CONSTRAINT [FinanceEntryRevision_supplier_check] CHECK ([supplierName] IS NULL OR (${LINE("supplierName")}));`,
  ]);
  // Every finance trigger is confirmed enabled before commit.
  const check = /WHERE \[name\] IN \(([^)]*)\) AND \[is_disabled\] = 1\) THROW 51006/.exec(sql);
  assert.ok(check, "Trigger check missing");
  assert.deepEqual(
    [...check[1].matchAll(/N'(\w+)'/g)].map((m) => m[1]).sort(),
    [...TRIGGERS].sort(),
  );
  assert.ok(sql.indexOf("THROW 51006") < sql.indexOf("COMMIT TRANSACTION"));
  assert.ok(sql.lastIndexOf("EXEC sys.sp_executesql") < sql.indexOf("COMMIT TRANSACTION"));
}

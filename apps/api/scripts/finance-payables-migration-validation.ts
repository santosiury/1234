import assert from "node:assert/strict";
import { getDMMF } from "@prisma/internals";

const BIN2 = "COLLATE Latin1_General_100_BIN2";
const NEW_FIELDS: Record<string, Record<string, [string, string]>> = {
  FinanceEntry: {
    paidOn: ["DateTime", "Date"],
    groupId: ["String", "UniqueIdentifier"],
    installment: ["Int", "SmallInt"],
    installments: ["Int", "SmallInt"],
  },
  FinanceEntryRevision: { paidOn: ["DateTime", "Date"] },
};

/**
 * Static contract for Phase 3.4 round 2 (payables, installments and expenses
 * linked to a request). Only the two finance tables change, every new column
 * is nullable, and the single data change is the documented paidOn backfill.
 * SQL is never executed here.
 */
export async function validateFinancePayablesMigration(
  previous: string,
  current: string,
  sql: string,
) {
  const [a, b] = await Promise.all([
    getDMMF({ datamodel: previous }),
    getDMMF({ datamodel: current }),
  ]);
  assert.equal(b.datamodel.models.length, a.datamodel.models.length);
  for (const model of a.datamodel.models) {
    const next = b.datamodel.models.find((m) => m.name === model.name)!;
    for (const field of model.fields)
      assert.deepEqual(
        next.fields.find((f) => f.name === field.name),
        field,
        `${model.name}.${field.name} must not change`,
      );
    const added = next.fields.filter(
      (f) => !model.fields.some((old) => old.name === f.name),
    );
    const expected = NEW_FIELDS[model.name] ?? {};
    assert.deepEqual(
      added.map((f) => f.name).sort(),
      Object.keys(expected).sort(),
      `Unexpected new fields in ${model.name}`,
    );
    for (const field of added) {
      const [type, native] = expected[field.name];
      assert.equal(field.type, type, field.name);
      assert.equal(field.nativeType?.[0], native, field.name);
      assert.ok(!field.isRequired && !field.hasDefaultValue, `${field.name} must be nullable`);
    }
  }
  const indexes = (doc: typeof a, model: string) =>
    doc.datamodel.indexes.filter((i) => i.model === model);
  for (const model of a.datamodel.models)
    if (model.name !== "FinanceEntry")
      assert.deepEqual(indexes(b, model.name), indexes(a, model.name), model.name);
  assert.equal(indexes(b, "FinanceEntry").length, indexes(a, "FinanceEntry").length + 1);
  assert.ok(
    indexes(b, "FinanceEntry").some(
      (i) => i.type === "normal" && i.fields.map((f) => f.name).join() === "userId,paidOn",
    ),
  );

  // Environment guards and a single transaction.
  assert.match(sql, /IF DB_NAME\(\) <> N'OminiDB' THROW/);
  assert.match(sql, /<> 15433 THROW/);
  assert.match(sql, /SET XACT_ABORT ON/);
  assert.match(sql, /COL_LENGTH\('dbo\.FinanceEntry', 'paidOn'\) IS NOT NULL/);
  assert.doesNotMatch(sql, /^\s*GO\s*$/im);
  assert.doesNotMatch(sql, /CREATE TABLE|ON DELETE CASCADE|ON UPDATE CASCADE/i);
  assert.doesNotMatch(
    sql.replace(/^--.*$/gm, ""),
    /\b(?:FLOAT|REAL|MONEY|SMALLMONEY|DECIMAL|NUMERIC|GRANT|DENY|REVOKE|TRUNCATE|MERGE|INSERT)\b/i,
  );
  // Only the finance tables are touched, and only additively at the top level.
  for (const m of sql.matchAll(/ALTER TABLE \[dbo\]\.\[(\w+)\]/g))
    assert.ok(["FinanceEntry", "FinanceEntryRevision"].includes(m[1]), m[1]);
  assert.ok(
    sql.includes(
      "ALTER TABLE [dbo].[FinanceEntry] ADD [paidOn] DATE NULL, [groupId] UNIQUEIDENTIFIER NULL, [installment] SMALLINT NULL, [installments] SMALLINT NULL;",
    ),
  );
  assert.ok(sql.includes("ALTER TABLE [dbo].[FinanceEntryRevision] ADD [paidOn] DATE NULL;"));
  const statements = [...sql.matchAll(/EXEC sys\.sp_executesql N'((?:''|[^'])*)';/g)].map(
    (m) => m[1].replaceAll("''", "'"),
  );
  // Outside sp_executesql only guards, the two ADD columns and the transaction.
  const topLevel = sql
    .split(/\r?\n/)
    .filter((line) => line.trim() && !line.startsWith("--") && !line.startsWith("EXEC sys.sp_executesql N'"));
  for (const line of topLevel)
    assert.doesNotMatch(
      line.replace(/^ALTER TABLE \[dbo\]\.\[FinanceEntry(?:Revision)?\] ADD \[paidOn\] DATE NULL[^;]*;$/, ""),
      /\b(?:UPDATE|DELETE|DROP|CREATE|ALTER|DISABLE|ENABLE|EXEC|EXECUTE)\b/i,
      line,
    );
  // Exactly the reviewed dynamic statements, nothing appended.
  assert.equal(statements.length, 12, "Unexpected number of dynamic statements");
  // The only data change: paid expenses get paidOn = occurredOn, nothing else.
  const updates = statements.filter((s) => /\bUPDATE \[dbo\]/.test(s));
  assert.deepEqual(updates, [
    "DISABLE TRIGGER [dbo].[FinanceEntry_Immutable] ON [dbo].[FinanceEntry]; UPDATE [dbo].[FinanceEntry] SET [paidOn] = [occurredOn] WHERE [kind] = N'EXPENSE' AND [status] = N'PAID' AND [paidOn] IS NULL; ENABLE TRIGGER [dbo].[FinanceEntry_Immutable] ON [dbo].[FinanceEntry];",
  ]);
  assert.doesNotMatch(statements.join("\n"), /\bDELETE\s+(?:FROM\s+)?\[dbo\]/i);
  // Drops are limited to the constraints and index that are recreated.
  const drops = statements.filter((s) => /\bDROP\b/.test(s));
  assert.deepEqual(drops, [
    "ALTER TABLE [dbo].[FinanceEntry] DROP CONSTRAINT [FinanceEntry_status_check];",
    "ALTER TABLE [dbo].[FinanceEntryRevision] DROP CONSTRAINT [FinanceEntryRevision_action_check];",
    "DROP INDEX [FinanceEntry_active_request_key] ON [dbo].[FinanceEntry];",
  ]);
  for (const expected of [
    `ALTER TABLE [dbo].[FinanceEntry] ADD CONSTRAINT [FinanceEntry_status_check] CHECK (([kind] = N'EXPENSE' AND [receivedOn] IS NULL AND [clientName] IS NULL AND (([status] ${BIN2} = N'PAID' AND [paidOn] IS NOT NULL) OR ([status] ${BIN2} = N'PENDING' AND [dueOn] IS NOT NULL AND [paidOn] IS NULL))) OR ([kind] = N'INCOME' AND [paidOn] IS NULL AND (([status] ${BIN2} = N'RECEIVED' AND [receivedOn] IS NOT NULL) OR ([status] ${BIN2} = N'PENDING' AND [dueOn] IS NOT NULL AND [receivedOn] IS NULL))));`,
    "ALTER TABLE [dbo].[FinanceEntry] ADD CONSTRAINT [FinanceEntry_paid_check] CHECK ([paidOn] IS NULL OR [paidOn] BETWEEN '2000-01-01' AND '2099-12-31');",
    "ALTER TABLE [dbo].[FinanceEntry] ADD CONSTRAINT [FinanceEntry_installment_check] CHECK (([groupId] IS NULL AND [installment] IS NULL AND [installments] IS NULL) OR ([groupId] IS NOT NULL AND [kind] = N'EXPENSE' AND [installments] BETWEEN 2 AND 12 AND [installment] BETWEEN 1 AND [installments]));",
    `ALTER TABLE [dbo].[FinanceEntryRevision] ADD CONSTRAINT [FinanceEntryRevision_action_check] CHECK ([action] ${BIN2} IN (N'CREATE', N'UPDATE', N'RECEIVE', N'PAY', N'DELETE', N'RESTORE'));`,
    "CREATE UNIQUE NONCLUSTERED INDEX [FinanceEntry_active_request_key] ON [dbo].[FinanceEntry] ([requestId]) WHERE [requestId] IS NOT NULL AND [deletedAt] IS NULL AND [kind] = N'INCOME';",
    "CREATE NONCLUSTERED INDEX [FinanceEntry_userId_paidOn_idx] ON [dbo].[FinanceEntry] ([userId], [paidOn]);",
    "ENABLE TRIGGER [dbo].[FinanceEntry_Immutable] ON [dbo].[FinanceEntry];",
  ])
    assert.ok(statements.includes(expected), expected);
  // The immutability trigger keeps every earlier guard and adds the group.
  const trigger = statements.find((s) => s.startsWith("ALTER TRIGGER [dbo].[FinanceEntry_Immutable] ON [dbo].[FinanceEntry] AFTER UPDATE AS BEGIN SET NOCOUNT ON; "));
  assert.ok(trigger, "Immutable trigger must be altered in place");
  for (const guard of [
    "i.[userId]<>d.[userId]",
    `i.[kind] ${BIN2} <> d.[kind] ${BIN2}`,
    "CONVERT(NVARCHAR(36),i.[requestId])",
    "CONVERT(NVARCHAR(36),i.[groupId])",
    "ISNULL(i.[installment],0)<>ISNULL(d.[installment],0)",
    "ISNULL(i.[installments],0)<>ISNULL(d.[installments],0)",
    "i.[createdAt]<>d.[createdAt]",
    "i.[version]<>d.[version]+1",
  ])
    assert.ok(trigger.includes(guard), guard);
  assert.doesNotMatch(trigger.slice(trigger.indexOf(" AS BEGIN ")), /\b(?:INSERT|DELETE FROM|UPDATE \[dbo\])\b/);
  // Every trigger is confirmed enabled before commit.
  assert.match(sql, /\[is_disabled\] = 1\) THROW 51006/);
  assert.ok(sql.indexOf("THROW 51006") < sql.indexOf("COMMIT TRANSACTION"));
  assert.ok(sql.lastIndexOf("EXEC sys.sp_executesql") < sql.indexOf("COMMIT TRANSACTION"));
}

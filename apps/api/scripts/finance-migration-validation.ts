import assert from "node:assert/strict";
import { getDMMF } from "@prisma/internals";
import { validateInitialMigration } from "./migration-validation";
const TABLES = ["FinanceEntry", "FinanceEntryRevision"];
const BIN2 = "COLLATE Latin1_General_100_BIN2";
/** Static contract for Phase 3.4 (finance ledger). SQL is never executed here. */
export async function validateFinanceMigration(
  previous: string,
  current: string,
  sql: string,
) {
  await validateInitialMigration(current, sql, TABLES);
  const [a, b] = await Promise.all([
    getDMMF({ datamodel: previous }),
    getDMMF({ datamodel: current }),
  ]);
  assert.equal(b.datamodel.models.length, a.datamodel.models.length + 2);
  for (const model of a.datamodel.models) {
    const next = b.datamodel.models.find((m) => m.name === model.name)!;
    // Existing models only gain back-relation lists.
    for (const field of model.fields)
      assert.deepEqual(
        next.fields.find((f) => f.name === field.name),
        field,
        model.name + "." + field.name,
      );
    for (const field of next.fields.filter(
      (f) => !model.fields.some((old) => old.name === f.name),
    ))
      assert.ok(
        field.kind === "object" &&
          field.isList &&
          TABLES.includes(field.type) &&
          !field.relationFromFields?.length,
        `Only back-relations may be added: ${model.name}.${field.name}`,
      );
    assert.deepEqual(
      b.datamodel.indexes.filter((i) => i.model === model.name),
      a.datamodel.indexes.filter((i) => i.model === model.name),
    );
  }
  // Money is an integer and calendar dates carry no time.
  const entry = b.datamodel.models.find((m) => m.name === "FinanceEntry")!;
  assert.equal(entry.fields.find((f) => f.name === "amountCents")?.type, "Int");
  for (const name of ["occurredOn", "dueOn", "receivedOn"])
    assert.deepEqual(
      entry.fields.find((f) => f.name === name)?.nativeType,
      ["Date", []],
      name,
    );
  assert.match(sql, /<> 15433 THROW/);
  assert.match(sql, /COL_LENGTH\('dbo\.User', 'deletedAt'\) IS NULL THROW/);
  assert.doesNotMatch(sql, /^\s*GO\s*$/im);
  assert.doesNotMatch(
    sql.replace(/^--.*$/gm, ""),
    /\b(?:FLOAT|REAL|MONEY|SMALLMONEY|DECIMAL|NUMERIC)\b/i,
  );
  assert.doesNotMatch(
    sql,
    /^\s*(?:INSERT|UPDATE|DELETE|TRUNCATE|DROP|GRANT|DENY|REVOKE|ALTER ROLE)\b/im,
  );
  assert.doesNotMatch(sql, /ON DELETE CASCADE|ON UPDATE CASCADE/i);
  // Existing tables are never altered; only the new tables get foreign keys.
  for (const m of sql.matchAll(/ALTER TABLE \[dbo\]\.\[(\w+)\] ADD (\w+)/g))
    assert.ok(
      TABLES.includes(m[1]) && m[2] === "CONSTRAINT",
      `Unexpected change to ${m[1]}`,
    );
  for (const expected of [
    "CREATE UNIQUE NONCLUSTERED INDEX [FinanceEntry_active_request_key] ON [dbo].[FinanceEntry] ([requestId]) WHERE [requestId] IS NOT NULL AND [deletedAt] IS NULL;",
    `CONSTRAINT [FinanceEntry_kind_check] CHECK ([kind] ${BIN2} IN (N'INCOME', N'EXPENSE'))`,
    "CONSTRAINT [FinanceEntry_amount_check] CHECK ([amountCents] BETWEEN 1 AND 99999999)",
    "CONSTRAINT [FinanceEntryRevision_amount_check] CHECK ([amountCents] BETWEEN 1 AND 99999999)",
    `([kind] = N'INCOME' AND [category] ${BIN2} IN (N'SERVICE', N'OTHER_INCOME'))`,
    `([kind] = N'EXPENSE' AND [category] ${BIN2} IN (N'MATERIAL', N'TRANSPORT', N'TOOLS', N'FOOD', N'TAXES', N'OTHER_EXPENSE'))`,
    `[paymentMethod] ${BIN2} IN (N'PIX', N'CASH', N'CARD', N'TRANSFER', N'OTHER')`,
    `([kind] = N'EXPENSE' AND [status] ${BIN2} = N'PAID' AND [dueOn] IS NULL AND [receivedOn] IS NULL AND [clientName] IS NULL AND [requestId] IS NULL)`,
    `([status] ${BIN2} = N'RECEIVED' AND [receivedOn] IS NOT NULL)`,
    `([status] ${BIN2} = N'PENDING' AND [dueOn] IS NOT NULL AND [receivedOn] IS NULL)`,
    "CHARINDEX(NCHAR(10), [description]) = 0",
    `[action] ${BIN2} IN (N'CREATE', N'UPDATE', N'RECEIVE', N'DELETE', N'RESTORE')`,
    "([action] <> N'CREATE' OR [version] = 1)",
    "CONSTRAINT [FinanceEntry_deleted_check] CHECK ([deletedAt] IS NULL OR [deletedAt] >= [createdAt])",
  ])
    assert.ok(sql.includes(expected), expected);
  const batches = [
    ...sql.matchAll(/EXEC sys\.sp_executesql N'((?:''|[^'])*)';/g),
  ].map((m) => m[1].replaceAll("''", "'"));
  assert.deepEqual(
    batches.map((batch) =>
      batch
        .match(
          /^CREATE TRIGGER \[dbo\]\.\[(\w+)\] ON \[dbo\]\.\[(\w+)\] ([A-Z ,]+?) AS BEGIN SET NOCOUNT ON; /,
        )
        ?.slice(1),
    ),
    [
      ["FinanceEntry_RequestOwner", "FinanceEntry", "AFTER INSERT"],
      ["FinanceEntry_Immutable", "FinanceEntry", "AFTER UPDATE"],
      ["FinanceEntry_PurgeGuard", "FinanceEntry", "AFTER DELETE"],
      ["FinanceRevision_Consistent", "FinanceEntryRevision", "AFTER INSERT"],
      ["FinanceRevision_AppendOnly", "FinanceEntryRevision", "INSTEAD OF UPDATE"],
      ["FinanceRevision_PurgeGuard", "FinanceEntryRevision", "AFTER DELETE"],
    ],
  );
  const [owner, immutable, purge, consistent, appendOnly, revisionPurge] =
    batches;
  for (const guard of [
    "r.[providerUserId]<>i.[userId]",
    `r.[status] ${BIN2} <> N'COMPLETED'`,
    "r.[id] IS NULL",
  ])
    assert.ok(owner.includes(guard), guard);
  for (const guard of [
    "i.[userId]<>d.[userId]",
    `i.[kind] ${BIN2} <> d.[kind] ${BIN2}`,
    "CONVERT(NVARCHAR(36),i.[requestId])",
    "i.[createdAt]<>d.[createdAt]",
    "i.[version]<>d.[version]+1",
  ])
    assert.ok(immutable.includes(guard), guard);
  for (const guard of [
    "u.[deletedAt] IS NULL",
    "d.[deletedAt] IS NULL OR d.[deletedAt] > DATEADD(DAY,-30,SYSUTCDATETIME())",
  ])
    assert.ok(purge.includes(guard), guard);
  for (const guard of ["e.[userId]<>r.[userId]", "e.[version]<>r.[version]", "e.[id] IS NULL"])
    assert.ok(consistent.includes(guard), guard);
  assert.match(appendOnly, / AS BEGIN SET NOCOUNT ON; THROW 5\d{4}, /);
  for (const guard of [
    "u.[deletedAt] IS NULL",
    "e.[deletedAt] IS NOT NULL AND e.[deletedAt] <= DATEADD(DAY,-30,SYSUTCDATETIME())",
  ])
    assert.ok(revisionPurge.includes(guard), guard);
  // Trigger bodies only check and throw; they never write data.
  for (const batch of batches)
    assert.doesNotMatch(
      batch.slice(batch.indexOf(" AS BEGIN ")),
      /\b(?:INSERT|DELETE FROM|UPDATE \[dbo\])\b/,
    );
  assert.ok(
    sql.lastIndexOf("EXEC sys.sp_executesql") <
      sql.indexOf("COMMIT TRANSACTION"),
  );
}

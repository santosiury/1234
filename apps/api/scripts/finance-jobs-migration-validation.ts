import assert from "node:assert/strict";
import { getDMMF } from "@prisma/internals";

const BIN2 = "COLLATE Latin1_General_100_BIN2";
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

/**
 * Static contract for Phase 3.4 round 3 (services done outside the app).
 * One new table owned by the provider, one nullable link column on
 * FinanceEntry, no change to any existing row or column. SQL is never executed.
 */
export async function validateFinanceJobsMigration(
  previous: string,
  current: string,
  sql: string,
) {
  const [a, b] = await Promise.all([
    getDMMF({ datamodel: previous }),
    getDMMF({ datamodel: current }),
  ]);
  const names = (doc: typeof a) => doc.datamodel.models.map((m) => m.name).sort();
  assert.deepEqual(names(b), [...names(a), "FinanceJob"].sort(), "Only FinanceJob is new");
  for (const model of a.datamodel.models) {
    const next = b.datamodel.models.find((m) => m.name === model.name)!;
    for (const field of model.fields) {
      const after = next.fields.find((f) => f.name === field.name);
      // Only the new back-relation list may be added to User.
      assert.deepEqual(after, field, `${model.name}.${field.name} must not change`);
    }
    const added = next.fields
      .filter((f) => !model.fields.some((old) => old.name === f.name))
      .map((f) => f.name)
      .sort();
    const expected =
      model.name === "FinanceEntry" ? ["job", "jobId"] : model.name === "User" ? ["financeJobs"] : [];
    assert.deepEqual(added, expected, `Unexpected new fields in ${model.name}`);
  }
  const entry = b.datamodel.models.find((m) => m.name === "FinanceEntry")!;
  const jobId = entry.fields.find((f) => f.name === "jobId")!;
  assert.equal(jobId.type, "String");
  assert.equal(jobId.nativeType?.[0], "UniqueIdentifier");
  assert.ok(!jobId.isRequired && !jobId.hasDefaultValue, "jobId must be nullable");
  const job = b.datamodel.models.find((m) => m.name === "FinanceJob")!;
  const shape = Object.fromEntries(
    job.fields
      .filter((f) => f.kind === "scalar")
      .map((f) => [
        f.name,
        `${f.type}:${f.nativeType?.[0] ?? ""}(${(f.nativeType?.[1] ?? []).join()}):${f.isRequired}`,
      ]),
  );
  assert.deepEqual(shape, {
    id: "String:UniqueIdentifier():true",
    userId: "String:UniqueIdentifier():true",
    name: "String:NVarChar(80):true",
    idempotencyKey: "String:UniqueIdentifier():true",
    payloadHash: "String:Char(64):true",
    createdAt: "DateTime:DateTime2():true",
  });
  for (const relation of job.fields.filter((f) => f.kind === "object" && f.relationFromFields?.length))
    assert.equal(relation.relationOnDelete, "NoAction", relation.name);
  const relation = entry.fields.find((f) => f.name === "job")!;
  assert.equal(relation.relationOnDelete, "NoAction");
  const indexes = (doc: typeof a, model: string) =>
    doc.datamodel.indexes.filter((i) => i.model === model);
  for (const model of a.datamodel.models)
    if (model.name !== "FinanceEntry")
      assert.deepEqual(indexes(b, model.name), indexes(a, model.name), model.name);
  assert.equal(indexes(b, "FinanceEntry").length, indexes(a, "FinanceEntry").length + 1);
  assert.ok(
    indexes(b, "FinanceEntry").some((i) => i.type === "normal" && i.fields.map((f) => f.name).join() === "jobId"),
  );

  // Environment guards, prerequisites and a single transaction.
  assert.match(sql, /IF DB_NAME\(\) <> N'OminiDB' THROW/);
  assert.match(sql, /<> 15433 THROW/);
  assert.match(sql, /SET XACT_ABORT ON/);
  assert.match(sql, /COL_LENGTH\('dbo\.FinanceEntry', 'paidOn'\) IS NULL/);
  assert.match(sql, /COL_LENGTH\('dbo\.FinanceEntry', 'jobId'\) IS NOT NULL/);
  assert.doesNotMatch(sql, /^\s*GO\s*$/im);
  assert.doesNotMatch(sql, /ON DELETE CASCADE|ON UPDATE CASCADE|SET NULL|SET DEFAULT/i);
  const code = sql.replace(/^--.*$/gm, "");
  assert.doesNotMatch(
    code,
    /\b(?:FLOAT|REAL|MONEY|SMALLMONEY|DECIMAL|NUMERIC|GRANT|DENY|REVOKE|TRUNCATE|MERGE|INSERT INTO|DISABLE)\b/i,
  );
  assert.doesNotMatch(code, /\bUPDATE \[dbo\]|\bDELETE\s+(?:FROM\s+)?\[dbo\]|\bDROP\b/i);
  // Exactly one new table, created as reviewed.
  assert.equal([...code.matchAll(/CREATE TABLE/g)].length, 1);
  for (const column of [
    "[id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [FinanceJob_id_df] DEFAULT (newid()),",
    "[userId] UNIQUEIDENTIFIER NOT NULL,",
    "[name] NVARCHAR(80) NOT NULL,",
    "[idempotencyKey] UNIQUEIDENTIFIER NOT NULL,",
    "[payloadHash] CHAR(64) NOT NULL,",
    "[createdAt] DATETIME2 NOT NULL CONSTRAINT [FinanceJob_createdAt_df] DEFAULT (sysutcdatetime()),",
    "CONSTRAINT [FinanceJob_pkey] PRIMARY KEY CLUSTERED ([id]),",
    "CONSTRAINT [FinanceJob_userId_idempotencyKey_key] UNIQUE NONCLUSTERED ([userId], [idempotencyKey]),",
    "CONSTRAINT [FinanceJob_name_check] CHECK (LEN([name]) >= 1 AND CHARINDEX(NCHAR(10), [name]) = 0 AND CHARINDEX(NCHAR(13), [name]) = 0),",
    "CONSTRAINT [FinanceJob_hash_check] CHECK (LEN([payloadHash]) = 64)",
  ])
    assert.ok(sql.includes(`    ${column}`), column);
  assert.ok(sql.includes("CREATE NONCLUSTERED INDEX [FinanceJob_userId_createdAt_idx] ON [dbo].[FinanceJob] ([userId], [createdAt]);"));
  assert.ok(sql.includes("ALTER TABLE [dbo].[FinanceJob] ADD CONSTRAINT [FinanceJob_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;"));
  assert.ok(sql.includes("ALTER TABLE [dbo].[FinanceEntry] ADD [jobId] UNIQUEIDENTIFIER NULL;"));
  for (const m of sql.matchAll(/ALTER TABLE \[dbo\]\.\[(\w+)\]/g))
    assert.ok(["FinanceEntry", "FinanceJob"].includes(m[1]), m[1]);
  const statements = [...sql.matchAll(/EXEC sys\.sp_executesql N'((?:''|[^'])*)';/g)].map((m) =>
    m[1].replaceAll("''", "'"),
  );
  assert.equal(statements.length, 6, "Unexpected number of dynamic statements");
  for (const expected of [
    "ALTER TABLE [dbo].[FinanceEntry] ADD CONSTRAINT [FinanceEntry_link_check] CHECK ([requestId] IS NULL OR [jobId] IS NULL);",
    "ALTER TABLE [dbo].[FinanceEntry] ADD CONSTRAINT [FinanceEntry_jobId_fkey] FOREIGN KEY ([jobId]) REFERENCES [dbo].[FinanceJob] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;",
    "CREATE NONCLUSTERED INDEX [FinanceEntry_jobId_idx] ON [dbo].[FinanceEntry] ([jobId]);",
    "CREATE TRIGGER [dbo].[FinanceEntry_JobOwner] ON [dbo].[FinanceEntry] AFTER INSERT AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM inserted i LEFT JOIN [dbo].[FinanceJob] j ON j.[id]=i.[jobId] WHERE i.[jobId] IS NOT NULL AND (j.[id] IS NULL OR j.[userId]<>i.[userId])) THROW 51026, 'An outside service must belong to the same provider.', 1; END",
    "CREATE TRIGGER [dbo].[FinanceJob_PurgeGuard] ON [dbo].[FinanceJob] AFTER DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM deleted j JOIN [dbo].[User] u ON u.[id]=j.[userId] WHERE u.[deletedAt] IS NULL) THROW 51027, 'Outside services are only purged with their account.', 1; END",
  ])
    assert.ok(statements.includes(expected), expected);
  // The immutability trigger keeps every earlier guard and adds the new link.
  const trigger = statements.find((s) =>
    s.startsWith("ALTER TRIGGER [dbo].[FinanceEntry_Immutable] ON [dbo].[FinanceEntry] AFTER UPDATE AS BEGIN SET NOCOUNT ON; "),
  );
  assert.ok(trigger, "Immutable trigger must be altered in place");
  for (const guard of [
    "i.[userId]<>d.[userId]",
    `i.[kind] ${BIN2} <> d.[kind] ${BIN2}`,
    "CONVERT(NVARCHAR(36),i.[requestId])",
    "CONVERT(NVARCHAR(36),i.[jobId])",
    "CONVERT(NVARCHAR(36),i.[groupId])",
    "ISNULL(i.[installment],0)<>ISNULL(d.[installment],0)",
    "ISNULL(i.[installments],0)<>ISNULL(d.[installments],0)",
    "i.[createdAt]<>d.[createdAt]",
    "i.[version]<>d.[version]+1",
  ])
    assert.ok(trigger.includes(guard), guard);
  for (const body of statements.filter((s) => /TRIGGER/.test(s)))
    assert.doesNotMatch(body.slice(body.indexOf(" AS BEGIN ")), /\b(?:INSERT|DELETE FROM|UPDATE \[dbo\])\b/);
  // Every finance trigger, old and new, is confirmed enabled before commit.
  const check = /WHERE \[name\] IN \(([^)]*)\) AND \[is_disabled\] = 1\) THROW 51006/.exec(sql);
  assert.ok(check, "Trigger check missing");
  assert.deepEqual(
    [...check[1].matchAll(/N'(\w+)'/g)].map((m) => m[1]).sort(),
    [...TRIGGERS].sort(),
  );
  assert.ok(sql.indexOf("THROW 51006") < sql.indexOf("COMMIT TRANSACTION"));
  assert.ok(sql.lastIndexOf("EXEC sys.sp_executesql") < sql.indexOf("COMMIT TRANSACTION"));
}

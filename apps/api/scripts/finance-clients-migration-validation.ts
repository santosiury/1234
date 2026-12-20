import assert from "node:assert/strict";
import { getDMMF } from "@prisma/internals";

const BIN2 = "COLLATE Latin1_General_100_BIN2";
const TRIGGERS = [
  "FinanceEntry_RequestOwner",
  "FinanceEntry_JobOwner",
  "FinanceEntry_ClientOwner",
  "FinanceEntry_Immutable",
  "FinanceEntry_PurgeGuard",
  "FinanceRevision_Consistent",
  "FinanceRevision_AppendOnly",
  "FinanceRevision_PurgeGuard",
  "FinanceJob_PurgeGuard",
  "FinanceClient_Immutable",
  "FinanceClient_PurgeGuard",
];

/**
 * Static contract for Phase 3.4 round 5 ("Clientes"). One new table owned by
 * the provider (name and optional CPF/CNPJ, never a phone), one nullable link
 * on FinanceEntry (incomes only) and the same column on its history. No
 * existing row, column or trigger changes. SQL is never executed.
 */
export async function validateFinanceClientsMigration(
  previous: string,
  current: string,
  sql: string,
) {
  const [a, b] = await Promise.all([
    getDMMF({ datamodel: previous }),
    getDMMF({ datamodel: current }),
  ]);
  const names = (doc: typeof a) => doc.datamodel.models.map((m) => m.name).sort();
  assert.deepEqual(names(b), [...names(a), "FinanceClient"].sort(), "Only FinanceClient is new");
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
      .map((f) => f.name)
      .sort();
    const expected =
      model.name === "FinanceEntry"
        ? ["client", "clientId"]
        : model.name === "FinanceEntryRevision"
          ? ["clientId"]
          : model.name === "User"
            ? ["financeClients"]
            : [];
    assert.deepEqual(added, expected, `Unexpected new fields in ${model.name}`);
  }
  for (const model of ["FinanceEntry", "FinanceEntryRevision"]) {
    const field = b.datamodel.models
      .find((m) => m.name === model)!
      .fields.find((f) => f.name === "clientId")!;
    assert.equal(field.type, "String");
    assert.equal(field.nativeType?.[0], "UniqueIdentifier");
    assert.ok(!field.isRequired && !field.hasDefaultValue, `${model}.clientId must be nullable`);
  }
  const client = b.datamodel.models.find((m) => m.name === "FinanceClient")!;
  const shape = Object.fromEntries(
    client.fields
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
    document: "String:VarChar(14):false",
    idempotencyKey: "String:UniqueIdentifier():true",
    payloadHash: "String:Char(64):true",
    version: "Int:():true",
    createdAt: "DateTime:DateTime2():true",
    updatedAt: "DateTime:DateTime2():true",
  });
  assert.ok(
    !client.fields.some((f) => /phone|whats|email|contact/i.test(f.name)),
    "A client never stores contact data",
  );
  for (const relation of client.fields.filter((f) => f.kind === "object" && f.relationFromFields?.length))
    assert.equal(relation.relationOnDelete, "NoAction", relation.name);
  const entry = b.datamodel.models.find((m) => m.name === "FinanceEntry")!;
  assert.equal(entry.fields.find((f) => f.name === "client")!.relationOnDelete, "NoAction");
  const indexes = (doc: typeof a, model: string) =>
    doc.datamodel.indexes.filter((i) => i.model === model);
  for (const model of a.datamodel.models)
    if (model.name !== "FinanceEntry")
      assert.deepEqual(indexes(b, model.name), indexes(a, model.name), model.name);
  assert.equal(indexes(b, "FinanceEntry").length, indexes(a, "FinanceEntry").length + 1);
  assert.ok(
    indexes(b, "FinanceEntry").some((i) => i.type === "normal" && i.fields.map((f) => f.name).join() === "clientId"),
  );

  // Environment guards, prerequisites and a single transaction.
  assert.match(sql, /IF DB_NAME\(\) <> N'OminiDB' THROW/);
  assert.match(sql, /<> 15433 THROW/);
  assert.match(sql, /SET XACT_ABORT ON/);
  assert.match(sql, /COL_LENGTH\('dbo\.FinanceEntry', 'supplierName'\) IS NULL/);
  assert.match(sql, /COL_LENGTH\('dbo\.FinanceEntry', 'clientId'\) IS NOT NULL/);
  assert.match(sql, /OBJECT_ID\(N'\[dbo\]\.\[FinanceClient\]', N'U'\) IS NOT NULL/);
  assert.doesNotMatch(sql, /^\s*GO\s*$/im);
  assert.doesNotMatch(sql, /ON DELETE CASCADE|ON UPDATE CASCADE|SET NULL|SET DEFAULT/i);
  const code = sql.replace(/^--.*$/gm, "");
  assert.doesNotMatch(
    code,
    /\b(?:FLOAT|REAL|MONEY|SMALLMONEY|DECIMAL|NUMERIC|GRANT|DENY|REVOKE|TRUNCATE|MERGE|INSERT INTO|DISABLE)\b/i,
  );
  assert.doesNotMatch(code, /\bUPDATE \[dbo\]|\bDELETE\s+(?:FROM\s+)?\[dbo\]|\bDROP\b/i);
  assert.doesNotMatch(code, /\bALTER\s+TRIGGER\b/i, "Existing triggers are not changed");
  // Exactly one new table, created as reviewed.
  assert.equal([...code.matchAll(/CREATE TABLE/g)].length, 1);
  for (const column of [
    "[id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [FinanceClient_id_df] DEFAULT (newid()),",
    "[userId] UNIQUEIDENTIFIER NOT NULL,",
    "[name] NVARCHAR(80) NOT NULL,",
    "[document] VARCHAR(14) NULL,",
    "[idempotencyKey] UNIQUEIDENTIFIER NOT NULL,",
    "[payloadHash] CHAR(64) NOT NULL,",
    "[version] INT NOT NULL CONSTRAINT [FinanceClient_version_df] DEFAULT (1),",
    "[createdAt] DATETIME2 NOT NULL CONSTRAINT [FinanceClient_createdAt_df] DEFAULT (sysutcdatetime()),",
    "[updatedAt] DATETIME2 NOT NULL CONSTRAINT [FinanceClient_updatedAt_df] DEFAULT (sysutcdatetime()),",
    "CONSTRAINT [FinanceClient_pkey] PRIMARY KEY CLUSTERED ([id]),",
    "CONSTRAINT [FinanceClient_userId_idempotencyKey_key] UNIQUE NONCLUSTERED ([userId], [idempotencyKey]),",
    "CONSTRAINT [FinanceClient_name_check] CHECK (LEN([name]) >= 1 AND CHARINDEX(NCHAR(10), [name]) = 0 AND CHARINDEX(NCHAR(13), [name]) = 0),",
    `CONSTRAINT [FinanceClient_document_check] CHECK ([document] IS NULL OR (DATALENGTH([document]) = 11 AND [document] ${BIN2} NOT LIKE '%[^0-9]%') OR (DATALENGTH([document]) = 14 AND [document] ${BIN2} NOT LIKE '%[^0-9A-Z]%' AND RIGHT([document], 2) ${BIN2} NOT LIKE '%[^0-9]%')),`,
    "CONSTRAINT [FinanceClient_hash_check] CHECK (LEN([payloadHash]) = 64),",
    "CONSTRAINT [FinanceClient_version_check] CHECK ([version] >= 1)",
  ])
    assert.ok(sql.includes(`    ${column}`), column);
  const table = /CREATE TABLE \[dbo\]\.\[FinanceClient\] \(([\s\S]*?)\n\);/.exec(sql);
  assert.ok(table, "FinanceClient table missing");
  assert.equal(table[1].trim().split("\n").length, 15, "Unexpected FinanceClient column or constraint");
  assert.ok(sql.includes("CREATE NONCLUSTERED INDEX [FinanceClient_userId_name_idx] ON [dbo].[FinanceClient] ([userId], [name]);"));
  const plain = [...code.matchAll(/^ALTER TABLE .*$/gm)].map((m) => m[0]);
  assert.deepEqual(plain, [
    "ALTER TABLE [dbo].[FinanceClient] ADD CONSTRAINT [FinanceClient_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;",
    "ALTER TABLE [dbo].[FinanceEntry] ADD [clientId] UNIQUEIDENTIFIER NULL;",
    "ALTER TABLE [dbo].[FinanceEntryRevision] ADD [clientId] UNIQUEIDENTIFIER NULL;",
  ]);
  const statements = [...sql.matchAll(/EXEC sys\.sp_executesql N'((?:''|[^'])*)';/g)].map((m) =>
    m[1].replaceAll("''", "'"),
  );
  assert.deepEqual(statements, [
    "ALTER TABLE [dbo].[FinanceEntry] ADD CONSTRAINT [FinanceEntry_clientId_check] CHECK ([clientId] IS NULL OR [kind] = N'INCOME');",
    "ALTER TABLE [dbo].[FinanceEntry] ADD CONSTRAINT [FinanceEntry_clientId_fkey] FOREIGN KEY ([clientId]) REFERENCES [dbo].[FinanceClient] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;",
    "CREATE NONCLUSTERED INDEX [FinanceEntry_clientId_idx] ON [dbo].[FinanceEntry] ([clientId]);",
    "CREATE TRIGGER [dbo].[FinanceEntry_ClientOwner] ON [dbo].[FinanceEntry] AFTER INSERT, UPDATE AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM inserted i LEFT JOIN [dbo].[FinanceClient] c ON c.[id]=i.[clientId] WHERE i.[clientId] IS NOT NULL AND (c.[id] IS NULL OR c.[userId]<>i.[userId])) THROW 51028, 'A client must belong to the same provider.', 1; END",
    "CREATE TRIGGER [dbo].[FinanceClient_Immutable] ON [dbo].[FinanceClient] AFTER UPDATE AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM inserted i JOIN deleted d ON d.[id]=i.[id] WHERE i.[userId]<>d.[userId] OR i.[idempotencyKey]<>d.[idempotencyKey] OR i.[payloadHash]<>d.[payloadHash] OR i.[createdAt]<>d.[createdAt] OR i.[version]<>d.[version]+1) THROW 51029, 'Owner, key and creation date of a client never change; version moves by one.', 1; END",
    "CREATE TRIGGER [dbo].[FinanceClient_PurgeGuard] ON [dbo].[FinanceClient] AFTER DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM deleted c JOIN [dbo].[User] u ON u.[id]=c.[userId] WHERE u.[deletedAt] IS NULL) THROW 51030, 'Clients are only purged with their account.', 1; END",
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

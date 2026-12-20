import assert from "node:assert/strict";
import { getDMMF } from "@prisma/internals";

const BIN2 = "COLLATE Latin1_General_100_BIN2";
const doc = (column: string) =>
  `CHECK ([${column}] IS NULL OR (DATALENGTH([${column}]) = 11 AND [${column}] ${BIN2} NOT LIKE '%[^0-9]%') OR (DATALENGTH([${column}]) = 14 AND [${column}] ${BIN2} NOT LIKE '%[^0-9A-Z]%' AND RIGHT([${column}], 2) ${BIN2} NOT LIKE '%[^0-9]%'))`;
const line = (column: string) =>
  `CHECK (LEN([${column}]) >= 1 AND CHARINDEX(NCHAR(10), [${column}]) = 0 AND CHARINDEX(NCHAR(13), [${column}]) = 0)`;
export const FINANCE_TRIGGERS = [
  "FinanceEntry_RequestOwner",
  "FinanceEntry_JobOwner",
  "FinanceEntry_ClientOwner",
  "FinanceEntry_ReceiptLock",
  "FinanceEntry_Immutable",
  "FinanceEntry_PurgeGuard",
  "FinanceRevision_Consistent",
  "FinanceRevision_AppendOnly",
  "FinanceRevision_PurgeGuard",
  "FinanceJob_PurgeGuard",
  "FinanceClient_Immutable",
  "FinanceClient_PurgeGuard",
  "FinanceReceipt_Consistent",
  "FinanceReceipt_Immutable",
  "FinanceReceipt_PurgeGuard",
  "FinanceIssuer_Immutable",
  "FinanceIssuer_PurgeGuard",
];

/**
 * Static contract for Phase 3.4 round 6 ("Recibos"). Two new tables owned by
 * the provider: who issues the receipts (never a phone or address) and the
 * receipts themselves, which keep a copy of what they say and are only ever
 * canceled. No existing column, index or trigger changes; one new trigger on
 * FinanceEntry keeps an income as its active receipt says. SQL is never run.
 */
export async function validateFinanceReceiptsMigration(
  previous: string,
  current: string,
  sql: string,
) {
  const [a, b] = await Promise.all([
    getDMMF({ datamodel: previous }),
    getDMMF({ datamodel: current }),
  ]);
  const names = (d: typeof a) => d.datamodel.models.map((m) => m.name).sort();
  assert.deepEqual(
    names(b),
    [...names(a), "FinanceIssuer", "FinanceReceipt"].sort(),
    "Only FinanceIssuer and FinanceReceipt are new",
  );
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
        ? ["receipts"]
        : model.name === "User"
          ? ["financeIssuer", "financeReceipts"]
          : [];
    assert.deepEqual(added, expected, `Unexpected new fields in ${model.name}`);
  }
  const shapeOf = (name: string) =>
    Object.fromEntries(
      b.datamodel.models
        .find((m) => m.name === name)!
        .fields.filter((f) => f.kind === "scalar")
        .map((f) => [
          f.name,
          `${f.type}:${f.nativeType?.[0] ?? ""}(${(f.nativeType?.[1] ?? []).join()}):${f.isRequired}`,
        ]),
    );
  assert.deepEqual(shapeOf("FinanceIssuer"), {
    userId: "String:UniqueIdentifier():true",
    name: "String:NVarChar(120):true",
    document: "String:VarChar(14):false",
    city: "String:NVarChar(100):true",
    state: "String:Char(2):true",
    version: "Int:():true",
    createdAt: "DateTime:DateTime2():true",
    updatedAt: "DateTime:DateTime2():true",
  });
  assert.deepEqual(shapeOf("FinanceReceipt"), {
    id: "String:UniqueIdentifier():true",
    userId: "String:UniqueIdentifier():true",
    entryId: "String:UniqueIdentifier():true",
    number: "Int:():true",
    code: "String:Char(10):true",
    amountCents: "Int:():true",
    paidOn: "DateTime:Date():true",
    description: "String:NVarChar(120):true",
    payerName: "String:NVarChar(80):true",
    payerDocument: "String:VarChar(14):false",
    paymentMethod: "String:NVarChar(16):false",
    issuerName: "String:NVarChar(120):true",
    issuerDocument: "String:VarChar(14):false",
    city: "String:NVarChar(100):true",
    state: "String:Char(2):true",
    issuedAt: "DateTime:DateTime2():true",
    canceledAt: "DateTime:DateTime2():false",
    cancelReason: "String:NVarChar(120):false",
    idempotencyKey: "String:UniqueIdentifier():true",
    payloadHash: "String:Char(64):true",
  });
  for (const name of ["FinanceIssuer", "FinanceReceipt"]) {
    const model = b.datamodel.models.find((m) => m.name === name)!;
    assert.ok(
      !model.fields.some((f) => /phone|whats|email|contact|address|street|cep|zip/i.test(f.name)),
      `${name} never stores contact data or an address`,
    );
    for (const relation of model.fields.filter((f) => f.kind === "object" && f.relationFromFields?.length))
      assert.equal(relation.relationOnDelete, "NoAction", `${name}.${relation.name}`);
  }
  const indexes = (d: typeof a, model: string) => d.datamodel.indexes.filter((i) => i.model === model);
  for (const model of a.datamodel.models)
    assert.deepEqual(indexes(b, model.name), indexes(a, model.name), model.name);
  const receiptIndexes = indexes(b, "FinanceReceipt")
    .map((i) => `${i.type}:${i.fields.map((f) => f.name).join()}`)
    .sort();
  assert.deepEqual(receiptIndexes, [
    "id:id",
    "normal:entryId",
    "unique:code",
    "unique:userId,idempotencyKey",
    "unique:userId,number",
  ]);

  // Environment guards, prerequisites and a single transaction.
  assert.match(sql, /IF DB_NAME\(\) <> N'OminiDB' THROW/);
  assert.match(sql, /<> 15433 THROW/);
  assert.match(sql, /SET XACT_ABORT ON/);
  assert.match(sql, /OBJECT_ID\(N'\[dbo\]\.\[FinanceClient\]', N'U'\) IS NULL OR COL_LENGTH\('dbo\.FinanceEntry', 'clientId'\) IS NULL THROW 51013/);
  assert.match(sql, /OBJECT_ID\(N'\[dbo\]\.\[FinanceReceipt\]', N'U'\) IS NOT NULL/);
  assert.match(sql, /OBJECT_ID\(N'\[dbo\]\.\[FinanceIssuer\]', N'U'\) IS NOT NULL/);
  assert.doesNotMatch(sql, /^\s*GO\s*$/im);
  assert.doesNotMatch(sql, /ON DELETE CASCADE|ON UPDATE CASCADE|SET NULL|SET DEFAULT/i);
  assert.doesNotMatch(sql, /[^\x00-\x7F]/, "Plain ASCII, so any client reads it the same");
  const code = sql.replace(/^--.*$/gm, "");
  assert.doesNotMatch(
    code,
    /\b(?:FLOAT|REAL|MONEY|SMALLMONEY|DECIMAL|NUMERIC|GRANT|DENY|REVOKE|TRUNCATE|MERGE|INSERT INTO|DISABLE)\b/i,
  );
  assert.doesNotMatch(code, /\bUPDATE \[dbo\]|\bDELETE\s+(?:FROM\s+)?\[dbo\]|\bDROP\b/i);
  assert.doesNotMatch(code, /\bALTER\s+TRIGGER\b/i, "Existing triggers are not changed");
  assert.doesNotMatch(code, /ALTER TABLE \[dbo\]\.\[FinanceEntry\]/, "FinanceEntry keeps its columns and constraints");
  assert.equal([...code.matchAll(/CREATE TABLE/g)].length, 2);
  const table = (name: string) => {
    const found = new RegExp(`CREATE TABLE \\[dbo\\]\\.\\[${name}\\] \\(([\\s\\S]*?)\\n\\);`).exec(sql);
    assert.ok(found, `${name} table missing`);
    return found[1].trim().split("\n").map((row) => row.trim().replace(/,$/, ""));
  };
  assert.deepEqual(table("FinanceIssuer"), [
    "[userId] UNIQUEIDENTIFIER NOT NULL",
    "[name] NVARCHAR(120) NOT NULL",
    "[document] VARCHAR(14) NULL",
    "[city] NVARCHAR(100) NOT NULL",
    "[state] CHAR(2) NOT NULL",
    "[version] INT NOT NULL CONSTRAINT [FinanceIssuer_version_df] DEFAULT (1)",
    "[createdAt] DATETIME2 NOT NULL CONSTRAINT [FinanceIssuer_createdAt_df] DEFAULT (sysutcdatetime())",
    "[updatedAt] DATETIME2 NOT NULL CONSTRAINT [FinanceIssuer_updatedAt_df] DEFAULT (sysutcdatetime())",
    "CONSTRAINT [FinanceIssuer_pkey] PRIMARY KEY CLUSTERED ([userId])",
    `CONSTRAINT [FinanceIssuer_name_check] ${line("name")}`,
    `CONSTRAINT [FinanceIssuer_document_check] ${doc("document")}`,
    `CONSTRAINT [FinanceIssuer_city_check] ${line("city")}`,
    `CONSTRAINT [FinanceIssuer_state_check] CHECK ([state] ${BIN2} LIKE '[A-Z][A-Z]')`,
    "CONSTRAINT [FinanceIssuer_version_check] CHECK ([version] >= 1)",
  ]);
  assert.deepEqual(table("FinanceReceipt"), [
    "[id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [FinanceReceipt_id_df] DEFAULT (newid())",
    "[userId] UNIQUEIDENTIFIER NOT NULL",
    "[entryId] UNIQUEIDENTIFIER NOT NULL",
    "[number] INT NOT NULL",
    "[code] CHAR(10) NOT NULL",
    "[amountCents] INT NOT NULL",
    "[paidOn] DATE NOT NULL",
    "[description] NVARCHAR(120) NOT NULL",
    "[payerName] NVARCHAR(80) NOT NULL",
    "[payerDocument] VARCHAR(14) NULL",
    "[paymentMethod] NVARCHAR(16) NULL",
    "[issuerName] NVARCHAR(120) NOT NULL",
    "[issuerDocument] VARCHAR(14) NULL",
    "[city] NVARCHAR(100) NOT NULL",
    "[state] CHAR(2) NOT NULL",
    "[issuedAt] DATETIME2 NOT NULL CONSTRAINT [FinanceReceipt_issuedAt_df] DEFAULT (sysutcdatetime())",
    "[canceledAt] DATETIME2 NULL",
    "[cancelReason] NVARCHAR(120) NULL",
    "[idempotencyKey] UNIQUEIDENTIFIER NOT NULL",
    "[payloadHash] CHAR(64) NOT NULL",
    "CONSTRAINT [FinanceReceipt_pkey] PRIMARY KEY CLUSTERED ([id])",
    "CONSTRAINT [FinanceReceipt_code_key] UNIQUE NONCLUSTERED ([code])",
    "CONSTRAINT [FinanceReceipt_userId_number_key] UNIQUE NONCLUSTERED ([userId], [number])",
    "CONSTRAINT [FinanceReceipt_userId_idempotencyKey_key] UNIQUE NONCLUSTERED ([userId], [idempotencyKey])",
    "CONSTRAINT [FinanceReceipt_number_check] CHECK ([number] >= 1)",
    `CONSTRAINT [FinanceReceipt_code_check] CHECK (DATALENGTH([code]) = 10 AND [code] ${BIN2} NOT LIKE '%[^0-9A-Z]%')`,
    "CONSTRAINT [FinanceReceipt_amount_check] CHECK ([amountCents] > 0)",
    `CONSTRAINT [FinanceReceipt_description_check] ${line("description")}`,
    `CONSTRAINT [FinanceReceipt_payerName_check] ${line("payerName")}`,
    `CONSTRAINT [FinanceReceipt_payerDocument_check] ${doc("payerDocument")}`,
    `CONSTRAINT [FinanceReceipt_paymentMethod_check] CHECK ([paymentMethod] IS NULL OR [paymentMethod] ${BIN2} IN (N'PIX', N'CASH', N'CARD', N'TRANSFER', N'OTHER'))`,
    `CONSTRAINT [FinanceReceipt_issuerName_check] ${line("issuerName")}`,
    `CONSTRAINT [FinanceReceipt_issuerDocument_check] ${doc("issuerDocument")}`,
    `CONSTRAINT [FinanceReceipt_city_check] ${line("city")}`,
    `CONSTRAINT [FinanceReceipt_state_check] CHECK ([state] ${BIN2} LIKE '[A-Z][A-Z]')`,
    `CONSTRAINT [FinanceReceipt_cancel_check] CHECK (([canceledAt] IS NULL AND [cancelReason] IS NULL) OR ([canceledAt] IS NOT NULL AND [canceledAt] >= [issuedAt] AND ([cancelReason] IS NULL OR (LEN([cancelReason]) >= 1 AND CHARINDEX(NCHAR(10), [cancelReason]) = 0 AND CHARINDEX(NCHAR(13), [cancelReason]) = 0))))`,
    "CONSTRAINT [FinanceReceipt_hash_check] CHECK (LEN([payloadHash]) = 64)",
  ]);
  const indexSql = [...code.matchAll(/^CREATE (?:UNIQUE )?NONCLUSTERED INDEX .*$/gm)].map((m) => m[0]);
  assert.deepEqual(indexSql, [
    "CREATE NONCLUSTERED INDEX [FinanceReceipt_entryId_idx] ON [dbo].[FinanceReceipt] ([entryId]);",
    // One active receipt per income; canceled ones stay, with their numbers.
    "CREATE UNIQUE NONCLUSTERED INDEX [FinanceReceipt_active_entry_key] ON [dbo].[FinanceReceipt] ([entryId]) WHERE [canceledAt] IS NULL;",
  ]);
  const plain = [...code.matchAll(/^ALTER TABLE .*$/gm)].map((m) => m[0]);
  assert.deepEqual(plain, [
    "ALTER TABLE [dbo].[FinanceIssuer] ADD CONSTRAINT [FinanceIssuer_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;",
    "ALTER TABLE [dbo].[FinanceReceipt] ADD CONSTRAINT [FinanceReceipt_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;",
    "ALTER TABLE [dbo].[FinanceReceipt] ADD CONSTRAINT [FinanceReceipt_entryId_fkey] FOREIGN KEY ([entryId]) REFERENCES [dbo].[FinanceEntry] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;",
  ]);
  const statements = [...sql.matchAll(/EXEC sys\.sp_executesql N'((?:''|[^'])*)';/g)].map((m) =>
    m[1].replaceAll("''", "'"),
  );
  assert.deepEqual(statements, [
    "CREATE TRIGGER [dbo].[FinanceReceipt_Consistent] ON [dbo].[FinanceReceipt] AFTER INSERT AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM inserted r LEFT JOIN [dbo].[FinanceEntry] e ON e.[id]=r.[entryId] WHERE e.[id] IS NULL OR e.[userId]<>r.[userId] OR e.[kind]<>N'INCOME' OR e.[status]<>N'RECEIVED' OR e.[deletedAt] IS NOT NULL OR e.[amountCents]<>r.[amountCents] OR e.[receivedOn] IS NULL OR e.[receivedOn]<>r.[paidOn] OR r.[canceledAt] IS NOT NULL) THROW 51031, 'A receipt is issued only for a received income of the same provider, with its amount and date.', 1; END",
    "CREATE TRIGGER [dbo].[FinanceReceipt_Immutable] ON [dbo].[FinanceReceipt] AFTER UPDATE AS BEGIN SET NOCOUNT ON; IF UPDATE([id]) OR UPDATE([userId]) OR UPDATE([entryId]) OR UPDATE([number]) OR UPDATE([code]) OR UPDATE([amountCents]) OR UPDATE([paidOn]) OR UPDATE([description]) OR UPDATE([payerName]) OR UPDATE([payerDocument]) OR UPDATE([paymentMethod]) OR UPDATE([issuerName]) OR UPDATE([issuerDocument]) OR UPDATE([city]) OR UPDATE([state]) OR UPDATE([issuedAt]) OR UPDATE([idempotencyKey]) OR UPDATE([payloadHash]) OR EXISTS (SELECT 1 FROM inserted i JOIN deleted d ON d.[id]=i.[id] WHERE d.[canceledAt] IS NOT NULL OR i.[canceledAt] IS NULL) THROW 51032, 'A receipt never changes; it is only canceled, once.', 1; END",
    "CREATE TRIGGER [dbo].[FinanceReceipt_PurgeGuard] ON [dbo].[FinanceReceipt] AFTER DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM deleted r JOIN [dbo].[User] u ON u.[id]=r.[userId] WHERE u.[deletedAt] IS NULL AND (r.[canceledAt] IS NULL OR NOT EXISTS (SELECT 1 FROM [dbo].[FinanceEntry] e WHERE e.[id]=r.[entryId] AND e.[deletedAt] IS NOT NULL AND e.[deletedAt] <= DATEADD(DAY,-30,SYSUTCDATETIME())))) THROW 51033, 'Receipts are only purged with their account, or canceled with an income purged from the trash.', 1; END",
    "CREATE TRIGGER [dbo].[FinanceEntry_ReceiptLock] ON [dbo].[FinanceEntry] AFTER UPDATE AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM inserted i JOIN deleted d ON d.[id]=i.[id] JOIN [dbo].[FinanceReceipt] r ON r.[entryId]=i.[id] AND r.[canceledAt] IS NULL WHERE i.[deletedAt] IS NOT NULL OR NOT EXISTS (SELECT i.[amountCents], i.[status], i.[receivedOn], i.[description], i.[paymentMethod], i.[clientName], i.[clientId] INTERSECT SELECT d.[amountCents], d.[status], d.[receivedOn], d.[description], d.[paymentMethod], d.[clientName], d.[clientId])) THROW 51034, 'An income with an active receipt keeps what the receipt says; cancel the receipt first.', 1; END",
    "CREATE TRIGGER [dbo].[FinanceIssuer_Immutable] ON [dbo].[FinanceIssuer] AFTER UPDATE AS BEGIN SET NOCOUNT ON; IF UPDATE([userId]) OR EXISTS (SELECT 1 FROM inserted i JOIN deleted d ON d.[userId]=i.[userId] WHERE i.[createdAt]<>d.[createdAt] OR i.[version]<>d.[version]+1) THROW 51035, 'Owner and creation date of the receipt data never change; version moves by one.', 1; END",
    "CREATE TRIGGER [dbo].[FinanceIssuer_PurgeGuard] ON [dbo].[FinanceIssuer] AFTER DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM deleted s JOIN [dbo].[User] u ON u.[id]=s.[userId] WHERE u.[deletedAt] IS NULL) THROW 51036, 'Receipt data is only purged with its account.', 1; END",
  ]);
  // Every finance trigger is confirmed enabled before commit.
  const check = /WHERE \[name\] IN \(([^)]*)\) AND \[is_disabled\] = 1\) THROW 51006/.exec(sql);
  assert.ok(check, "Trigger check missing");
  assert.deepEqual(
    [...check[1].matchAll(/N'(\w+)'/g)].map((m) => m[1]).sort(),
    [...FINANCE_TRIGGERS].sort(),
  );
  assert.ok(sql.indexOf("THROW 51006") < sql.indexOf("COMMIT TRANSACTION"));
  assert.ok(sql.lastIndexOf("EXEC sys.sp_executesql") < sql.indexOf("COMMIT TRANSACTION"));
}

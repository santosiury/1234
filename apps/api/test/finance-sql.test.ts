import { test } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { validateUniqueObjectNames } from "../scripts/migration-object-names";
import { validateFinanceMigration } from "../scripts/finance-migration-validation";
import { validateFinancePayablesMigration } from "../scripts/finance-payables-migration-validation";
import { validateFinanceJobsMigration } from "../scripts/finance-jobs-migration-validation";
import { validateFinanceSupplierMigration } from "../scripts/finance-supplier-migration-validation";
import { validateFinanceClientsMigration } from "../scripts/finance-clients-migration-validation";
import { validateFinanceReceiptsMigration } from "../scripts/finance-receipts-migration-validation";

const MIGRATION = "prisma/migrations/20261217000000_finance_ledger/migration.sql";
const PAYABLES = "prisma/migrations/20261218000000_finance_payables/migration.sql";
const LEDGER_SNAPSHOT = "prisma/history/phase34-finance-ledger.prisma.snapshot";
const PAYABLES_SNAPSHOT = "prisma/history/phase34-finance-payables.prisma.snapshot";
const JOBS = "prisma/migrations/20261219000000_finance_jobs/migration.sql";
const JOBS_SNAPSHOT = "prisma/history/phase34-finance-jobs.prisma.snapshot";
const SUPPLIER = "prisma/migrations/20261220000000_finance_supplier/migration.sql";
const SUPPLIER_PERMISSIONS = "../../docs/sql/finance-supplier-permissions.sql";
const SUPPLIER_SNAPSHOT = "prisma/history/phase34-finance-supplier.prisma.snapshot";
const CLIENTS = "prisma/migrations/20261221000000_finance_clients/migration.sql";
const CLIENT_PERMISSIONS = "../../docs/sql/finance-clients-permissions.sql";
const CLIENTS_SNAPSHOT = "prisma/history/phase34-finance-clients.prisma.snapshot";
const RECEIPTS = "prisma/migrations/20261222000000_finance_receipts/migration.sql";
const RECEIPT_PERMISSIONS = "../../docs/sql/finance-receipts-permissions.sql";
const JOB_PERMISSIONS = "../../docs/sql/finance-jobs-permissions.sql";
const PERMISSIONS = "../../docs/sql/finance-runtime-permissions.sql";
const PAYABLE_PERMISSIONS = "../../docs/sql/finance-payables-permissions.sql";
const CHECK = "../../docs/sql/finance-runtime-check.sql";

async function sources() {
  return {
    previous: await readFile(
      "prisma/history/phase31-account-deletion.prisma.snapshot",
      "utf8",
    ),
    current: await readFile(LEDGER_SNAPSHOT, "utf8"),
    sql: await readFile(MIGRATION, "utf8"),
  };
}

test("finance migration only adds the two protected ledger tables", async () => {
  const { previous, current, sql } = await sources();
  await validateFinanceMigration(previous, current, sql);
  const tampered = [
    sql + "\nGO",
    sql.replace("<> 15433 THROW", "<> 1433 THROW"),
    sql.replace("COL_LENGTH('dbo.User', 'deletedAt') IS NULL", "1=0"),
    sql + "\nDELETE FROM [dbo].[FinanceEntry];",
    sql + "\nUPDATE [dbo].[User] SET [isActive] = 0;",
    sql + "\nGRANT SELECT ON OBJECT::[dbo].[FinanceEntry] TO [omini_app];",
    sql.replace("[amountCents] INT NOT NULL,", "[amountCents] DECIMAL(12,2) NOT NULL,"),
    sql.replace("[occurredOn] DATE NOT NULL,", "[occurredOn] DATETIME2 NOT NULL,"),
    sql.replace(
      "CHECK ([amountCents] BETWEEN 1 AND 99999999),\n    CONSTRAINT [FinanceEntry_dates_check]",
      "CHECK ([amountCents] >= 0),\n    CONSTRAINT [FinanceEntry_dates_check]",
    ),
    sql.replace(
      " WHERE [requestId] IS NOT NULL AND [deletedAt] IS NULL;",
      " WHERE [requestId] IS NOT NULL;",
    ),
    sql.replace("N'TAXES', N'OTHER_EXPENSE'", "N'TAXES', N'OTHER_EXPENSE', N'SERVICE'"),
    sql.replace("[dueOn] IS NOT NULL AND [receivedOn] IS NULL)", "[receivedOn] IS NULL)"),
    sql.replace("[clientName] IS NULL AND [requestId] IS NULL)", "[requestId] IS NULL)"),
    sql.replace("CHARINDEX(NCHAR(10), [description]) = 0 AND ", ""),
    sql.replace("([action] <> N'CREATE' OR [version] = 1)", "1=1"),
    sql.replace("r.[providerUserId]<>i.[userId] OR ", ""),
    sql.replace(" OR r.[status] COLLATE Latin1_General_100_BIN2 <> N''COMPLETED''", ""),
    sql.replace(" OR i.[version]<>d.[version]+1", ""),
    sql.replace("i.[userId]<>d.[userId] OR ", ""),
    sql.replace("DATEADD(DAY,-30,SYSUTCDATETIME()))) THROW 51022", "DATEADD(DAY,-1,SYSUTCDATETIME()))) THROW 51022"),
    sql.replace("WHERE u.[deletedAt] IS NULL AND (d.[deletedAt]", "WHERE (d.[deletedAt]"),
    sql.replace(" OR e.[version]<>r.[version]", ""),
    sql.replace("INSTEAD OF UPDATE", "AFTER INSERT"),
    sql.replace(
      "AS BEGIN SET NOCOUNT ON; THROW 51024",
      "AS BEGIN SET NOCOUNT ON; UPDATE [dbo].[FinanceEntry] SET [version]=1; THROW 51024",
    ),
    sql.replace("ON DELETE NO ACTION", "ON DELETE CASCADE"),
    sql.replace(
      "ALTER TABLE [dbo].[FinanceEntry] ADD CONSTRAINT [FinanceEntry_userId_fkey]",
      "ALTER TABLE [dbo].[User] ADD CONSTRAINT [FinanceEntry_userId_fkey]",
    ),
    sql.replace("[description] NVARCHAR(120) NOT NULL,", "[description] NVARCHAR(MAX) NOT NULL,"),
  ];
  for (const [index, changed] of tampered.entries()) {
    assert.notEqual(changed, sql, `tampering #${index} did not apply`);
    await assert.rejects(
      validateFinanceMigration(previous, current, changed),
      `tampering #${index} was accepted`,
    );
  }
});

test("finance schema cannot change existing models beyond back-relations", async () => {
  const { previous, current, sql } = await sources();
  for (const changed of [
    // Line endings follow the checkout: CRLF on Windows, LF in CI.
    current.replace(
      /(  reputationBatches ReputationBatch\[\])(\r?\n)/,
      "$1$2  financeNote String? @db.NVarChar(10)$2",
    ),
    current.replace(/  amountCents   Int(\r?\n)/, "  amountCents   Float$1"),
  ]) {
    assert.notEqual(changed, current);
    await assert.rejects(validateFinanceMigration(previous, changed, sql));
  }
});

test("payables migration adds nullable columns and only backfills paidOn", async () => {
  const previous = await readFile(LEDGER_SNAPSHOT, "utf8");
  const current = await readFile(PAYABLES_SNAPSHOT, "utf8");
  const sql = await readFile(PAYABLES, "utf8");
  await validateFinancePayablesMigration(previous, current, sql);
  const tampered = [
    sql + "\nGO",
    sql.replace("<> 15433 THROW", "<> 1433 THROW"),
    sql.replace("IF DB_NAME() <> N'OminiDB' THROW", "IF 1=0 THROW"),
    sql + "\nDELETE FROM [dbo].[FinanceEntry];",
    sql + "\nUPDATE [dbo].[User] SET [isActive] = 0;",
    sql + "\nGRANT UPDATE ([paidOn]) ON OBJECT::[dbo].[FinanceEntry] TO [omini_app];",
    sql + "\nEXEC sys.sp_executesql N'DISABLE TRIGGER [dbo].[FinanceEntry_PurgeGuard] ON [dbo].[FinanceEntry];';",
    sql.replace("WHERE [kind] = N''EXPENSE'' AND [status] = N''PAID'' AND [paidOn] IS NULL;", "WHERE [paidOn] IS NULL;"),
    sql.replace("SET [paidOn] = [occurredOn]", "SET [paidOn] = [occurredOn], [amountCents] = 1"),
    sql.replace("EXEC sys.sp_executesql N'ENABLE TRIGGER [dbo].[FinanceEntry_Immutable] ON [dbo].[FinanceEntry];';", ""),
    sql.replace(" AND [kind] = N''INCOME'';", ";"),
    sql.replace("N''RECEIVE'', N''PAY'',", "N''RECEIVE'',"),
    sql.replace("[installments] BETWEEN 2 AND 12", "[installments] BETWEEN 1 AND 99"),
    sql.replace("[status] COLLATE Latin1_General_100_BIN2 = N''PENDING'' AND [dueOn] IS NOT NULL AND [paidOn] IS NULL", "[status] COLLATE Latin1_General_100_BIN2 = N''PENDING''"),
    sql.replace(" OR ISNULL(CONVERT(NVARCHAR(36),i.[groupId]),N'''')<>ISNULL(CONVERT(NVARCHAR(36),d.[groupId]),N'''')", ""),
    sql.replace(" OR ISNULL(i.[installments],0)<>ISNULL(d.[installments],0)", ""),
    sql.replace(" OR i.[version]<>d.[version]+1", ""),
    sql.replace("[paidOn] DATE NULL, [groupId]", "[paidOn] DATETIME2 NULL, [groupId]"),
    sql.replace("[installment] SMALLINT NULL", "[installment] FLOAT NULL"),
    sql.replace("[is_disabled] = 1) THROW 51006", "[is_disabled] = 2) THROW 51006"),
  ];
  for (const [index, changed] of tampered.entries()) {
    assert.notEqual(changed, sql, `tampering #${index} did not apply`);
    await assert.rejects(
      validateFinancePayablesMigration(previous, current, changed),
      `tampering #${index} was accepted`,
    );
  }
  // The schema may only gain the reviewed nullable columns.
  for (const changed of [
    current.replace("  paidOn        DateTime?", "  paidOn        DateTime"),
    current.replace(/  amountCents   Int(\r?\n)/, "  amountCents   Float$1"),
  ]) {
    assert.notEqual(changed, current);
    await assert.rejects(validateFinancePayablesMigration(previous, changed, sql));
  }
});

test("outside services migration adds one owned table and a nullable link only", async () => {
  const previous = await readFile(PAYABLES_SNAPSHOT, "utf8");
  const current = await readFile(JOBS_SNAPSHOT, "utf8");
  const sql = await readFile(JOBS, "utf8");
  await validateFinanceJobsMigration(previous, current, sql);
  const tampered = [
    sql + "\nGO",
    sql.replace("<> 15433 THROW", "<> 1433 THROW"),
    sql.replace("IF DB_NAME() <> N'OminiDB' THROW", "IF 1=0 THROW"),
    sql.replace("COL_LENGTH('dbo.FinanceEntry', 'jobId') IS NOT NULL", "1=0"),
    sql + "\nDELETE FROM [dbo].[FinanceEntry];",
    sql + "\nUPDATE [dbo].[FinanceEntry] SET [jobId] = NULL;",
    sql + "\nGRANT SELECT ON OBJECT::[dbo].[FinanceJob] TO [omini_app];",
    sql + "\nEXEC sys.sp_executesql N'DISABLE TRIGGER [dbo].[FinanceEntry_JobOwner] ON [dbo].[FinanceEntry];';",
    sql + "\nEXEC sys.sp_executesql N'DROP INDEX [FinanceEntry_userId_paidOn_idx] ON [dbo].[FinanceEntry];';",
    sql.replace("CHECK ([requestId] IS NULL OR [jobId] IS NULL)", "CHECK (1=1)"),
    sql.replace("FOREIGN KEY ([jobId]) REFERENCES [dbo].[FinanceJob] ([id]) ON DELETE NO ACTION", "FOREIGN KEY ([jobId]) REFERENCES [dbo].[FinanceJob] ([id]) ON DELETE SET NULL"),
    sql.replace("[userId]) REFERENCES [dbo].[User] ([id]) ON DELETE NO ACTION", "[userId]) REFERENCES [dbo].[User] ([id]) ON DELETE CASCADE"),
    sql.replace(" OR j.[userId]<>i.[userId]", ""),
    sql.replace(" OR ISNULL(CONVERT(NVARCHAR(36),i.[jobId]),N'''')<>ISNULL(CONVERT(NVARCHAR(36),d.[jobId]),N'''')", ""),
    sql.replace(" OR ISNULL(CONVERT(NVARCHAR(36),i.[requestId]),N'''')<>ISNULL(CONVERT(NVARCHAR(36),d.[requestId]),N'''')", ""),
    sql.replace(" OR i.[version]<>d.[version]+1", ""),
    sql.replace("WHERE u.[deletedAt] IS NULL) THROW 51027", "WHERE 1=0) THROW 51027"),
    sql.replace("[name] NVARCHAR(80) NOT NULL,", "[name] NVARCHAR(MAX) NOT NULL,"),
    sql.replace("CHARINDEX(NCHAR(10), [name]) = 0 AND ", ""),
    sql.replace("[payloadHash] CHAR(64) NOT NULL,", "[payloadHash] CHAR(64) NULL,"),
    sql.replace("UNIQUE NONCLUSTERED ([userId], [idempotencyKey])", "UNIQUE NONCLUSTERED ([idempotencyKey])"),
    sql.replace("ADD [jobId] UNIQUEIDENTIFIER NULL;", "ADD [jobId] UNIQUEIDENTIFIER NOT NULL;"),
    sql.replace("N'FinanceEntry_JobOwner', N'FinanceEntry_Immutable'", "N'FinanceEntry_Immutable'"),
    sql.replace("[is_disabled] = 1) THROW 51006", "[is_disabled] = 2) THROW 51006"),
  ];
  for (const [index, changed] of tampered.entries()) {
    assert.notEqual(changed, sql, `tampering #${index} did not apply`);
    await assert.rejects(
      validateFinanceJobsMigration(previous, current, changed),
      `tampering #${index} was accepted`,
    );
  }
  // The schema may only gain the reviewed table, link and back-relation.
  for (const changed of [
    current.replace("  jobId         String?                @db.UniqueIdentifier", "  jobId         String                 @db.UniqueIdentifier"),
    current.replace("  name           String         @db.NVarChar(80)", "  name           String         @db.NVarChar(200)"),
    current.replace(/  amountCents   Int(\r?\n)/, "  amountCents   Float$1"),
  ]) {
    assert.notEqual(changed, current);
    await assert.rejects(validateFinanceJobsMigration(previous, changed, sql));
  }
});

test("supplier migration adds one nullable one-line column for expenses and its history", async () => {
  const previous = await readFile(JOBS_SNAPSHOT, "utf8");
  const current = await readFile(SUPPLIER_SNAPSHOT, "utf8");
  const sql = await readFile(SUPPLIER, "utf8");
  await validateFinanceSupplierMigration(previous, current, sql);
  const tampered = [
    sql + "\nGO",
    sql.replace("<> 15433 THROW", "<> 1433 THROW"),
    sql.replace("IF DB_NAME() <> N'OminiDB' THROW", "IF 1=0 THROW"),
    sql.replace("COL_LENGTH('dbo.FinanceEntry', 'supplierName') IS NOT NULL", "1=0"),
    sql.replace("COL_LENGTH('dbo.FinanceEntry', 'jobId') IS NULL", "1=0"),
    sql + "\nUPDATE [dbo].[FinanceEntry] SET [supplierName] = NULL;",
    sql + "\nDELETE FROM [dbo].[FinanceEntryRevision];",
    sql + "\nGRANT UPDATE ([supplierName]) ON OBJECT::[dbo].[FinanceEntry] TO [omini_app];",
    sql + "\nEXEC sys.sp_executesql N'DISABLE TRIGGER [dbo].[FinanceEntry_Immutable] ON [dbo].[FinanceEntry];';",
    sql + "\nEXEC sys.sp_executesql N'ALTER TRIGGER [dbo].[FinanceEntry_Immutable] ON [dbo].[FinanceEntry] AFTER UPDATE AS BEGIN SET NOCOUNT ON; END';",
    sql + "\nEXEC sys.sp_executesql N'DROP INDEX [FinanceEntry_jobId_idx] ON [dbo].[FinanceEntry];';",
    sql.replace("ADD [supplierName] NVARCHAR(80) NULL;", "ADD [supplierName] NVARCHAR(MAX) NULL;"),
    sql.replace("[dbo].[FinanceEntryRevision] ADD [supplierName] NVARCHAR(80) NULL;", "[dbo].[FinanceEntryRevision] ADD [supplierName] NVARCHAR(400) NULL;"),
    sql.replace("([kind] = N''EXPENSE'' AND ", "("),
    sql.replace("CHARINDEX(NCHAR(10), [supplierName]) = 0 AND ", ""),
    sql.replace("CHECK ([supplierName] IS NULL OR (LEN(", "CHECK (1=1 OR (LEN("),
    sql.replace("N'FinanceJob_PurgeGuard') AND [is_disabled]", "N'FinanceRevision_PurgeGuard') AND [is_disabled]"),
    sql.replace("[is_disabled] = 1) THROW 51006", "[is_disabled] = 2) THROW 51006"),
  ];
  for (const [index, changed] of tampered.entries()) {
    assert.notEqual(changed, sql, `tampering #${index} did not apply`);
    await assert.rejects(
      validateFinanceSupplierMigration(previous, current, changed),
      `tampering #${index} was accepted`,
    );
  }
  for (const changed of [
    current.replace("  supplierName  String?                @db.NVarChar(80)", "  supplierName  String                 @db.NVarChar(80)"),
    current.replace("  supplierName   String?      @db.NVarChar(80)", "  supplierName   String?      @db.NVarChar(200)"),
    current.replace("  clientName    String?                @db.NVarChar(80)", "  clientName    String?                @db.NVarChar(120)"),
  ]) {
    assert.notEqual(changed, current);
    await assert.rejects(validateFinanceSupplierMigration(previous, changed, sql));
  }
});

test("clients migration adds one owned table without contact data and a nullable income link", async () => {
  const previous = await readFile(SUPPLIER_SNAPSHOT, "utf8");
  const current = await readFile(CLIENTS_SNAPSHOT, "utf8");
  const sql = await readFile(CLIENTS, "utf8");
  await validateFinanceClientsMigration(previous, current, sql);
  const tampered = [
    sql + "\nGO",
    sql.replace("<> 15433 THROW", "<> 1433 THROW"),
    sql.replace("IF DB_NAME() <> N'OminiDB' THROW", "IF 1=0 THROW"),
    sql.replace("COL_LENGTH('dbo.FinanceEntry', 'supplierName') IS NULL", "1=0"),
    sql.replace("COL_LENGTH('dbo.FinanceEntry', 'clientId') IS NOT NULL", "1=0"),
    sql + "\nUPDATE [dbo].[FinanceEntry] SET [clientId] = NULL;",
    sql + "\nDELETE FROM [dbo].[FinanceClient];",
    sql + "\nGRANT SELECT ON OBJECT::[dbo].[FinanceClient] TO [omini_app];",
    sql + "\nEXEC sys.sp_executesql N'DISABLE TRIGGER [dbo].[FinanceEntry_Immutable] ON [dbo].[FinanceEntry];';",
    sql + "\nEXEC sys.sp_executesql N'ALTER TRIGGER [dbo].[FinanceEntry_Immutable] ON [dbo].[FinanceEntry] AFTER UPDATE AS BEGIN SET NOCOUNT ON; END';",
    sql.replace("    [document] VARCHAR(14) NULL,", "    [document] VARCHAR(14) NULL,\n    [phone] VARCHAR(20) NULL,"),
    sql.replace("[document] VARCHAR(14) NULL,", "[document] VARCHAR(40) NULL,"),
    sql.replace("CHECK ([clientId] IS NULL OR [kind] = N''INCOME'')", "CHECK (1=1)"),
    sql.replace("REFERENCES [dbo].[FinanceClient] ([id]) ON DELETE NO ACTION", "REFERENCES [dbo].[FinanceClient] ([id]) ON DELETE SET NULL"),
    sql.replace("AFTER INSERT, UPDATE AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM inserted i LEFT JOIN [dbo].[FinanceClient]", "AFTER INSERT AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM inserted i LEFT JOIN [dbo].[FinanceClient]"),
    sql.replace(" OR i.[version]<>d.[version]+1) THROW 51029", ") THROW 51029"),
    sql.replace("WHERE u.[deletedAt] IS NULL) THROW 51030", "WHERE 1=0) THROW 51030"),
    sql.replace("AND RIGHT([document], 2) COLLATE Latin1_General_100_BIN2 NOT LIKE '%[^0-9]%'", ""),
    sql.replace("N'FinanceClient_PurgeGuard') AND [is_disabled]", "N'FinanceJob_PurgeGuard') AND [is_disabled]"),
    sql.replace("[is_disabled] = 1) THROW 51006", "[is_disabled] = 2) THROW 51006"),
  ];
  for (const [index, changed] of tampered.entries()) {
    assert.notEqual(changed, sql, `tampering #${index} did not apply`);
    await assert.rejects(
      validateFinanceClientsMigration(previous, current, changed),
      `tampering #${index} was accepted`,
    );
  }
  for (const changed of [
    current.replace("  document       String?        @db.VarChar(14)", "  document       String?        @db.VarChar(14)\n  phone          String?        @db.VarChar(20)"),
    current.replace("  clientId      String?                @db.UniqueIdentifier", "  clientId      String                 @db.UniqueIdentifier"),
    current.replace("  supplierName   String?      @db.NVarChar(80)", "  supplierName   String?      @db.NVarChar(200)"),
  ]) {
    assert.notEqual(changed, current);
    await assert.rejects(validateFinanceClientsMigration(previous, changed, sql));
  }
});

test("receipts migration adds issuer data and receipts that are only ever canceled", async () => {
  const previous = await readFile(CLIENTS_SNAPSHOT, "utf8");
  const current = await readFile("prisma/schema.prisma", "utf8");
  const sql = await readFile(RECEIPTS, "utf8");
  await validateFinanceReceiptsMigration(previous, current, sql);
  const tampered = [
    sql + "\nGO",
    sql.replace("<> 15433 THROW", "<> 1433 THROW"),
    sql.replace("IF DB_NAME() <> N'OminiDB' THROW", "IF 1=0 THROW"),
    sql.replace("COL_LENGTH('dbo.FinanceEntry', 'clientId') IS NULL THROW 51013", "1=0 THROW 51013"),
    sql.replace("OBJECT_ID(N'[dbo].[FinanceReceipt]', N'U') IS NOT NULL", "1=0"),
    sql + "\nUPDATE [dbo].[FinanceEntry] SET [clientId] = NULL;",
    sql + "\nDELETE FROM [dbo].[FinanceReceipt];",
    sql + "\nGRANT SELECT ON OBJECT::[dbo].[FinanceReceipt] TO [omini_app];",
    sql + "\nALTER TABLE [dbo].[FinanceEntry] ADD [receiptId] UNIQUEIDENTIFIER NULL;",
    sql + "\nEXEC sys.sp_executesql N'DISABLE TRIGGER [dbo].[FinanceEntry_Immutable] ON [dbo].[FinanceEntry];';",
    sql.replace("    [city] NVARCHAR(100) NOT NULL,\n    [state] CHAR(2) NOT NULL,\n    [version]", "    [city] NVARCHAR(100) NOT NULL,\n    [state] CHAR(2) NOT NULL,\n    [phone] VARCHAR(20) NULL,\n    [version]"),
    sql.replace("[amountCents] INT NOT NULL,\n    [paidOn]", "[amountCents] DECIMAL(12,2) NOT NULL,\n    [paidOn]"),
    sql.replace("CHECK ([amountCents] > 0)", "CHECK ([amountCents] >= 0)"),
    sql.replace(" WHERE [canceledAt] IS NULL;", ";"),
    sql.replace("CONSTRAINT [FinanceReceipt_userId_number_key] UNIQUE NONCLUSTERED ([userId], [number]),", ""),
    sql.replace("REFERENCES [dbo].[FinanceEntry] ([id]) ON DELETE NO ACTION", "REFERENCES [dbo].[FinanceEntry] ([id]) ON DELETE CASCADE"),
    sql.replace("OR e.[status]<>N''RECEIVED'' ", ""),
    sql.replace("OR e.[amountCents]<>r.[amountCents] ", ""),
    sql.replace(" OR UPDATE([amountCents])", ""),
    sql.replace("WHERE d.[canceledAt] IS NOT NULL OR i.[canceledAt] IS NULL", "WHERE 1=0"),
    sql.replace("AND (r.[canceledAt] IS NULL OR NOT EXISTS", "AND (1=0 OR NOT EXISTS"),
    sql.replace("i.[description], i.[paymentMethod], i.[clientName], i.[clientId] INTERSECT", "i.[description], i.[paymentMethod], i.[clientName], d.[clientId] INTERSECT"),
    sql.replace("WHERE i.[deletedAt] IS NOT NULL OR NOT EXISTS", "WHERE NOT EXISTS"),
    sql.replace(" OR i.[version]<>d.[version]+1) THROW 51035", ") THROW 51035"),
    sql.replace("WHERE u.[deletedAt] IS NULL) THROW 51036", "WHERE 1=0) THROW 51036"),
    sql.replace("N'FinanceEntry_ReceiptLock', N'FinanceEntry_Immutable'", "N'FinanceEntry_Immutable'"),
    sql.replace("[is_disabled] = 1) THROW 51006", "[is_disabled] = 2) THROW 51006"),
  ];
  for (const [index, changed] of tampered.entries()) {
    assert.notEqual(changed, sql, `tampering #${index} did not apply`);
    await assert.rejects(
      validateFinanceReceiptsMigration(previous, current, changed),
      `tampering #${index} was accepted`,
    );
  }
  for (const changed of [
    current.replace("  state     String   @db.Char(2)", "  state     String   @db.Char(2)\n  address   String?  @db.NVarChar(200)"),
    current.replace("  amountCents    Int\r\n  paidOn", "  amountCents    Float\r\n  paidOn").replace("  amountCents    Int\n  paidOn", "  amountCents    Float\n  paidOn"),
    current.replace("  receipts      FinanceReceipt[]", "  receipts      FinanceReceipt[]\n  receiptNote   String?                @db.NVarChar(10)"),
    current.replace("  @@unique([userId, number])", "  @@index([userId, number])"),
  ]) {
    assert.notEqual(changed, current);
    await assert.rejects(validateFinanceReceiptsMigration(previous, changed, sql));
  }
});

test("receipt permissions edit the issuer data and only cancel receipts", async () => {
  const code = (await readFile(RECEIPT_PERMISSIONS, "utf8")).replace(/^--.*$/gm, "");
  assert.match(code, /<> 15433 THROW/);
  assert.match(code, /IS_ROLEMEMBER\(N'db_owner',N'omini_app'\)=1/);
  assert.match(code, /OBJECT_ID\(N'\[dbo\]\.\[FinanceReceipt\]',N'U'\) IS NULL/);
  assert.deepEqual(
    [...code.matchAll(/^(GRANT|DENY|REVOKE)\b[^;]*;/gm)].map((m) => m[0]),
    [
      "GRANT SELECT, INSERT, DELETE ON OBJECT::[dbo].[FinanceIssuer] TO [omini_app];",
      "GRANT UPDATE ([name],[document],[city],[state],[version],[updatedAt]) ON OBJECT::[dbo].[FinanceIssuer] TO [omini_app];",
      "DENY UPDATE ([userId],[createdAt]) ON OBJECT::[dbo].[FinanceIssuer] TO [omini_app];",
      "GRANT SELECT, INSERT, DELETE ON OBJECT::[dbo].[FinanceReceipt] TO [omini_app];",
      "GRANT UPDATE ([canceledAt],[cancelReason]) ON OBJECT::[dbo].[FinanceReceipt] TO [omini_app];",
      "DENY UPDATE ([id],[userId],[entryId],[number],[code],[amountCents],[paidOn],[description],[payerName],[payerDocument],[paymentMethod],[issuerName],[issuerDocument],[city],[state],[issuedAt],[idempotencyKey],[payloadHash]) ON OBJECT::[dbo].[FinanceReceipt] TO [omini_app];",
    ],
  );
  assert.doesNotMatch(code, /FinanceEntry\b/, "No FinanceEntry permission changes");
  assert.doesNotMatch(code, /^\s*(?:INSERT|UPDATE|DELETE|DROP|ALTER|CREATE)\b/im);
});

test("no migration reuses a table, constraint or trigger name that is still in use", async () => {
  const folders = (await readdir("prisma/migrations", { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  const files = await Promise.all(
    folders.map(async (name) => ({ name, sql: await readFile(`prisma/migrations/${name}/migration.sql`, "utf8") })),
  );
  assert.ok(validateUniqueObjectNames(files) > 300);
  const clients = files.find((f) => f.name.endsWith("_finance_clients"))!;
  // The first version of the clients migration reused the ledger's clientName check name (error 2714).
  const reused = clients.sql.replace("[FinanceEntry_clientId_check]", "[FinanceEntry_client_check]");
  assert.throws(
    () => validateUniqueObjectNames(files.map((f) => (f === clients ? { ...f, sql: reused } : f))),
    /creates \[FinanceEntry_client_check\], a name already used by 20261217000000_finance_ledger/,
  );
  // A dropped name may be created again, and re-checking a constraint is not a creation.
  assert.equal(
    validateUniqueObjectNames([
      { name: "1", sql: "CREATE TABLE [dbo].[T] ([a] INT, CONSTRAINT [T_a_check] CHECK ([a] > 0));" },
      {
        name: "2",
        sql: "ALTER TABLE [dbo].[T] DROP CONSTRAINT [T_a_check];\nALTER TABLE [dbo].[T] WITH CHECK ADD CONSTRAINT [T_a_check] CHECK ([a] > 1);\nALTER TABLE [dbo].[T] CHECK CONSTRAINT [T_a_check];",
      },
    ]),
    2,
  );
  // Names compare without case, like the server.
  assert.throws(() =>
    validateUniqueObjectNames([
      { name: "1", sql: "CREATE TRIGGER [dbo].[T_Guard] ON [dbo].[T] AFTER DELETE AS BEGIN SET NOCOUNT ON; END" },
      { name: "2", sql: "ALTER TABLE [dbo].[U] ADD CONSTRAINT [t_guard] CHECK (1 = 1);" },
    ]),
  );
});

test("client permissions allow create, edit name and document, link incomes and purge", async () => {
  const code = (await readFile(CLIENT_PERMISSIONS, "utf8")).replace(/^--.*$/gm, "");
  assert.match(code, /<> 15433 THROW/);
  assert.match(code, /IS_ROLEMEMBER\(N'db_owner',N'omini_app'\)=1/);
  assert.match(code, /OBJECT_ID\(N'\[dbo\]\.\[FinanceClient\]',N'U'\) IS NULL/);
  assert.deepEqual(
    [...code.matchAll(/^(GRANT|DENY|REVOKE)\b[^;]*;/gm)].map((m) => m[0]),
    [
      "GRANT SELECT, INSERT, DELETE ON OBJECT::[dbo].[FinanceClient] TO [omini_app];",
      "GRANT UPDATE ([name],[document],[version],[updatedAt]) ON OBJECT::[dbo].[FinanceClient] TO [omini_app];",
      "DENY UPDATE ([id],[userId],[idempotencyKey],[payloadHash],[createdAt]) ON OBJECT::[dbo].[FinanceClient] TO [omini_app];",
      "GRANT UPDATE ([clientId]) ON OBJECT::[dbo].[FinanceEntry] TO [omini_app];",
    ],
  );
  assert.doesNotMatch(code, /^\s*(?:INSERT|UPDATE|DELETE|DROP|ALTER|CREATE)\b/im);
});

test("supplier permissions only open editing supplierName on the entry", async () => {
  const code = (await readFile(SUPPLIER_PERMISSIONS, "utf8")).replace(/^--.*$/gm, "");
  assert.match(code, /<> 15433 THROW/);
  assert.match(code, /IS_ROLEMEMBER\(N'db_owner',N'omini_app'\)=1/);
  assert.match(code, /COL_LENGTH\('dbo\.FinanceEntry','supplierName'\) IS NULL/);
  assert.deepEqual(
    [...code.matchAll(/^(GRANT|DENY|REVOKE)\b[^;]*;/gm)].map((m) => m[0]),
    ["GRANT UPDATE ([supplierName]) ON OBJECT::[dbo].[FinanceEntry] TO [omini_app];"],
  );
  assert.doesNotMatch(code, /^\s*(?:INSERT|UPDATE|DELETE|DROP|ALTER|CREATE)\b/im);
});

test("outside services permissions allow create and purge, never rename or relink", async () => {
  const code = (await readFile(JOB_PERMISSIONS, "utf8")).replace(/^--.*$/gm, "");
  assert.match(code, /<> 15433 THROW/);
  assert.match(code, /IS_ROLEMEMBER\(N'db_owner',N'omini_app'\)=1/);
  assert.match(code, /COL_LENGTH\('dbo\.FinanceEntry','jobId'\) IS NULL/);
  assert.deepEqual(
    [...code.matchAll(/^(GRANT|DENY|REVOKE)\b[^;]*;/gm)].map((m) => m[0]),
    [
      "GRANT SELECT, INSERT, DELETE ON OBJECT::[dbo].[FinanceJob] TO [omini_app];",
      "DENY UPDATE ON OBJECT::[dbo].[FinanceJob] TO [omini_app];",
      "DENY UPDATE ([jobId]) ON OBJECT::[dbo].[FinanceEntry] TO [omini_app];",
    ],
  );
  assert.doesNotMatch(code, /^\s*(?:INSERT|UPDATE|DELETE|DROP|ALTER|CREATE)\b/im);
});

test("payables permissions only open paidOn and lock the installment group", async () => {
  const code = (await readFile(PAYABLE_PERMISSIONS, "utf8")).replace(/^--.*$/gm, "");
  assert.match(code, /<> 15433 THROW/);
  assert.match(code, /IS_ROLEMEMBER\(N'db_owner',N'omini_app'\)=1/);
  assert.match(code, /COL_LENGTH\('dbo\.FinanceEntry','paidOn'\) IS NULL/);
  assert.deepEqual(
    [...code.matchAll(/^(GRANT|DENY|REVOKE)\b[^;]*;/gm)].map((m) => m[0]),
    [
      "GRANT UPDATE ([paidOn]) ON OBJECT::[dbo].[FinanceEntry] TO [omini_app];",
      "DENY UPDATE ([groupId],[installment],[installments]) ON OBJECT::[dbo].[FinanceEntry] TO [omini_app];",
    ],
  );
  assert.doesNotMatch(code, /^\s*(?:INSERT|UPDATE|DELETE|DROP|ALTER|CREATE)\b/im);
});

test("runtime permissions grant least privilege and never touch other tables", async () => {
  const sql = await readFile(PERMISSIONS, "utf8");
  const code = sql.replace(/^--.*$/gm, "");
  assert.match(code, /<> 15433 THROW/);
  assert.match(code, /IS_ROLEMEMBER\(N'db_owner',N'omini_app'\)=1/);
  assert.match(code, /OBJECT_ID\(N'\[dbo\]\.\[FinanceEntry_PurgeGuard\]',N'TR'\) IS NULL/);
  const statements = [
    ...code.matchAll(/^(GRANT|DENY|REVOKE)\b[^;]*;/gm),
  ].map((m) => m[0]);
  assert.deepEqual(statements, [
    "GRANT SELECT, INSERT, DELETE ON OBJECT::[dbo].[FinanceEntry] TO [omini_app];",
    "GRANT UPDATE ([amountCents],[occurredOn],[description],[category],[paymentMethod],[clientName],[status],[dueOn],[receivedOn],[deletedAt],[version],[updatedAt]) ON OBJECT::[dbo].[FinanceEntry] TO [omini_app];",
    "DENY UPDATE ([id],[userId],[kind],[requestId],[createdAt]) ON OBJECT::[dbo].[FinanceEntry] TO [omini_app];",
    "GRANT SELECT, INSERT, DELETE ON OBJECT::[dbo].[FinanceEntryRevision] TO [omini_app];",
    "DENY UPDATE ON OBJECT::[dbo].[FinanceEntryRevision] TO [omini_app];",
  ]);
  assert.doesNotMatch(code, /^\s*(?:INSERT|UPDATE|DELETE|DROP|ALTER|CREATE)\b/im);
});

test("the runtime check is read only and covers every trigger", async () => {
  const sql = await readFile(CHECK, "utf8");
  const code = sql.replace(/^--.*$/gm, "");
  assert.match(code, /ORIGINAL_LOGIN\(\) <> N'omini_app' THROW/);
  assert.doesNotMatch(
    code,
    /^\s*(?:INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|GRANT|DENY|REVOKE|EXEC)\b/im,
  );
  for (const name of [
    "FinanceEntry_RequestOwner",
    "FinanceEntry_Immutable",
    "FinanceEntry_PurgeGuard",
    "FinanceRevision_Consistent",
    "FinanceRevision_AppendOnly",
    "FinanceRevision_PurgeGuard",
    "FinanceEntry_JobOwner",
    "FinanceJob_PurgeGuard",
    "FinanceEntry_ClientOwner",
    "FinanceClient_Immutable",
    "FinanceClient_PurgeGuard",
    "FinanceEntry_ReceiptLock",
    "FinanceReceipt_Consistent",
    "FinanceReceipt_Immutable",
    "FinanceReceipt_PurgeGuard",
    "FinanceIssuer_Immutable",
    "FinanceIssuer_PurgeGuard",
  ])
    assert.ok(code.includes(`N'${name}'`), name);
  assert.match(code, /IF @triggers<>17 THROW/);
  // Round 6: receipts are only canceled; the issuer data is edited.
  assert.match(code, /N'dbo\.FinanceReceipt',N'UPDATE',N'canceledAt',1/);
  assert.match(code, /N'dbo\.FinanceReceipt',N'UPDATE',N'amountCents',0/);
  assert.match(code, /N'dbo\.FinanceReceipt',N'UPDATE',N'number',0/);
  assert.match(code, /N'dbo\.FinanceIssuer',N'UPDATE',N'document',1/);
  assert.match(code, /N'dbo\.FinanceIssuer',N'UPDATE',N'userId',0/);
  assert.ok(code.includes("OBJECT_ID(N'dbo.FinanceReceipt')"));
  assert.ok(code.includes("OBJECT_ID(N'dbo.FinanceIssuer')"));
  // Round 5: a client is renamed or gets a document, never changes owner;
  // an income may change client; the history never changes.
  assert.match(code, /N'dbo\.FinanceClient',N'UPDATE',N'name',1/);
  assert.match(code, /N'dbo\.FinanceClient',N'UPDATE',N'userId',0/);
  assert.match(code, /N'dbo\.FinanceEntry',N'UPDATE',N'clientId',1/);
  assert.match(code, /N'dbo\.FinanceEntryRevision',N'UPDATE',N'clientId',0/);
  assert.ok(code.includes("OBJECT_ID(N'dbo.FinanceClient')"));
  // Round 3: outside services are never renamed and an entry never relinks.
  for (const [object, column] of [["FinanceJob", "NULL"], ["FinanceEntry", "N'jobId'"]])
    assert.match(code, new RegExp(`N'dbo\\.${object}',N'UPDATE',${column},0`));
  // Round 4: "Onde comprou?" is editable on the entry, never in the history.
  assert.match(code, /N'dbo\.FinanceEntry',N'UPDATE',N'supplierName',1/);
  assert.match(code, /N'dbo\.FinanceEntryRevision',N'UPDATE',N'supplierName',0/);
  // Round 2 columns: paidOn is writable, the installment group never is.
  for (const column of ["paidOn", "groupId", "installment", "installments"])
    assert.ok(code.includes(`N'${column}'`), column);
});

-- Phase 3.4 (round 5): the provider's clients ("Clientes"), picked on an
-- income instead of typing the name, and kept for receipts. Name and,
-- optionally, CPF (11 digits) or CNPJ (14 characters; letters allowed in the
-- first 12 since 2026), without punctuation. Never a phone number.
-- Additive only: one new table owned by the provider, one nullable column on
-- FinanceEntry (incomes only) and on its history, an owner trigger on insert
-- and update, a trigger that keeps a client's owner, key and creation fixed
-- and a purge guard for the new table.
-- No existing row is changed. Statements that use the new columns run through
-- sp_executesql so the whole file compiles as one batch. Never GO.
-- Prepared only. Do not execute without separate environment approval.
SET XACT_ABORT ON;
BEGIN TRY
BEGIN TRANSACTION;
IF DB_NAME() <> N'OminiDB' THROW 51000, 'Expected OminiDB.', 1;
IF COALESCE(CONVERT(INT,CONNECTIONPROPERTY('local_tcp_port')),0) <> 15433 THROW 51001, 'Only isolated test port 15433.', 1;
IF COL_LENGTH('dbo.FinanceEntry', 'supplierName') IS NULL OR COL_LENGTH('dbo.FinanceEntryRevision', 'supplierName') IS NULL THROW 51011, 'Apply the finance supplier migration first.', 1;
IF OBJECT_ID(N'[dbo].[FinanceClient]', N'U') IS NOT NULL OR COL_LENGTH('dbo.FinanceEntry', 'clientId') IS NOT NULL OR COL_LENGTH('dbo.FinanceEntryRevision', 'clientId') IS NOT NULL OR OBJECT_ID(N'[dbo].[FinanceEntry_ClientOwner]', N'TR') IS NOT NULL OR OBJECT_ID(N'[dbo].[FinanceClient_Immutable]', N'TR') IS NOT NULL OR OBJECT_ID(N'[dbo].[FinanceClient_PurgeGuard]', N'TR') IS NOT NULL THROW 51012, 'Finance client objects exist; inspect migration history.', 1;
CREATE TABLE [dbo].[FinanceClient] (
    [id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [FinanceClient_id_df] DEFAULT (newid()),
    [userId] UNIQUEIDENTIFIER NOT NULL,
    [name] NVARCHAR(80) NOT NULL,
    [document] VARCHAR(14) NULL,
    [idempotencyKey] UNIQUEIDENTIFIER NOT NULL,
    [payloadHash] CHAR(64) NOT NULL,
    [version] INT NOT NULL CONSTRAINT [FinanceClient_version_df] DEFAULT (1),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [FinanceClient_createdAt_df] DEFAULT (sysutcdatetime()),
    [updatedAt] DATETIME2 NOT NULL CONSTRAINT [FinanceClient_updatedAt_df] DEFAULT (sysutcdatetime()),
    CONSTRAINT [FinanceClient_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [FinanceClient_userId_idempotencyKey_key] UNIQUE NONCLUSTERED ([userId], [idempotencyKey]),
    CONSTRAINT [FinanceClient_name_check] CHECK (LEN([name]) >= 1 AND CHARINDEX(NCHAR(10), [name]) = 0 AND CHARINDEX(NCHAR(13), [name]) = 0),
    CONSTRAINT [FinanceClient_document_check] CHECK ([document] IS NULL OR (DATALENGTH([document]) = 11 AND [document] COLLATE Latin1_General_100_BIN2 NOT LIKE '%[^0-9]%') OR (DATALENGTH([document]) = 14 AND [document] COLLATE Latin1_General_100_BIN2 NOT LIKE '%[^0-9A-Z]%' AND RIGHT([document], 2) COLLATE Latin1_General_100_BIN2 NOT LIKE '%[^0-9]%')),
    CONSTRAINT [FinanceClient_hash_check] CHECK (LEN([payloadHash]) = 64),
    CONSTRAINT [FinanceClient_version_check] CHECK ([version] >= 1)
);
CREATE NONCLUSTERED INDEX [FinanceClient_userId_name_idx] ON [dbo].[FinanceClient] ([userId], [name]);
ALTER TABLE [dbo].[FinanceClient] ADD CONSTRAINT [FinanceClient_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE [dbo].[FinanceEntry] ADD [clientId] UNIQUEIDENTIFIER NULL;
ALTER TABLE [dbo].[FinanceEntryRevision] ADD [clientId] UNIQUEIDENTIFIER NULL;
EXEC sys.sp_executesql N'ALTER TABLE [dbo].[FinanceEntry] ADD CONSTRAINT [FinanceEntry_clientId_check] CHECK ([clientId] IS NULL OR [kind] = N''INCOME'');';
EXEC sys.sp_executesql N'ALTER TABLE [dbo].[FinanceEntry] ADD CONSTRAINT [FinanceEntry_clientId_fkey] FOREIGN KEY ([clientId]) REFERENCES [dbo].[FinanceClient] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;';
EXEC sys.sp_executesql N'CREATE NONCLUSTERED INDEX [FinanceEntry_clientId_idx] ON [dbo].[FinanceEntry] ([clientId]);';
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[FinanceEntry_ClientOwner] ON [dbo].[FinanceEntry] AFTER INSERT, UPDATE AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM inserted i LEFT JOIN [dbo].[FinanceClient] c ON c.[id]=i.[clientId] WHERE i.[clientId] IS NOT NULL AND (c.[id] IS NULL OR c.[userId]<>i.[userId])) THROW 51028, ''A client must belong to the same provider.'', 1; END';
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[FinanceClient_Immutable] ON [dbo].[FinanceClient] AFTER UPDATE AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM inserted i JOIN deleted d ON d.[id]=i.[id] WHERE i.[userId]<>d.[userId] OR i.[idempotencyKey]<>d.[idempotencyKey] OR i.[payloadHash]<>d.[payloadHash] OR i.[createdAt]<>d.[createdAt] OR i.[version]<>d.[version]+1) THROW 51029, ''Owner, key and creation date of a client never change; version moves by one.'', 1; END';
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[FinanceClient_PurgeGuard] ON [dbo].[FinanceClient] AFTER DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM deleted c JOIN [dbo].[User] u ON u.[id]=c.[userId] WHERE u.[deletedAt] IS NULL) THROW 51030, ''Clients are only purged with their account.'', 1; END';
IF EXISTS (SELECT 1 FROM sys.triggers WHERE [name] IN (N'FinanceEntry_RequestOwner', N'FinanceEntry_JobOwner', N'FinanceEntry_ClientOwner', N'FinanceEntry_Immutable', N'FinanceEntry_PurgeGuard', N'FinanceRevision_Consistent', N'FinanceRevision_AppendOnly', N'FinanceRevision_PurgeGuard', N'FinanceJob_PurgeGuard', N'FinanceClient_Immutable', N'FinanceClient_PurgeGuard') AND [is_disabled] = 1) THROW 51006, 'Every finance trigger must stay enabled.', 1;
COMMIT TRANSACTION;
END TRY
BEGIN CATCH
IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
THROW;
END CATCH;

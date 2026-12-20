-- Phase 3.4 (round 3): services done outside the app ("serviço de fora do
-- app"), so income and expenses can be grouped and the provider sees how much
-- was left. Additive only: one new table owned by the provider, one nullable
-- column on FinanceEntry, a CHECK that an entry links to a request OR to an
-- outside service (never both), an owner trigger, the immutability trigger
-- extended to the new link and a purge guard for the new table.
-- No existing row is changed. Statements that use the new column run through
-- sp_executesql so the whole file compiles as one batch. Never GO.
-- Prepared only. Do not execute without separate environment approval.
SET XACT_ABORT ON;
BEGIN TRY
BEGIN TRANSACTION;
IF DB_NAME() <> N'OminiDB' THROW 51000, 'Expected OminiDB.', 1;
IF COALESCE(CONVERT(INT,CONNECTIONPROPERTY('local_tcp_port')),0) <> 15433 THROW 51001, 'Only isolated test port 15433.', 1;
IF COL_LENGTH('dbo.FinanceEntry', 'paidOn') IS NULL OR OBJECT_ID(N'[dbo].[FinanceEntry_Immutable]', N'TR') IS NULL THROW 51007, 'Apply the finance payables migration first.', 1;
IF OBJECT_ID(N'[dbo].[FinanceJob]', N'U') IS NOT NULL OR COL_LENGTH('dbo.FinanceEntry', 'jobId') IS NOT NULL OR OBJECT_ID(N'[dbo].[FinanceEntry_JobOwner]', N'TR') IS NOT NULL OR OBJECT_ID(N'[dbo].[FinanceJob_PurgeGuard]', N'TR') IS NOT NULL THROW 51008, 'Finance job objects exist; inspect migration history.', 1;
CREATE TABLE [dbo].[FinanceJob] (
    [id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [FinanceJob_id_df] DEFAULT (newid()),
    [userId] UNIQUEIDENTIFIER NOT NULL,
    [name] NVARCHAR(80) NOT NULL,
    [idempotencyKey] UNIQUEIDENTIFIER NOT NULL,
    [payloadHash] CHAR(64) NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [FinanceJob_createdAt_df] DEFAULT (sysutcdatetime()),
    CONSTRAINT [FinanceJob_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [FinanceJob_userId_idempotencyKey_key] UNIQUE NONCLUSTERED ([userId], [idempotencyKey]),
    CONSTRAINT [FinanceJob_name_check] CHECK (LEN([name]) >= 1 AND CHARINDEX(NCHAR(10), [name]) = 0 AND CHARINDEX(NCHAR(13), [name]) = 0),
    CONSTRAINT [FinanceJob_hash_check] CHECK (LEN([payloadHash]) = 64)
);
CREATE NONCLUSTERED INDEX [FinanceJob_userId_createdAt_idx] ON [dbo].[FinanceJob] ([userId], [createdAt]);
ALTER TABLE [dbo].[FinanceJob] ADD CONSTRAINT [FinanceJob_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE [dbo].[FinanceEntry] ADD [jobId] UNIQUEIDENTIFIER NULL;
EXEC sys.sp_executesql N'ALTER TABLE [dbo].[FinanceEntry] ADD CONSTRAINT [FinanceEntry_link_check] CHECK ([requestId] IS NULL OR [jobId] IS NULL);';
EXEC sys.sp_executesql N'ALTER TABLE [dbo].[FinanceEntry] ADD CONSTRAINT [FinanceEntry_jobId_fkey] FOREIGN KEY ([jobId]) REFERENCES [dbo].[FinanceJob] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;';
EXEC sys.sp_executesql N'CREATE NONCLUSTERED INDEX [FinanceEntry_jobId_idx] ON [dbo].[FinanceEntry] ([jobId]);';
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[FinanceEntry_JobOwner] ON [dbo].[FinanceEntry] AFTER INSERT AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM inserted i LEFT JOIN [dbo].[FinanceJob] j ON j.[id]=i.[jobId] WHERE i.[jobId] IS NOT NULL AND (j.[id] IS NULL OR j.[userId]<>i.[userId])) THROW 51026, ''An outside service must belong to the same provider.'', 1; END';
EXEC sys.sp_executesql N'ALTER TRIGGER [dbo].[FinanceEntry_Immutable] ON [dbo].[FinanceEntry] AFTER UPDATE AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM inserted i JOIN deleted d ON d.[id]=i.[id] WHERE i.[userId]<>d.[userId] OR i.[kind] COLLATE Latin1_General_100_BIN2 <> d.[kind] COLLATE Latin1_General_100_BIN2 OR ISNULL(CONVERT(NVARCHAR(36),i.[requestId]),N'''')<>ISNULL(CONVERT(NVARCHAR(36),d.[requestId]),N'''') OR ISNULL(CONVERT(NVARCHAR(36),i.[jobId]),N'''')<>ISNULL(CONVERT(NVARCHAR(36),d.[jobId]),N'''') OR ISNULL(CONVERT(NVARCHAR(36),i.[groupId]),N'''')<>ISNULL(CONVERT(NVARCHAR(36),d.[groupId]),N'''') OR ISNULL(i.[installment],0)<>ISNULL(d.[installment],0) OR ISNULL(i.[installments],0)<>ISNULL(d.[installments],0) OR i.[createdAt]<>d.[createdAt] OR i.[version]<>d.[version]+1) THROW 51021, ''Owner, kind, request, outside service, installment group and creation date never change; version moves by one.'', 1; END';
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[FinanceJob_PurgeGuard] ON [dbo].[FinanceJob] AFTER DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM deleted j JOIN [dbo].[User] u ON u.[id]=j.[userId] WHERE u.[deletedAt] IS NULL) THROW 51027, ''Outside services are only purged with their account.'', 1; END';
IF EXISTS (SELECT 1 FROM sys.triggers WHERE [name] IN (N'FinanceEntry_RequestOwner', N'FinanceEntry_JobOwner', N'FinanceEntry_Immutable', N'FinanceEntry_PurgeGuard', N'FinanceRevision_Consistent', N'FinanceRevision_AppendOnly', N'FinanceRevision_PurgeGuard', N'FinanceJob_PurgeGuard') AND [is_disabled] = 1) THROW 51006, 'Every finance trigger must stay enabled.', 1;
COMMIT TRANSACTION;
END TRY
BEGIN CATCH
IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
THROW;
END CATCH;

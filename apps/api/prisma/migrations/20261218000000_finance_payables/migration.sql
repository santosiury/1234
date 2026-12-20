-- Phase 3.4 (round 2): payables, installments and expenses linked to a
-- completed request ("lucro por serviço").
-- Only the two finance tables change: new nullable columns, revised CHECK
-- constraints, one revised filtered index and the immutability trigger.
-- Existing paid expenses get paidOn = occurredOn (cash basis); that one-off
-- backfill runs with the immutability trigger briefly disabled inside this
-- transaction and the trigger is re-enabled before commit.
-- Statements that use the new columns run through sp_executesql so the
-- whole file compiles as one batch. Never GO.
-- Prepared only. Do not execute without separate environment approval.
SET XACT_ABORT ON;
BEGIN TRY
BEGIN TRANSACTION;
IF DB_NAME() <> N'OminiDB' THROW 51000, 'Expected OminiDB.', 1;
IF COALESCE(CONVERT(INT,CONNECTIONPROPERTY('local_tcp_port')),0) <> 15433 THROW 51001, 'Only isolated test port 15433.', 1;
IF OBJECT_ID(N'[dbo].[FinanceEntry]', N'U') IS NULL OR OBJECT_ID(N'[dbo].[FinanceEntryRevision]', N'U') IS NULL OR OBJECT_ID(N'[dbo].[FinanceEntry_Immutable]', N'TR') IS NULL THROW 51004, 'Apply the finance ledger migration first.', 1;
IF COL_LENGTH('dbo.FinanceEntry', 'paidOn') IS NOT NULL OR COL_LENGTH('dbo.FinanceEntry', 'groupId') IS NOT NULL OR COL_LENGTH('dbo.FinanceEntryRevision', 'paidOn') IS NOT NULL THROW 51005, 'Finance payables columns exist; inspect migration history.', 1;
ALTER TABLE [dbo].[FinanceEntry] ADD [paidOn] DATE NULL, [groupId] UNIQUEIDENTIFIER NULL, [installment] SMALLINT NULL, [installments] SMALLINT NULL;
ALTER TABLE [dbo].[FinanceEntryRevision] ADD [paidOn] DATE NULL;
-- One-off backfill: paid expenses were paid on the day they happened.
EXEC sys.sp_executesql N'DISABLE TRIGGER [dbo].[FinanceEntry_Immutable] ON [dbo].[FinanceEntry]; UPDATE [dbo].[FinanceEntry] SET [paidOn] = [occurredOn] WHERE [kind] = N''EXPENSE'' AND [status] = N''PAID'' AND [paidOn] IS NULL; ENABLE TRIGGER [dbo].[FinanceEntry_Immutable] ON [dbo].[FinanceEntry];';
EXEC sys.sp_executesql N'ALTER TABLE [dbo].[FinanceEntry] DROP CONSTRAINT [FinanceEntry_status_check];';
EXEC sys.sp_executesql N'ALTER TABLE [dbo].[FinanceEntry] ADD CONSTRAINT [FinanceEntry_status_check] CHECK (([kind] = N''EXPENSE'' AND [receivedOn] IS NULL AND [clientName] IS NULL AND (([status] COLLATE Latin1_General_100_BIN2 = N''PAID'' AND [paidOn] IS NOT NULL) OR ([status] COLLATE Latin1_General_100_BIN2 = N''PENDING'' AND [dueOn] IS NOT NULL AND [paidOn] IS NULL))) OR ([kind] = N''INCOME'' AND [paidOn] IS NULL AND (([status] COLLATE Latin1_General_100_BIN2 = N''RECEIVED'' AND [receivedOn] IS NOT NULL) OR ([status] COLLATE Latin1_General_100_BIN2 = N''PENDING'' AND [dueOn] IS NOT NULL AND [receivedOn] IS NULL))));';
EXEC sys.sp_executesql N'ALTER TABLE [dbo].[FinanceEntry] ADD CONSTRAINT [FinanceEntry_paid_check] CHECK ([paidOn] IS NULL OR [paidOn] BETWEEN ''2000-01-01'' AND ''2099-12-31'');';
EXEC sys.sp_executesql N'ALTER TABLE [dbo].[FinanceEntry] ADD CONSTRAINT [FinanceEntry_installment_check] CHECK (([groupId] IS NULL AND [installment] IS NULL AND [installments] IS NULL) OR ([groupId] IS NOT NULL AND [kind] = N''EXPENSE'' AND [installments] BETWEEN 2 AND 12 AND [installment] BETWEEN 1 AND [installments]));';
EXEC sys.sp_executesql N'ALTER TABLE [dbo].[FinanceEntryRevision] DROP CONSTRAINT [FinanceEntryRevision_action_check];';
EXEC sys.sp_executesql N'ALTER TABLE [dbo].[FinanceEntryRevision] ADD CONSTRAINT [FinanceEntryRevision_action_check] CHECK ([action] COLLATE Latin1_General_100_BIN2 IN (N''CREATE'', N''UPDATE'', N''RECEIVE'', N''PAY'', N''DELETE'', N''RESTORE''));';
-- Still one active income per request; expenses of the same request are many.
EXEC sys.sp_executesql N'DROP INDEX [FinanceEntry_active_request_key] ON [dbo].[FinanceEntry];';
EXEC sys.sp_executesql N'CREATE UNIQUE NONCLUSTERED INDEX [FinanceEntry_active_request_key] ON [dbo].[FinanceEntry] ([requestId]) WHERE [requestId] IS NOT NULL AND [deletedAt] IS NULL AND [kind] = N''INCOME'';';
EXEC sys.sp_executesql N'CREATE NONCLUSTERED INDEX [FinanceEntry_userId_paidOn_idx] ON [dbo].[FinanceEntry] ([userId], [paidOn]);';
EXEC sys.sp_executesql N'ALTER TRIGGER [dbo].[FinanceEntry_Immutable] ON [dbo].[FinanceEntry] AFTER UPDATE AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM inserted i JOIN deleted d ON d.[id]=i.[id] WHERE i.[userId]<>d.[userId] OR i.[kind] COLLATE Latin1_General_100_BIN2 <> d.[kind] COLLATE Latin1_General_100_BIN2 OR ISNULL(CONVERT(NVARCHAR(36),i.[requestId]),N'''')<>ISNULL(CONVERT(NVARCHAR(36),d.[requestId]),N'''') OR ISNULL(CONVERT(NVARCHAR(36),i.[groupId]),N'''')<>ISNULL(CONVERT(NVARCHAR(36),d.[groupId]),N'''') OR ISNULL(i.[installment],0)<>ISNULL(d.[installment],0) OR ISNULL(i.[installments],0)<>ISNULL(d.[installments],0) OR i.[createdAt]<>d.[createdAt] OR i.[version]<>d.[version]+1) THROW 51021, ''Owner, kind, request, installment group and creation date never change; version moves by one.'', 1; END';
EXEC sys.sp_executesql N'ENABLE TRIGGER [dbo].[FinanceEntry_Immutable] ON [dbo].[FinanceEntry];';
IF EXISTS (SELECT 1 FROM sys.triggers WHERE [name] IN (N'FinanceEntry_RequestOwner', N'FinanceEntry_Immutable', N'FinanceEntry_PurgeGuard', N'FinanceRevision_Consistent', N'FinanceRevision_AppendOnly', N'FinanceRevision_PurgeGuard') AND [is_disabled] = 1) THROW 51006, 'Every finance trigger must stay enabled.', 1;
COMMIT TRANSACTION;
END TRY
BEGIN CATCH
IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
THROW;
END CATCH;

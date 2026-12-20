-- Phase 3.4 (round 4): "Onde comprou?" on expenses, so a bill to pay shows
-- where it is owed (a hardware store, a building materials shop).
-- Additive only: one nullable column on FinanceEntry (expenses only, one line)
-- and the same column on FinanceEntryRevision so the history keeps it.
-- No existing row is changed. Statements that use the new columns run through
-- sp_executesql so the whole file compiles as one batch. Never GO.
-- Prepared only. Do not execute without separate environment approval.
SET XACT_ABORT ON;
BEGIN TRY
BEGIN TRANSACTION;
IF DB_NAME() <> N'OminiDB' THROW 51000, 'Expected OminiDB.', 1;
IF COALESCE(CONVERT(INT,CONNECTIONPROPERTY('local_tcp_port')),0) <> 15433 THROW 51001, 'Only isolated test port 15433.', 1;
IF COL_LENGTH('dbo.FinanceEntry', 'jobId') IS NULL OR OBJECT_ID(N'[dbo].[FinanceJob_PurgeGuard]', N'TR') IS NULL THROW 51009, 'Apply the finance jobs migration first.', 1;
IF COL_LENGTH('dbo.FinanceEntry', 'supplierName') IS NOT NULL OR COL_LENGTH('dbo.FinanceEntryRevision', 'supplierName') IS NOT NULL THROW 51010, 'Finance supplier columns exist; inspect migration history.', 1;
ALTER TABLE [dbo].[FinanceEntry] ADD [supplierName] NVARCHAR(80) NULL;
ALTER TABLE [dbo].[FinanceEntryRevision] ADD [supplierName] NVARCHAR(80) NULL;
EXEC sys.sp_executesql N'ALTER TABLE [dbo].[FinanceEntry] ADD CONSTRAINT [FinanceEntry_supplier_check] CHECK ([supplierName] IS NULL OR ([kind] = N''EXPENSE'' AND LEN([supplierName]) >= 1 AND CHARINDEX(NCHAR(10), [supplierName]) = 0 AND CHARINDEX(NCHAR(13), [supplierName]) = 0));';
EXEC sys.sp_executesql N'ALTER TABLE [dbo].[FinanceEntryRevision] ADD CONSTRAINT [FinanceEntryRevision_supplier_check] CHECK ([supplierName] IS NULL OR (LEN([supplierName]) >= 1 AND CHARINDEX(NCHAR(10), [supplierName]) = 0 AND CHARINDEX(NCHAR(13), [supplierName]) = 0));';
IF EXISTS (SELECT 1 FROM sys.triggers WHERE [name] IN (N'FinanceEntry_RequestOwner', N'FinanceEntry_JobOwner', N'FinanceEntry_Immutable', N'FinanceEntry_PurgeGuard', N'FinanceRevision_Consistent', N'FinanceRevision_AppendOnly', N'FinanceRevision_PurgeGuard', N'FinanceJob_PurgeGuard') AND [is_disabled] = 1) THROW 51006, 'Every finance trigger must stay enabled.', 1;
COMMIT TRANSACTION;
END TRY
BEGIN CATCH
IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
THROW;
END CATCH;

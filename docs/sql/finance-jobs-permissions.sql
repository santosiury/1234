-- PREPARED ONLY: execute separately after authorization for OMINI_TEST (port 15433),
-- after the 20261219000000_finance_jobs migration.
-- Phase 3.4, round 3 (services done outside the app). The runtime principal
-- creates and reads the provider's outside services and deletes them only
-- with the account (FinanceJob_PurgeGuard refuses every other delete). A
-- service is never renamed, so UPDATE is denied. The new FinanceEntry.jobId
-- link is written only on INSERT (already granted at table level) and is
-- denied for UPDATE; the FinanceEntry_Immutable trigger refuses changes too.
SET XACT_ABORT ON;
BEGIN TRY
BEGIN TRANSACTION;
IF DB_NAME() <> N'OminiDB' THROW 51050, 'Expected OminiDB.', 1;
IF COALESCE(CONVERT(INT,CONNECTIONPROPERTY('local_tcp_port')),0) <> 15433 THROW 51051, 'Only isolated test port 15433.', 1;
IF DATABASE_PRINCIPAL_ID(N'omini_app') IS NULL THROW 51052, 'Runtime principal missing.', 1;
IF IS_ROLEMEMBER(N'db_owner',N'omini_app')=1 OR IS_ROLEMEMBER(N'db_datawriter',N'omini_app')=1 THROW 51053, 'Review inherited broad roles first.', 1;
IF OBJECT_ID(N'[dbo].[FinanceJob]',N'U') IS NULL OR COL_LENGTH('dbo.FinanceEntry','jobId') IS NULL OR OBJECT_ID(N'[dbo].[FinanceJob_PurgeGuard]',N'TR') IS NULL THROW 51054, 'Apply the finance jobs migration first.', 1;
GRANT SELECT, INSERT, DELETE ON OBJECT::[dbo].[FinanceJob] TO [omini_app];
DENY UPDATE ON OBJECT::[dbo].[FinanceJob] TO [omini_app];
DENY UPDATE ([jobId]) ON OBJECT::[dbo].[FinanceEntry] TO [omini_app];
COMMIT TRANSACTION;
END TRY
BEGIN CATCH
IF @@TRANCOUNT>0 ROLLBACK TRANSACTION;
THROW;
END CATCH;

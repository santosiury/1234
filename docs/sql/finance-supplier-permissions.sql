-- PREPARED ONLY: execute separately after authorization for OMINI_TEST (port 15433),
-- after the 20261220000000_finance_supplier migration.
-- Phase 3.4, round 4 ("Onde comprou?"). Column-level UPDATE grants do not
-- cover new columns, so the runtime principal gets UPDATE on
-- FinanceEntry.supplierName (editing an expense). FinanceEntryRevision keeps
-- its table-level DENY UPDATE, which already covers the new column.
-- INSERT on both tables is already granted at table level.
SET XACT_ABORT ON;
BEGIN TRY
BEGIN TRANSACTION;
IF DB_NAME() <> N'OminiDB' THROW 51055, 'Expected OminiDB.', 1;
IF COALESCE(CONVERT(INT,CONNECTIONPROPERTY('local_tcp_port')),0) <> 15433 THROW 51056, 'Only isolated test port 15433.', 1;
IF DATABASE_PRINCIPAL_ID(N'omini_app') IS NULL THROW 51057, 'Runtime principal missing.', 1;
IF IS_ROLEMEMBER(N'db_owner',N'omini_app')=1 OR IS_ROLEMEMBER(N'db_datawriter',N'omini_app')=1 THROW 51058, 'Review inherited broad roles first.', 1;
IF COL_LENGTH('dbo.FinanceEntry','supplierName') IS NULL OR COL_LENGTH('dbo.FinanceEntryRevision','supplierName') IS NULL THROW 51059, 'Apply the finance supplier migration first.', 1;
GRANT UPDATE ([supplierName]) ON OBJECT::[dbo].[FinanceEntry] TO [omini_app];
COMMIT TRANSACTION;
END TRY
BEGIN CATCH
IF @@TRANCOUNT>0 ROLLBACK TRANSACTION;
THROW;
END CATCH;

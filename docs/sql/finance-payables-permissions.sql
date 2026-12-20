-- PREPARED ONLY: execute separately after authorization for OMINI_TEST (port 15433),
-- after the 20261218000000_finance_payables migration.
-- Phase 3.4, round 2. Column-level UPDATE grants do not cover new columns,
-- so the runtime principal gets UPDATE on [paidOn] (marking a payable as
-- paid). The installment group columns are written only on INSERT and are
-- denied for UPDATE; the FinanceEntry_Immutable trigger refuses changes too.
-- INSERT on both tables is already granted at table level.
SET XACT_ABORT ON;
BEGIN TRY
BEGIN TRANSACTION;
IF DB_NAME() <> N'OminiDB' THROW 51045, 'Expected OminiDB.', 1;
IF COALESCE(CONVERT(INT,CONNECTIONPROPERTY('local_tcp_port')),0) <> 15433 THROW 51046, 'Only isolated test port 15433.', 1;
IF DATABASE_PRINCIPAL_ID(N'omini_app') IS NULL THROW 51047, 'Runtime principal missing.', 1;
IF IS_ROLEMEMBER(N'db_owner',N'omini_app')=1 OR IS_ROLEMEMBER(N'db_datawriter',N'omini_app')=1 THROW 51048, 'Review inherited broad roles first.', 1;
IF COL_LENGTH('dbo.FinanceEntry','paidOn') IS NULL OR COL_LENGTH('dbo.FinanceEntry','groupId') IS NULL OR COL_LENGTH('dbo.FinanceEntryRevision','paidOn') IS NULL THROW 51049, 'Apply the finance payables migration first.', 1;
GRANT UPDATE ([paidOn]) ON OBJECT::[dbo].[FinanceEntry] TO [omini_app];
DENY UPDATE ([groupId],[installment],[installments]) ON OBJECT::[dbo].[FinanceEntry] TO [omini_app];
COMMIT TRANSACTION;
END TRY
BEGIN CATCH
IF @@TRANCOUNT>0 ROLLBACK TRANSACTION;
THROW;
END CATCH;

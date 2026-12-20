-- PREPARED ONLY: execute separately after authorization for OMINI_TEST (port 15433).
-- Phase 3.4. The runtime principal keeps the provider's private finance
-- ledger: it creates, edits, trashes and restores entries and appends
-- revisions. DELETE is granted for two purges only (account deletion and
-- trash older than 30 days); the FinanceEntry_PurgeGuard and
-- FinanceRevision_PurgeGuard triggers refuse every other physical delete.
-- Revisions are never updated.
SET XACT_ABORT ON;
BEGIN TRY
BEGIN TRANSACTION;
IF DB_NAME() <> N'OminiDB' THROW 51040, 'Expected OminiDB.', 1;
IF COALESCE(CONVERT(INT,CONNECTIONPROPERTY('local_tcp_port')),0) <> 15433 THROW 51041, 'Only isolated test port 15433.', 1;
IF DATABASE_PRINCIPAL_ID(N'omini_app') IS NULL THROW 51042, 'Runtime principal missing.', 1;
IF IS_ROLEMEMBER(N'db_owner',N'omini_app')=1 OR IS_ROLEMEMBER(N'db_datawriter',N'omini_app')=1 THROW 51043, 'Review inherited broad roles first.', 1;
IF OBJECT_ID(N'[dbo].[FinanceEntry]',N'U') IS NULL OR OBJECT_ID(N'[dbo].[FinanceEntryRevision]',N'U') IS NULL OR OBJECT_ID(N'[dbo].[FinanceEntry_PurgeGuard]',N'TR') IS NULL OR OBJECT_ID(N'[dbo].[FinanceRevision_PurgeGuard]',N'TR') IS NULL THROW 51044, 'Finance schema missing.', 1;
GRANT SELECT, INSERT, DELETE ON OBJECT::[dbo].[FinanceEntry] TO [omini_app];
GRANT UPDATE ([amountCents],[occurredOn],[description],[category],[paymentMethod],[clientName],[status],[dueOn],[receivedOn],[deletedAt],[version],[updatedAt]) ON OBJECT::[dbo].[FinanceEntry] TO [omini_app];
DENY UPDATE ([id],[userId],[kind],[requestId],[createdAt]) ON OBJECT::[dbo].[FinanceEntry] TO [omini_app];
GRANT SELECT, INSERT, DELETE ON OBJECT::[dbo].[FinanceEntryRevision] TO [omini_app];
DENY UPDATE ON OBJECT::[dbo].[FinanceEntryRevision] TO [omini_app];
COMMIT TRANSACTION;
END TRY
BEGIN CATCH
IF @@TRANCOUNT>0 ROLLBACK TRANSACTION;
THROW;
END CATCH;

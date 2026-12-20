-- PREPARED ONLY: execute separately after authorization for OMINI_TEST (port 15433),
-- after the 20261222000000_finance_receipts migration.
-- Phase 3.4, round 6 ("Recibos"). The runtime principal reads, creates and
-- edits the receipt data of the provider (FinanceIssuer; owner and creation
-- fixed by FinanceIssuer_Immutable), issues receipts and may only cancel them:
-- UPDATE is granted on canceledAt and cancelReason alone, every other column
-- is denied, and FinanceReceipt_Immutable refuses any other change. DELETE
-- exists only for the account deletion and the trash purge, which the purge
-- guards limit. No FinanceEntry permission changes.
SET XACT_ABORT ON;
BEGIN TRY
BEGIN TRANSACTION;
IF DB_NAME() <> N'OminiDB' THROW 51075, 'Expected OminiDB.', 1;
IF COALESCE(CONVERT(INT,CONNECTIONPROPERTY('local_tcp_port')),0) <> 15433 THROW 51076, 'Only isolated test port 15433.', 1;
IF DATABASE_PRINCIPAL_ID(N'omini_app') IS NULL THROW 51077, 'Runtime principal missing.', 1;
IF IS_ROLEMEMBER(N'db_owner',N'omini_app')=1 OR IS_ROLEMEMBER(N'db_datawriter',N'omini_app')=1 THROW 51078, 'Review inherited broad roles first.', 1;
IF OBJECT_ID(N'[dbo].[FinanceReceipt]',N'U') IS NULL OR OBJECT_ID(N'[dbo].[FinanceIssuer]',N'U') IS NULL OR OBJECT_ID(N'[dbo].[FinanceReceipt_Immutable]',N'TR') IS NULL OR OBJECT_ID(N'[dbo].[FinanceEntry_ReceiptLock]',N'TR') IS NULL THROW 51079, 'Apply the finance receipts migration first.', 1;
GRANT SELECT, INSERT, DELETE ON OBJECT::[dbo].[FinanceIssuer] TO [omini_app];
GRANT UPDATE ([name],[document],[city],[state],[version],[updatedAt]) ON OBJECT::[dbo].[FinanceIssuer] TO [omini_app];
DENY UPDATE ([userId],[createdAt]) ON OBJECT::[dbo].[FinanceIssuer] TO [omini_app];
GRANT SELECT, INSERT, DELETE ON OBJECT::[dbo].[FinanceReceipt] TO [omini_app];
GRANT UPDATE ([canceledAt],[cancelReason]) ON OBJECT::[dbo].[FinanceReceipt] TO [omini_app];
DENY UPDATE ([id],[userId],[entryId],[number],[code],[amountCents],[paidOn],[description],[payerName],[payerDocument],[paymentMethod],[issuerName],[issuerDocument],[city],[state],[issuedAt],[idempotencyKey],[payloadHash]) ON OBJECT::[dbo].[FinanceReceipt] TO [omini_app];
COMMIT TRANSACTION;
END TRY
BEGIN CATCH
IF @@TRANCOUNT>0 ROLLBACK TRANSACTION;
THROW;
END CATCH;

-- PREPARED ONLY: execute separately after authorization for OMINI_TEST (port 15433),
-- after the 20261221000000_finance_clients migration.
-- Phase 3.4, round 5 ("Clientes"). The runtime principal creates, reads and
-- edits the provider's clients (name and CPF/CNPJ only; the
-- FinanceClient_Immutable trigger keeps owner, key and creation fixed) and
-- deletes them only with the account (FinanceClient_PurgeGuard refuses every
-- other delete). An income may change client, so UPDATE on
-- FinanceEntry.clientId is granted (column grants do not cover new columns);
-- FinanceEntryRevision keeps its table-level DENY UPDATE.
SET XACT_ABORT ON;
BEGIN TRY
BEGIN TRANSACTION;
IF DB_NAME() <> N'OminiDB' THROW 51070, 'Expected OminiDB.', 1;
IF COALESCE(CONVERT(INT,CONNECTIONPROPERTY('local_tcp_port')),0) <> 15433 THROW 51071, 'Only isolated test port 15433.', 1;
IF DATABASE_PRINCIPAL_ID(N'omini_app') IS NULL THROW 51072, 'Runtime principal missing.', 1;
IF IS_ROLEMEMBER(N'db_owner',N'omini_app')=1 OR IS_ROLEMEMBER(N'db_datawriter',N'omini_app')=1 THROW 51073, 'Review inherited broad roles first.', 1;
IF OBJECT_ID(N'[dbo].[FinanceClient]',N'U') IS NULL OR COL_LENGTH('dbo.FinanceEntry','clientId') IS NULL OR OBJECT_ID(N'[dbo].[FinanceClient_PurgeGuard]',N'TR') IS NULL THROW 51074, 'Apply the finance clients migration first.', 1;
GRANT SELECT, INSERT, DELETE ON OBJECT::[dbo].[FinanceClient] TO [omini_app];
GRANT UPDATE ([name],[document],[version],[updatedAt]) ON OBJECT::[dbo].[FinanceClient] TO [omini_app];
DENY UPDATE ([id],[userId],[idempotencyKey],[payloadHash],[createdAt]) ON OBJECT::[dbo].[FinanceClient] TO [omini_app];
GRANT UPDATE ([clientId]) ON OBJECT::[dbo].[FinanceEntry] TO [omini_app];
COMMIT TRANSACTION;
END TRY
BEGIN CATCH
IF @@TRANCOUNT>0 ROLLBACK TRANSACTION;
THROW;
END CATCH;

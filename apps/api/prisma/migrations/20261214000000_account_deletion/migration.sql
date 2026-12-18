-- Phase 3: in-app account deletion (Apple 5.1.1(v) / LGPD).
-- Additive only: a single nullable column marking a deleted (anonymised)
-- account, kept distinct from [isActive] (which moderation toggles for
-- suspension). The anonymisation of personal data is performed by the
-- application at runtime, never by this migration.
-- Prepared only. Do not execute without separate environment approval.
SET XACT_ABORT ON;
BEGIN TRY
BEGIN TRANSACTION;
IF DB_NAME() <> N'OminiDB' THROW 50660, 'Expected OminiDB.', 1;
IF COALESCE(CONVERT(INT,CONNECTIONPROPERTY('local_tcp_port')),0) <> 15433 THROW 50661, 'Only isolated test port 15433.', 1;
IF OBJECT_ID(N'[dbo].[User]', N'U') IS NULL THROW 50662, 'Apply previous phases first.', 1;
IF COL_LENGTH('dbo.User', 'deletedAt') IS NOT NULL THROW 50663, 'Column deletedAt already exists; inspect migration history.', 1;
ALTER TABLE [dbo].[User] ADD [deletedAt] DATETIME2 NULL;
COMMIT TRANSACTION;
END TRY
BEGIN CATCH
IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
THROW;
END CATCH;

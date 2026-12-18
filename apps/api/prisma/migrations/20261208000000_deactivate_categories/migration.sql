-- Phase 2.8: product decision to retire five categories from the catalog.
-- Data-only: no schema change. Rows are kept (FKs, history and reversibility);
-- the API already hides inactive categories from catalog, search and service
-- registration. Reverting is the same UPDATE with [isActive] = 1.
-- Do not execute without separate environment approval.
SET XACT_ABORT ON;
BEGIN TRY
BEGIN TRANSACTION;
IF DB_NAME() <> N'OminiDB' THROW 50000, 'Expected OminiDB.', 1;
IF OBJECT_ID(N'[dbo].[ServiceCategory]', N'U') IS NULL THROW 50001, 'Apply previous phases first.', 1;
UPDATE [dbo].[ServiceCategory]
SET [isActive] = 0, [updatedAt] = SYSUTCDATETIME()
WHERE [slug] IN (N'alvenaria', N'pintura', N'limpeza', N'montagem', N'informatica')
  AND [isActive] = 1;
COMMIT TRANSACTION;
END TRY
BEGIN CATCH
IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
THROW;
END CATCH;

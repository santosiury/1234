-- Prepared migration; ONLY for separately authorized Omini test database.
SET XACT_ABORT ON;
BEGIN TRY
BEGIN TRANSACTION;
IF DB_NAME()<>N'OminiDB' THROW 50120, 'Expected OminiDB.', 1;
IF COALESCE(CONVERT(INT, CONNECTIONPROPERTY('local_tcp_port')),0)<>15433 THROW 50121, 'Only isolated TCP port 15433.', 1;
IF OBJECT_ID(N'dbo.ReviewWindow',N'U') IS NULL THROW 50122, 'ReviewWindow missing.', 1;
IF NOT EXISTS (SELECT 1 FROM dbo._prisma_migrations WHERE migration_name=N'20261124000000_bidirectional_reviews' AND finished_at IS NOT NULL AND rolled_back_at IS NULL) THROW 50123, 'Prerequisite migration missing.', 1;
IF EXISTS (SELECT 1 FROM dbo._prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL AND migration_name<>N'20261129000000_review_window_7_days') THROW 50124, 'Earlier incomplete migration.', 1;
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE parent_object_id=OBJECT_ID(N'dbo.ReviewWindow') AND name=N'ReviewWindow_dates_check' AND is_disabled=0 AND is_not_trusted=0) THROW 50125, 'Old trusted CHECK missing.', 1;
IF EXISTS (SELECT 1 FROM dbo.ReviewWindow WHERE closesAt<>DATEADD(DAY,14,completedAt) OR (releasedAt IS NOT NULL AND releasedAt<completedAt)) THROW 50126, 'Unexpected historical window.', 1;
ALTER TABLE [dbo].[ReviewWindow] DROP CONSTRAINT [ReviewWindow_dates_check];
ALTER TABLE [dbo].[ReviewWindow] WITH CHECK ADD CONSTRAINT [ReviewWindow_dates_check]
CHECK (([closesAt]=DATEADD(DAY,7,[completedAt]) OR [closesAt]=DATEADD(DAY,14,[completedAt]))
 AND ([releasedAt] IS NULL OR [releasedAt]>=[completedAt]));
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE parent_object_id=OBJECT_ID(N'dbo.ReviewWindow') AND name=N'ReviewWindow_dates_check' AND is_disabled=0 AND is_not_trusted=0) THROW 50127, 'New CHECK is not trusted.', 1;
COMMIT TRANSACTION;
END TRY
BEGIN CATCH
IF @@TRANCOUNT>0 ROLLBACK TRANSACTION;
THROW;
END CATCH;

-- PREPARED ONLY: execute separately after authorization for OMINI_TEST (port 15433).
-- Phase 3.0/3.1 B2/B3. The runtime principal files reports, appends their history
-- and manages its users' blocks. It can never delete reports or block history,
-- rewrite who reported whom, or edit report events. Status changes come in B4.
SET XACT_ABORT ON;
BEGIN TRY
BEGIN TRANSACTION;
IF DB_NAME() <> N'OminiDB' THROW 50720, 'Expected OminiDB.', 1;
IF COALESCE(CONVERT(INT,CONNECTIONPROPERTY('local_tcp_port')),0) <> 15433 THROW 50721, 'Only isolated test port 15433.', 1;
IF DATABASE_PRINCIPAL_ID(N'omini_app') IS NULL THROW 50722, 'Runtime principal missing.', 1;
IF IS_ROLEMEMBER(N'db_owner',N'omini_app')=1 OR IS_ROLEMEMBER(N'db_datawriter',N'omini_app')=1 THROW 50723, 'Review inherited broad roles first.', 1;
IF OBJECT_ID(N'[dbo].[Report]',N'U') IS NULL OR OBJECT_ID(N'[dbo].[ReportEvent]',N'U') IS NULL OR OBJECT_ID(N'[dbo].[UserBlock]',N'U') IS NULL THROW 50724, 'Reports/blocks schema missing.', 1;
GRANT SELECT, INSERT ON OBJECT::[dbo].[Report] TO [omini_app];
GRANT SELECT, INSERT ON OBJECT::[dbo].[ReportEvent] TO [omini_app];
GRANT SELECT, INSERT ON OBJECT::[dbo].[UserBlock] TO [omini_app];
GRANT UPDATE ([removedAt]) ON OBJECT::[dbo].[UserBlock] TO [omini_app];
DENY DELETE ON OBJECT::[dbo].[Report] TO [omini_app];
DENY UPDATE ([id],[reporterId],[subjectUserId],[targetType],[targetId],[targetNameSnapshot],[reason],[details],[createdAt]) ON OBJECT::[dbo].[Report] TO [omini_app];
DENY UPDATE, DELETE ON OBJECT::[dbo].[ReportEvent] TO [omini_app];
DENY DELETE ON OBJECT::[dbo].[UserBlock] TO [omini_app];
DENY UPDATE ([id],[blockerId],[blockedId],[nameSnapshot],[createdAt]) ON OBJECT::[dbo].[UserBlock] TO [omini_app];
COMMIT TRANSACTION;
END TRY
BEGIN CATCH
IF @@TRANCOUNT>0 ROLLBACK TRANSACTION;
THROW;
END CATCH;

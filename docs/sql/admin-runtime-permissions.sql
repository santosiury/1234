-- PREPARED ONLY: execute separately after authorization for OMINI_TEST (port 15433).
-- Phase 3.0/3.1 B1. The runtime principal reads grants and appends to the audit trail.
-- It can never create/revoke grants nor change or delete audit rows.
SET XACT_ABORT ON;
BEGIN TRY
BEGIN TRANSACTION;
IF DB_NAME() <> N'OminiDB' THROW 50620, 'Expected OminiDB.', 1;
IF COALESCE(CONVERT(INT,CONNECTIONPROPERTY('local_tcp_port')),0) <> 15433 THROW 50621, 'Only isolated test port 15433.', 1;
IF DATABASE_PRINCIPAL_ID(N'omini_app') IS NULL THROW 50622, 'Runtime principal missing.', 1;
IF IS_ROLEMEMBER(N'db_owner',N'omini_app')=1 OR IS_ROLEMEMBER(N'db_datawriter',N'omini_app')=1 THROW 50623, 'Review inherited broad roles first.', 1;
IF OBJECT_ID(N'[dbo].[AdminGrant]',N'U') IS NULL OR OBJECT_ID(N'[dbo].[AdminAuditLog]',N'U') IS NULL THROW 50624, 'Admin schema missing.', 1;
GRANT SELECT ON OBJECT::[dbo].[AdminGrant] TO [omini_app];
GRANT SELECT, INSERT ON OBJECT::[dbo].[AdminAuditLog] TO [omini_app];
DENY INSERT, UPDATE, DELETE ON OBJECT::[dbo].[AdminGrant] TO [omini_app];
DENY UPDATE, DELETE ON OBJECT::[dbo].[AdminAuditLog] TO [omini_app];
COMMIT TRANSACTION;
END TRY
BEGIN CATCH
IF @@TRANCOUNT>0 ROLLBACK TRANSACTION;
THROW;
END CATCH;

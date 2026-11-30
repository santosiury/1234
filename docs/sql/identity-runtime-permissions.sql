-- PREPARED ONLY: execute separately after authorization for OMINI_TEST.
SET XACT_ABORT ON;
BEGIN TRY
BEGIN TRANSACTION;
IF DB_NAME() <> N'OminiDB' THROW 50500, 'Expected OminiDB.', 1;
IF COALESCE(CONVERT(INT,CONNECTIONPROPERTY('local_tcp_port')),0) <> 15433 THROW 50501, 'Only isolated test port 15433.', 1;
IF DATABASE_PRINCIPAL_ID(N'omini_app') IS NULL THROW 50502, 'Runtime principal missing.', 1;
IF IS_ROLEMEMBER(N'db_owner',N'omini_app')=1 OR IS_ROLEMEMBER(N'db_datawriter',N'omini_app')=1 THROW 50503, 'Review inherited broad roles first.', 1;
IF OBJECT_ID(N'[dbo].[IdentityChallenge]',N'U') IS NULL OR OBJECT_ID(N'[dbo].[ContactVerification]',N'U') IS NULL OR OBJECT_ID(N'[dbo].[RecoveryOutbox]',N'U') IS NULL THROW 50504, 'Identity schema missing.', 1;
GRANT SELECT, INSERT ON OBJECT::[dbo].[IdentityChallenge] TO [omini_app];
GRANT UPDATE ON OBJECT::[dbo].[IdentityChallenge] ([attempts], [consumedAt], [deliveryState]) TO [omini_app];
GRANT SELECT, INSERT ON OBJECT::[dbo].[ContactVerification] TO [omini_app];
GRANT UPDATE ON OBJECT::[dbo].[ContactVerification] ([recipientHash], [verifiedAt], [invalidatedAt]) TO [omini_app];
GRANT SELECT, INSERT ON OBJECT::[dbo].[RecoveryOutbox] TO [omini_app];
GRANT UPDATE ON OBJECT::[dbo].[RecoveryOutbox] ([payload], [availableAt], [leaseUntil], [leaseToken], [attempts], [completedAt], [failedAt]) TO [omini_app];
-- Prisma also writes @updatedAt when changing either credential/session state.
GRANT UPDATE ON OBJECT::[dbo].[AuthCredential] ([passwordHash], [updatedAt]) TO [omini_app];
GRANT UPDATE ON OBJECT::[dbo].[AuthSession] ([revokedAt], [updatedAt]) TO [omini_app];
COMMIT TRANSACTION;
END TRY
BEGIN CATCH
IF @@TRANCOUNT>0 ROLLBACK TRANSACTION;
THROW;
END CATCH;

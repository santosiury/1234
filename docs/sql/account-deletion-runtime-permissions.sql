-- PREPARED ONLY: execute separately after authorization for OMINI_TEST (port 15433).
-- Phase 3: in-app account deletion (Apple 5.1.1(v) / LGPD). The runtime principal
-- anonymises the account and drops its credential. History (requests, reviews,
-- reputation, reports, sanctions) is never deleted: those rows stay and read the
-- scrubbed User through their joins. AuthSession([revokedAt]) is already writable
-- since the identity phase; User([phone],[hasWhatsapp],[phoneShareConsentedAt])
-- since the contact phase. Nothing else is widened.
SET XACT_ABORT ON;
BEGIN TRY
BEGIN TRANSACTION;
IF DB_NAME() <> N'OminiDB' THROW 50930, 'Expected OminiDB.', 1;
IF COALESCE(CONVERT(INT,CONNECTIONPROPERTY('local_tcp_port')),0) <> 15433 THROW 50931, 'Only isolated test port 15433.', 1;
IF DATABASE_PRINCIPAL_ID(N'omini_app') IS NULL THROW 50932, 'Runtime principal missing.', 1;
IF IS_ROLEMEMBER(N'db_owner',N'omini_app')=1 OR IS_ROLEMEMBER(N'db_datawriter',N'omini_app')=1 THROW 50933, 'Review inherited broad roles first.', 1;
IF COL_LENGTH('dbo.User','deletedAt') IS NULL THROW 50934, 'Apply the account_deletion migration first.', 1;
-- Remove the sign-in credential so the account can no longer authenticate.
GRANT DELETE ON OBJECT::[dbo].[AuthCredential] TO [omini_app];
-- Scrub the personal fields and mark the account deleted (distinct from suspension).
GRANT UPDATE ([email], [displayName], [isActive], [deletedAt]) ON OBJECT::[dbo].[User] TO [omini_app];
-- Deactivate the profiles and clear the provider's public identity and catalogue.
GRANT UPDATE ([isActive]) ON OBJECT::[dbo].[ClientProfile] TO [omini_app];
GRANT UPDATE ([isActive], [professionalName], [bio]) ON OBJECT::[dbo].[ProviderProfile] TO [omini_app];
GRANT UPDATE ([isActive]) ON OBJECT::[dbo].[ProviderService] TO [omini_app];
GRANT UPDATE ([isActive]) ON OBJECT::[dbo].[ProviderServiceArea] TO [omini_app];
COMMIT TRANSACTION;
END TRY
BEGIN CATCH
IF @@TRANCOUNT>0 ROLLBACK TRANSACTION;
THROW;
END CATCH;

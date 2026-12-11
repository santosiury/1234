-- PREPARED ONLY: execute separately after authorization for OMINI_TEST (port 15433).
-- Phase 3.0/3.1 B4. The runtime principal decides reports (status only), applies
-- and lifts sanctions, records appeals and their decision, excludes ratings and
-- keeps removed provider texts. History is never deleted nor rewritten.
-- User.isActive, AuthSession.revokedAt and ProviderProfile.bio are already
-- writable by the runtime role from earlier phases; nothing is widened there.
SET XACT_ABORT ON;
BEGIN TRY
BEGIN TRANSACTION;
IF DB_NAME() <> N'OminiDB' THROW 50820, 'Expected OminiDB.', 1;
IF COALESCE(CONVERT(INT,CONNECTIONPROPERTY('local_tcp_port')),0) <> 15433 THROW 50821, 'Only isolated test port 15433.', 1;
IF DATABASE_PRINCIPAL_ID(N'omini_app') IS NULL THROW 50822, 'Runtime principal missing.', 1;
IF IS_ROLEMEMBER(N'db_owner',N'omini_app')=1 OR IS_ROLEMEMBER(N'db_datawriter',N'omini_app')=1 THROW 50823, 'Review inherited broad roles first.', 1;
IF OBJECT_ID(N'[dbo].[AccountSanction]',N'U') IS NULL OR OBJECT_ID(N'[dbo].[SanctionAppeal]',N'U') IS NULL OR OBJECT_ID(N'[dbo].[ReviewExclusion]',N'U') IS NULL OR OBJECT_ID(N'[dbo].[ProfileContentRemoval]',N'U') IS NULL THROW 50824, 'Sanctions schema missing.', 1;
GRANT UPDATE ([status], [updatedAt], [resolvedAt]) ON OBJECT::[dbo].[Report] TO [omini_app];
GRANT SELECT, INSERT ON OBJECT::[dbo].[AccountSanction] TO [omini_app];
GRANT UPDATE ([acknowledgedAt], [liftedAt], [liftedById], [liftNote]) ON OBJECT::[dbo].[AccountSanction] TO [omini_app];
GRANT SELECT, INSERT ON OBJECT::[dbo].[SanctionAppeal] TO [omini_app];
GRANT UPDATE ([status], [decidedAt], [decidedById], [decisionNote]) ON OBJECT::[dbo].[SanctionAppeal] TO [omini_app];
GRANT SELECT, INSERT ON OBJECT::[dbo].[ReviewExclusion] TO [omini_app];
GRANT SELECT, INSERT ON OBJECT::[dbo].[ProfileContentRemoval] TO [omini_app];
DENY DELETE ON OBJECT::[dbo].[AccountSanction] TO [omini_app];
DENY UPDATE ([id],[userId],[kind],[reasonCode],[note],[reportId],[actorId],[createdAt],[endsAt]) ON OBJECT::[dbo].[AccountSanction] TO [omini_app];
DENY DELETE ON OBJECT::[dbo].[SanctionAppeal] TO [omini_app];
DENY UPDATE ([id],[sanctionId],[userId],[message],[createdAt]) ON OBJECT::[dbo].[SanctionAppeal] TO [omini_app];
DENY UPDATE, DELETE ON OBJECT::[dbo].[ReviewExclusion] TO [omini_app];
DENY UPDATE, DELETE ON OBJECT::[dbo].[ProfileContentRemoval] TO [omini_app];
COMMIT TRANSACTION;
END TRY
BEGIN CATCH
IF @@TRANCOUNT>0 ROLLBACK TRANSACTION;
THROW;
END CATCH;

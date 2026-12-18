-- PREPARED ONLY: execute separately after authorization for OMINI_TEST (port 15433).
-- Phase 3.0/3.1 B6. The runtime principal hides providers/services from the
-- catalog and lifts those hides once. History is never deleted nor rewritten.
-- ServiceCategory.isActive (categories on/off) is already writable by the
-- runtime role since Phase 2.1; nothing is widened there.
SET XACT_ABORT ON;
BEGIN TRY
BEGIN TRANSACTION;
IF DB_NAME() <> N'OminiDB' THROW 50920, 'Expected OminiDB.', 1;
IF COALESCE(CONVERT(INT,CONNECTIONPROPERTY('local_tcp_port')),0) <> 15433 THROW 50921, 'Only isolated test port 15433.', 1;
IF DATABASE_PRINCIPAL_ID(N'omini_app') IS NULL THROW 50922, 'Runtime principal missing.', 1;
IF IS_ROLEMEMBER(N'db_owner',N'omini_app')=1 OR IS_ROLEMEMBER(N'db_datawriter',N'omini_app')=1 THROW 50923, 'Review inherited broad roles first.', 1;
IF OBJECT_ID(N'[dbo].[CatalogHide]',N'U') IS NULL THROW 50924, 'Catalog hide schema missing.', 1;
GRANT SELECT, INSERT ON OBJECT::[dbo].[CatalogHide] TO [omini_app];
GRANT UPDATE ([liftedAt], [liftedById], [liftNote]) ON OBJECT::[dbo].[CatalogHide] TO [omini_app];
DENY DELETE ON OBJECT::[dbo].[CatalogHide] TO [omini_app];
DENY UPDATE ([id],[providerId],[serviceId],[note],[actorId],[createdAt]) ON OBJECT::[dbo].[CatalogHide] TO [omini_app];
COMMIT TRANSACTION;
END TRY
BEGIN CATCH
IF @@TRANCOUNT>0 ROLLBACK TRANSACTION;
THROW;
END CATCH;

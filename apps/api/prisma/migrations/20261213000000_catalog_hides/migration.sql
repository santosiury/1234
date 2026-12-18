-- Phase 3.0 B6: moderation hides a provider or one of its services from the
-- public catalog, with a written reason; lifting it restores visibility.
-- Additive only: one new table, indexes, FKs and history-protection triggers.
-- Prepared only. Do not execute without separate environment approval.
SET XACT_ABORT ON;
BEGIN TRY
BEGIN TRANSACTION;
IF DB_NAME() <> N'OminiDB' THROW 50900, 'Expected OminiDB.', 1;
IF COALESCE(CONVERT(INT,CONNECTIONPROPERTY('local_tcp_port')),0) <> 15433 THROW 50901, 'Only isolated test port 15433.', 1;
IF OBJECT_ID(N'[dbo].[AccountSanction]', N'U') IS NULL OR OBJECT_ID(N'[dbo].[ProviderService]', N'U') IS NULL THROW 50902, 'Apply the sanctions migration first.', 1;
IF OBJECT_ID(N'[dbo].[CatalogHide]', N'U') IS NOT NULL OR OBJECT_ID(N'[dbo].[CatalogHide_NoDelete]', N'TR') IS NOT NULL OR OBJECT_ID(N'[dbo].[CatalogHide_LiftOnce]', N'TR') IS NOT NULL OR OBJECT_ID(N'[dbo].[CatalogHide_ServiceOwner]', N'TR') IS NOT NULL THROW 50903, 'Catalog hide objects exist; inspect migration history.', 1;
CREATE TABLE [dbo].[CatalogHide] (
    [id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [CatalogHide_id_df] DEFAULT (newid()),
    [providerId] UNIQUEIDENTIFIER NOT NULL,
    [serviceId] UNIQUEIDENTIFIER NULL,
    [note] NVARCHAR(1000) NOT NULL,
    [actorId] UNIQUEIDENTIFIER NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [CatalogHide_createdAt_df] DEFAULT (sysutcdatetime()),
    [liftedAt] DATETIME2 NULL,
    [liftedById] UNIQUEIDENTIFIER NULL,
    [liftNote] NVARCHAR(1000) NULL,
    CONSTRAINT [CatalogHide_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [CatalogHide_note_check] CHECK (LEN([note]) >= 20),
    CONSTRAINT [CatalogHide_lift_check] CHECK (([liftedAt] IS NULL AND [liftedById] IS NULL AND [liftNote] IS NULL) OR ([liftedAt] IS NOT NULL AND [liftedAt]>=[createdAt] AND [liftedById] IS NOT NULL AND LEN([liftNote]) >= 20))
);
CREATE NONCLUSTERED INDEX [CatalogHide_providerId_liftedAt_idx] ON [dbo].[CatalogHide] ([providerId], [liftedAt]);
CREATE NONCLUSTERED INDEX [CatalogHide_serviceId_liftedAt_idx] ON [dbo].[CatalogHide] ([serviceId], [liftedAt]);
-- At most one active hide per provider and per service; lifted ones stay as history.
CREATE UNIQUE NONCLUSTERED INDEX [CatalogHide_active_provider_key] ON [dbo].[CatalogHide] ([providerId]) WHERE [serviceId] IS NULL AND [liftedAt] IS NULL;
CREATE UNIQUE NONCLUSTERED INDEX [CatalogHide_active_service_key] ON [dbo].[CatalogHide] ([serviceId]) WHERE [serviceId] IS NOT NULL AND [liftedAt] IS NULL;
ALTER TABLE [dbo].[CatalogHide] ADD CONSTRAINT [CatalogHide_providerId_fkey] FOREIGN KEY ([providerId]) REFERENCES [dbo].[ProviderProfile] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE [dbo].[CatalogHide] ADD CONSTRAINT [CatalogHide_serviceId_fkey] FOREIGN KEY ([serviceId]) REFERENCES [dbo].[ProviderService] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE [dbo].[CatalogHide] ADD CONSTRAINT [CatalogHide_actorId_fkey] FOREIGN KEY ([actorId]) REFERENCES [dbo].[User] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE [dbo].[CatalogHide] ADD CONSTRAINT [CatalogHide_liftedById_fkey] FOREIGN KEY ([liftedById]) REFERENCES [dbo].[User] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
-- Separate compilation batches inside the same transaction; never GO.
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[CatalogHide_NoDelete] ON [dbo].[CatalogHide] INSTEAD OF DELETE AS BEGIN SET NOCOUNT ON; THROW 50910, ''Catalog hides are never deleted; lift instead.'', 1; END';
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[CatalogHide_LiftOnce] ON [dbo].[CatalogHide] AFTER UPDATE AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM inserted i JOIN deleted d ON d.[id]=i.[id] WHERE i.[providerId]<>d.[providerId] OR ISNULL(CONVERT(NVARCHAR(36),i.[serviceId]),N'''')<>ISNULL(CONVERT(NVARCHAR(36),d.[serviceId]),N'''') OR i.[note] COLLATE Latin1_General_100_BIN2 <> d.[note] COLLATE Latin1_General_100_BIN2 OR i.[actorId]<>d.[actorId] OR i.[createdAt]<>d.[createdAt] OR d.[liftedAt] IS NOT NULL) THROW 50911, ''CatalogHide only accepts a single lift.'', 1; END';
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[CatalogHide_ServiceOwner] ON [dbo].[CatalogHide] AFTER INSERT AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM inserted i LEFT JOIN [dbo].[ProviderService] s ON s.[id]=i.[serviceId] WHERE i.[serviceId] IS NOT NULL AND (s.[id] IS NULL OR s.[providerId]<>i.[providerId])) THROW 50912, ''A hidden service must belong to the hidden provider row.'', 1; END';
COMMIT TRANSACTION;
END TRY
BEGIN CATCH
IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
THROW;
END CATCH;

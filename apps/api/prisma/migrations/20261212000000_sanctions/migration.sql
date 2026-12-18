-- Phase 3.0 B4: moderation decisions. Warnings/suspensions, appeals, review
-- exclusions after an upheld request report, and removed provider texts.
-- Additive only: four new tables, indexes, FKs and history-protection triggers.
-- Prepared only. Do not execute without separate environment approval.
SET XACT_ABORT ON;
BEGIN TRY
BEGIN TRANSACTION;
IF DB_NAME() <> N'OminiDB' THROW 50800, 'Expected OminiDB.', 1;
IF COALESCE(CONVERT(INT,CONNECTIONPROPERTY('local_tcp_port')),0) <> 15433 THROW 50801, 'Only isolated test port 15433.', 1;
IF OBJECT_ID(N'[dbo].[Report]', N'U') IS NULL OR OBJECT_ID(N'[dbo].[ParticipantReview]', N'U') IS NULL THROW 50802, 'Apply the reports/blocks and protected reviews migrations first.', 1;
IF OBJECT_ID(N'[dbo].[AccountSanction]', N'U') IS NOT NULL OR OBJECT_ID(N'[dbo].[SanctionAppeal]', N'U') IS NOT NULL OR OBJECT_ID(N'[dbo].[ReviewExclusion]', N'U') IS NOT NULL OR OBJECT_ID(N'[dbo].[ProfileContentRemoval]', N'U') IS NOT NULL OR OBJECT_ID(N'[dbo].[AccountSanction_NoDelete]', N'TR') IS NOT NULL OR OBJECT_ID(N'[dbo].[AccountSanction_SetOnce]', N'TR') IS NOT NULL OR OBJECT_ID(N'[dbo].[SanctionAppeal_NoDelete]', N'TR') IS NOT NULL OR OBJECT_ID(N'[dbo].[SanctionAppeal_DecideOnce]', N'TR') IS NOT NULL OR OBJECT_ID(N'[dbo].[ReviewExclusion_AppendOnly]', N'TR') IS NOT NULL OR OBJECT_ID(N'[dbo].[ProfileContentRemoval_AppendOnly]', N'TR') IS NOT NULL THROW 50803, 'Sanction objects exist; inspect migration history.', 1;
CREATE TABLE [dbo].[AccountSanction] (
    [id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [AccountSanction_id_df] DEFAULT (newid()),
    [userId] UNIQUEIDENTIFIER NOT NULL,
    [kind] NVARCHAR(12) NOT NULL,
    [reasonCode] NVARCHAR(24) NOT NULL,
    [note] NVARCHAR(1000) NOT NULL,
    [reportId] UNIQUEIDENTIFIER NULL,
    [actorId] UNIQUEIDENTIFIER NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [AccountSanction_createdAt_df] DEFAULT (sysutcdatetime()),
    [endsAt] DATETIME2 NULL,
    [acknowledgedAt] DATETIME2 NULL,
    [liftedAt] DATETIME2 NULL,
    [liftedById] UNIQUEIDENTIFIER NULL,
    [liftNote] NVARCHAR(1000) NULL,
    CONSTRAINT [AccountSanction_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [AccountSanction_kind_check] CHECK ([kind] IN (N'WARNING',N'SUSPENSION')),
    CONSTRAINT [AccountSanction_reason_check] CHECK ([reasonCode] IN (N'OFFENSIVE_CONTENT',N'FRAUD',N'IMPERSONATION',N'HARASSMENT',N'SERVICE_NOT_PROVIDED',N'TERMS_VIOLATION')),
    CONSTRAINT [AccountSanction_note_check] CHECK (LEN([note]) >= 20),
    CONSTRAINT [AccountSanction_self_check] CHECK ([actorId]<>[userId]),
    CONSTRAINT [AccountSanction_shape_check] CHECK (([kind]=N'WARNING' AND [endsAt] IS NULL) OR ([kind]=N'SUSPENSION' AND [acknowledgedAt] IS NULL AND ([endsAt] IS NULL OR [endsAt]>[createdAt]))),
    CONSTRAINT [AccountSanction_ack_check] CHECK ([acknowledgedAt] IS NULL OR [acknowledgedAt]>=[createdAt]),
    CONSTRAINT [AccountSanction_lift_check] CHECK (([liftedAt] IS NULL AND [liftedById] IS NULL AND [liftNote] IS NULL) OR ([liftedAt] IS NOT NULL AND [liftedAt]>=[createdAt] AND (([liftedById] IS NULL AND [liftNote] IS NULL) OR ([liftedById] IS NOT NULL AND LEN([liftNote]) >= 20))))
);
CREATE TABLE [dbo].[SanctionAppeal] (
    [id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [SanctionAppeal_id_df] DEFAULT (newid()),
    [sanctionId] UNIQUEIDENTIFIER NOT NULL,
    [userId] UNIQUEIDENTIFIER NOT NULL,
    [message] NVARCHAR(1000) NOT NULL,
    [status] NVARCHAR(12) NOT NULL CONSTRAINT [SanctionAppeal_status_df] DEFAULT (N'OPEN'),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [SanctionAppeal_createdAt_df] DEFAULT (sysutcdatetime()),
    [decidedAt] DATETIME2 NULL,
    [decidedById] UNIQUEIDENTIFIER NULL,
    [decisionNote] NVARCHAR(1000) NULL,
    CONSTRAINT [SanctionAppeal_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [SanctionAppeal_sanctionId_key] UNIQUE NONCLUSTERED ([sanctionId]),
    CONSTRAINT [SanctionAppeal_message_check] CHECK (LEN([message]) >= 20),
    CONSTRAINT [SanctionAppeal_status_check] CHECK (([status]=N'OPEN' AND [decidedAt] IS NULL AND [decidedById] IS NULL AND [decisionNote] IS NULL) OR ([status] IN (N'ACCEPTED',N'REJECTED') AND [decidedAt] IS NOT NULL AND [decidedAt]>=[createdAt] AND [decidedById] IS NOT NULL AND LEN([decisionNote]) >= 20)),
    CONSTRAINT [SanctionAppeal_self_check] CHECK ([decidedById] IS NULL OR [decidedById]<>[userId])
);
CREATE TABLE [dbo].[ReviewExclusion] (
    [id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [ReviewExclusion_id_df] DEFAULT (newid()),
    [requestId] UNIQUEIDENTIFIER NOT NULL,
    [direction] NVARCHAR(24) NOT NULL,
    [reportId] UNIQUEIDENTIFIER NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [ReviewExclusion_createdAt_df] DEFAULT (sysutcdatetime()),
    CONSTRAINT [ReviewExclusion_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [ReviewExclusion_requestId_direction_key] UNIQUE NONCLUSTERED ([requestId], [direction]),
    CONSTRAINT [ReviewExclusion_direction_check] CHECK ([direction] IN (N'CLIENT_TO_PROVIDER',N'PROVIDER_TO_CLIENT'))
);
CREATE TABLE [dbo].[ProfileContentRemoval] (
    [id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [ProfileContentRemoval_id_df] DEFAULT (newid()),
    [providerProfileId] UNIQUEIDENTIFIER NOT NULL,
    [field] NVARCHAR(16) NOT NULL,
    [previousValue] NVARCHAR(1000) NOT NULL,
    [reportId] UNIQUEIDENTIFIER NULL,
    [actorId] UNIQUEIDENTIFIER NOT NULL,
    [note] NVARCHAR(1000) NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [ProfileContentRemoval_createdAt_df] DEFAULT (sysutcdatetime()),
    CONSTRAINT [ProfileContentRemoval_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [ProfileContentRemoval_field_check] CHECK ([field] IN (N'BIO')),
    CONSTRAINT [ProfileContentRemoval_note_check] CHECK (LEN([note]) >= 20)
);
CREATE NONCLUSTERED INDEX [AccountSanction_userId_kind_liftedAt_idx] ON [dbo].[AccountSanction] ([userId], [kind], [liftedAt]);
CREATE NONCLUSTERED INDEX [AccountSanction_reportId_idx] ON [dbo].[AccountSanction] ([reportId]);
-- At most one suspension in force per account; lifted ones stay as history.
CREATE UNIQUE NONCLUSTERED INDEX [AccountSanction_active_suspension_key] ON [dbo].[AccountSanction] ([userId]) WHERE [kind] = N'SUSPENSION' AND [liftedAt] IS NULL;
CREATE NONCLUSTERED INDEX [SanctionAppeal_status_createdAt_idx] ON [dbo].[SanctionAppeal] ([status], [createdAt]);
CREATE NONCLUSTERED INDEX [SanctionAppeal_userId_idx] ON [dbo].[SanctionAppeal] ([userId]);
CREATE NONCLUSTERED INDEX [ReviewExclusion_reportId_idx] ON [dbo].[ReviewExclusion] ([reportId]);
CREATE NONCLUSTERED INDEX [ProfileContentRemoval_providerProfileId_createdAt_idx] ON [dbo].[ProfileContentRemoval] ([providerProfileId], [createdAt]);
CREATE NONCLUSTERED INDEX [ProfileContentRemoval_reportId_idx] ON [dbo].[ProfileContentRemoval] ([reportId]);
ALTER TABLE [dbo].[AccountSanction] ADD CONSTRAINT [AccountSanction_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE [dbo].[AccountSanction] ADD CONSTRAINT [AccountSanction_actorId_fkey] FOREIGN KEY ([actorId]) REFERENCES [dbo].[User] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE [dbo].[AccountSanction] ADD CONSTRAINT [AccountSanction_liftedById_fkey] FOREIGN KEY ([liftedById]) REFERENCES [dbo].[User] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE [dbo].[AccountSanction] ADD CONSTRAINT [AccountSanction_reportId_fkey] FOREIGN KEY ([reportId]) REFERENCES [dbo].[Report] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE [dbo].[SanctionAppeal] ADD CONSTRAINT [SanctionAppeal_sanctionId_fkey] FOREIGN KEY ([sanctionId]) REFERENCES [dbo].[AccountSanction] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE [dbo].[SanctionAppeal] ADD CONSTRAINT [SanctionAppeal_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE [dbo].[SanctionAppeal] ADD CONSTRAINT [SanctionAppeal_decidedById_fkey] FOREIGN KEY ([decidedById]) REFERENCES [dbo].[User] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE [dbo].[ReviewExclusion] ADD CONSTRAINT [ReviewExclusion_requestId_fkey] FOREIGN KEY ([requestId]) REFERENCES [dbo].[ServiceRequest] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE [dbo].[ReviewExclusion] ADD CONSTRAINT [ReviewExclusion_reportId_fkey] FOREIGN KEY ([reportId]) REFERENCES [dbo].[Report] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE [dbo].[ProfileContentRemoval] ADD CONSTRAINT [ProfileContentRemoval_providerProfileId_fkey] FOREIGN KEY ([providerProfileId]) REFERENCES [dbo].[ProviderProfile] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE [dbo].[ProfileContentRemoval] ADD CONSTRAINT [ProfileContentRemoval_reportId_fkey] FOREIGN KEY ([reportId]) REFERENCES [dbo].[Report] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE [dbo].[ProfileContentRemoval] ADD CONSTRAINT [ProfileContentRemoval_actorId_fkey] FOREIGN KEY ([actorId]) REFERENCES [dbo].[User] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
-- Separate compilation batches inside the same transaction; never GO.
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[AccountSanction_NoDelete] ON [dbo].[AccountSanction] INSTEAD OF DELETE AS BEGIN SET NOCOUNT ON; THROW 50810, ''Sanctions are never deleted; lift instead.'', 1; END';
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[AccountSanction_SetOnce] ON [dbo].[AccountSanction] AFTER UPDATE AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM inserted i JOIN deleted d ON d.[id]=i.[id] WHERE i.[userId]<>d.[userId] OR i.[kind]<>d.[kind] OR i.[reasonCode]<>d.[reasonCode] OR i.[note] COLLATE Latin1_General_100_BIN2 <> d.[note] COLLATE Latin1_General_100_BIN2 OR i.[actorId]<>d.[actorId] OR i.[createdAt]<>d.[createdAt] OR ISNULL(CONVERT(NVARCHAR(36),i.[reportId]),N'''')<>ISNULL(CONVERT(NVARCHAR(36),d.[reportId]),N'''') OR ISNULL(i.[endsAt],''19000101'')<>ISNULL(d.[endsAt],''19000101'') OR (d.[acknowledgedAt] IS NOT NULL AND (i.[acknowledgedAt] IS NULL OR i.[acknowledgedAt]<>d.[acknowledgedAt])) OR (d.[liftedAt] IS NOT NULL AND (i.[liftedAt] IS NULL OR i.[liftedAt]<>d.[liftedAt] OR ISNULL(CONVERT(NVARCHAR(36),i.[liftedById]),N'''')<>ISNULL(CONVERT(NVARCHAR(36),d.[liftedById]),N'''') OR ISNULL(i.[liftNote],N'''') COLLATE Latin1_General_100_BIN2 <> ISNULL(d.[liftNote],N'''') COLLATE Latin1_General_100_BIN2))) THROW 50811, ''AccountSanction only accepts a single acknowledgement and a single lift.'', 1; END';
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[SanctionAppeal_NoDelete] ON [dbo].[SanctionAppeal] INSTEAD OF DELETE AS BEGIN SET NOCOUNT ON; THROW 50812, ''Appeals are never deleted.'', 1; END';
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[SanctionAppeal_DecideOnce] ON [dbo].[SanctionAppeal] AFTER UPDATE AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM inserted i JOIN deleted d ON d.[id]=i.[id] WHERE i.[sanctionId]<>d.[sanctionId] OR i.[userId]<>d.[userId] OR i.[createdAt]<>d.[createdAt] OR i.[message] COLLATE Latin1_General_100_BIN2 <> d.[message] COLLATE Latin1_General_100_BIN2 OR d.[status]<>N''OPEN'') THROW 50813, ''SanctionAppeal is decided once.'', 1; END';
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[ReviewExclusion_AppendOnly] ON [dbo].[ReviewExclusion] INSTEAD OF UPDATE, DELETE AS BEGIN SET NOCOUNT ON; THROW 50814, ''ReviewExclusion is append-only.'', 1; END';
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[ProfileContentRemoval_AppendOnly] ON [dbo].[ProfileContentRemoval] INSTEAD OF UPDATE, DELETE AS BEGIN SET NOCOUNT ON; THROW 50815, ''ProfileContentRemoval is append-only.'', 1; END';
COMMIT TRANSACTION;
END TRY
BEGIN CATCH
IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
THROW;
END CATCH;

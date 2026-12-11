-- Phase 3.0 B2/B3: user reports (incl. review disputes) and user blocks.
-- Additive only: three new tables, indexes, FKs and history-protection triggers.
-- Prepared only. Do not execute without separate environment approval.
SET XACT_ABORT ON;
BEGIN TRY
BEGIN TRANSACTION;
IF DB_NAME() <> N'OminiDB' THROW 50700, 'Expected OminiDB.', 1;
IF COALESCE(CONVERT(INT,CONNECTIONPROPERTY('local_tcp_port')),0) <> 15433 THROW 50701, 'Only isolated test port 15433.', 1;
IF OBJECT_ID(N'[dbo].[User]', N'U') IS NULL OR OBJECT_ID(N'[dbo].[AdminAuditLog]', N'U') IS NULL THROW 50702, 'Apply the admin foundation migration first.', 1;
IF OBJECT_ID(N'[dbo].[Report]', N'U') IS NOT NULL OR OBJECT_ID(N'[dbo].[ReportEvent]', N'U') IS NOT NULL OR OBJECT_ID(N'[dbo].[UserBlock]', N'U') IS NOT NULL OR OBJECT_ID(N'[dbo].[Report_NoDelete]', N'TR') IS NOT NULL OR OBJECT_ID(N'[dbo].[ReportEvent_AppendOnly]', N'TR') IS NOT NULL OR OBJECT_ID(N'[dbo].[UserBlock_RemoveOnly]', N'TR') IS NOT NULL OR OBJECT_ID(N'[dbo].[UserBlock_NoDelete]', N'TR') IS NOT NULL THROW 50703, 'Moderation objects exist; inspect migration history.', 1;
CREATE TABLE [dbo].[Report] (
    [id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [Report_id_df] DEFAULT (newid()),
    [reporterId] UNIQUEIDENTIFIER NOT NULL,
    [subjectUserId] UNIQUEIDENTIFIER NOT NULL,
    [targetType] NVARCHAR(16) NOT NULL,
    [targetId] UNIQUEIDENTIFIER NOT NULL,
    [targetNameSnapshot] NVARCHAR(120) NOT NULL,
    [reason] NVARCHAR(24) NOT NULL,
    [details] NVARCHAR(1000) NULL,
    [status] NVARCHAR(12) NOT NULL CONSTRAINT [Report_status_df] DEFAULT (N'OPEN'),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Report_createdAt_df] DEFAULT (sysutcdatetime()),
    [updatedAt] DATETIME2 NOT NULL CONSTRAINT [Report_updatedAt_df] DEFAULT (sysutcdatetime()),
    [resolvedAt] DATETIME2 NULL,
    CONSTRAINT [Report_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [Report_targetType_check] CHECK ([targetType] IN (N'PROVIDER',N'REQUEST_USER',N'REQUEST_REVIEW')),
    CONSTRAINT [Report_reason_check] CHECK ([reason] IN (N'OFFENSIVE_CONTENT',N'FRAUD',N'IMPERSONATION',N'HARASSMENT',N'SERVICE_NOT_PROVIDED',N'REVIEW_DISPUTE',N'OTHER')),
    CONSTRAINT [Report_dispute_check] CHECK (([targetType]=N'REQUEST_REVIEW' AND [reason]=N'REVIEW_DISPUTE') OR ([targetType]<>N'REQUEST_REVIEW' AND [reason]<>N'REVIEW_DISPUTE')),
    CONSTRAINT [Report_status_check] CHECK (([status] IN (N'OPEN',N'IN_REVIEW') AND [resolvedAt] IS NULL) OR ([status] IN (N'UPHELD',N'DISMISSED') AND [resolvedAt] IS NOT NULL AND [resolvedAt]>=[createdAt])),
    CONSTRAINT [Report_self_check] CHECK ([reporterId]<>[subjectUserId]),
    CONSTRAINT [Report_details_check] CHECK ([details] IS NULL OR LEN([details]) >= 1)
);
CREATE TABLE [dbo].[ReportEvent] (
    [id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [ReportEvent_id_df] DEFAULT (newid()),
    [reportId] UNIQUEIDENTIFIER NOT NULL,
    [actorId] UNIQUEIDENTIFIER NOT NULL,
    [action] NVARCHAR(24) NOT NULL,
    [fromStatus] NVARCHAR(12) NULL,
    [toStatus] NVARCHAR(12) NOT NULL,
    [note] NVARCHAR(1000) NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [ReportEvent_createdAt_df] DEFAULT (sysutcdatetime()),
    CONSTRAINT [ReportEvent_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [ReportEvent_action_check] CHECK (LEN([action]) >= 3 AND [action] COLLATE Latin1_General_100_BIN2 NOT LIKE '%[^A-Z_]%'),
    CONSTRAINT [ReportEvent_status_check] CHECK ([toStatus] IN (N'OPEN',N'IN_REVIEW',N'UPHELD',N'DISMISSED') AND ([fromStatus] IS NULL OR [fromStatus] IN (N'OPEN',N'IN_REVIEW',N'UPHELD',N'DISMISSED')))
);
CREATE TABLE [dbo].[UserBlock] (
    [id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [UserBlock_id_df] DEFAULT (newid()),
    [blockerId] UNIQUEIDENTIFIER NOT NULL,
    [blockedId] UNIQUEIDENTIFIER NOT NULL,
    [nameSnapshot] NVARCHAR(120) NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [UserBlock_createdAt_df] DEFAULT (sysutcdatetime()),
    [removedAt] DATETIME2 NULL,
    CONSTRAINT [UserBlock_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [UserBlock_self_check] CHECK ([blockerId]<>[blockedId]),
    CONSTRAINT [UserBlock_dates_check] CHECK ([removedAt] IS NULL OR [removedAt]>=[createdAt])
);
CREATE NONCLUSTERED INDEX [Report_status_createdAt_idx] ON [dbo].[Report] ([status], [createdAt]);
CREATE NONCLUSTERED INDEX [Report_reporterId_createdAt_idx] ON [dbo].[Report] ([reporterId], [createdAt]);
CREATE NONCLUSTERED INDEX [Report_subjectUserId_createdAt_idx] ON [dbo].[Report] ([subjectUserId], [createdAt]);
CREATE NONCLUSTERED INDEX [Report_targetType_targetId_idx] ON [dbo].[Report] ([targetType], [targetId]);
-- One open report per reporter and target; resolved reports stay as history.
CREATE UNIQUE NONCLUSTERED INDEX [Report_open_reporter_target_key] ON [dbo].[Report] ([reporterId], [targetType], [targetId]) WHERE [status] IN (N'OPEN', N'IN_REVIEW');
CREATE NONCLUSTERED INDEX [ReportEvent_reportId_createdAt_idx] ON [dbo].[ReportEvent] ([reportId], [createdAt]);
CREATE NONCLUSTERED INDEX [UserBlock_blockerId_removedAt_idx] ON [dbo].[UserBlock] ([blockerId], [removedAt]);
CREATE NONCLUSTERED INDEX [UserBlock_blockedId_removedAt_idx] ON [dbo].[UserBlock] ([blockedId], [removedAt]);
-- One active block per ordered pair; removed blocks stay as history.
CREATE UNIQUE NONCLUSTERED INDEX [UserBlock_active_pair_key] ON [dbo].[UserBlock] ([blockerId], [blockedId]) WHERE [removedAt] IS NULL;
ALTER TABLE [dbo].[Report] ADD CONSTRAINT [Report_reporterId_fkey] FOREIGN KEY ([reporterId]) REFERENCES [dbo].[User] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE [dbo].[Report] ADD CONSTRAINT [Report_subjectUserId_fkey] FOREIGN KEY ([subjectUserId]) REFERENCES [dbo].[User] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE [dbo].[ReportEvent] ADD CONSTRAINT [ReportEvent_reportId_fkey] FOREIGN KEY ([reportId]) REFERENCES [dbo].[Report] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE [dbo].[ReportEvent] ADD CONSTRAINT [ReportEvent_actorId_fkey] FOREIGN KEY ([actorId]) REFERENCES [dbo].[User] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE [dbo].[UserBlock] ADD CONSTRAINT [UserBlock_blockerId_fkey] FOREIGN KEY ([blockerId]) REFERENCES [dbo].[User] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE [dbo].[UserBlock] ADD CONSTRAINT [UserBlock_blockedId_fkey] FOREIGN KEY ([blockedId]) REFERENCES [dbo].[User] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
-- Separate compilation batches inside the same transaction; never GO.
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[Report_NoDelete] ON [dbo].[Report] INSTEAD OF DELETE AS BEGIN SET NOCOUNT ON; THROW 50710, ''Reports are never deleted.'', 1; END';
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[ReportEvent_AppendOnly] ON [dbo].[ReportEvent] INSTEAD OF UPDATE, DELETE AS BEGIN SET NOCOUNT ON; THROW 50711, ''ReportEvent is append-only.'', 1; END';
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[UserBlock_NoDelete] ON [dbo].[UserBlock] INSTEAD OF DELETE AS BEGIN SET NOCOUNT ON; THROW 50712, ''Block history cannot be deleted; unblock instead.'', 1; END';
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[UserBlock_RemoveOnly] ON [dbo].[UserBlock] AFTER UPDATE AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM inserted i JOIN deleted d ON d.[id]=i.[id] WHERE i.[blockerId]<>d.[blockerId] OR i.[blockedId]<>d.[blockedId] OR i.[createdAt]<>d.[createdAt] OR i.[nameSnapshot] COLLATE Latin1_General_100_BIN2 <> d.[nameSnapshot] COLLATE Latin1_General_100_BIN2 OR (d.[removedAt] IS NOT NULL AND (i.[removedAt] IS NULL OR i.[removedAt]<>d.[removedAt]))) THROW 50713, ''UserBlock only accepts a single removal.'', 1; END';
COMMIT TRANSACTION;
END TRY
BEGIN CATCH
IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
THROW;
END CATCH;

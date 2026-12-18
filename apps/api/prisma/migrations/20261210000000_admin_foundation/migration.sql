-- Phase 3.0/3.1 B1: administrative grants and append-only audit trail.
-- Additive only: two new tables, indexes, FKs and history-protection triggers.
-- No grant is created here; administrators are granted by a separate owner script.
-- Prepared only. Do not execute without separate environment approval.
SET XACT_ABORT ON;
BEGIN TRY
BEGIN TRANSACTION;
IF DB_NAME() <> N'OminiDB' THROW 50600, 'Expected OminiDB.', 1;
IF COALESCE(CONVERT(INT,CONNECTIONPROPERTY('local_tcp_port')),0) <> 15433 THROW 50601, 'Only isolated test port 15433.', 1;
IF OBJECT_ID(N'[dbo].[User]', N'U') IS NULL THROW 50602, 'Apply previous phases first.', 1;
IF OBJECT_ID(N'[dbo].[AdminGrant]', N'U') IS NOT NULL OR OBJECT_ID(N'[dbo].[AdminAuditLog]', N'U') IS NOT NULL OR OBJECT_ID(N'[dbo].[AdminGrant_NoDelete]', N'TR') IS NOT NULL OR OBJECT_ID(N'[dbo].[AdminGrant_RevokeOnly]', N'TR') IS NOT NULL OR OBJECT_ID(N'[dbo].[AdminAuditLog_AppendOnly]', N'TR') IS NOT NULL THROW 50603, 'Admin objects exist; inspect migration history.', 1;
CREATE TABLE [dbo].[AdminGrant] (
    [id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [AdminGrant_id_df] DEFAULT (newid()),
    [userId] UNIQUEIDENTIFIER NOT NULL,
    [reason] NVARCHAR(500) NOT NULL,
    [grantedAt] DATETIME2 NOT NULL CONSTRAINT [AdminGrant_grantedAt_df] DEFAULT (sysutcdatetime()),
    [revokedAt] DATETIME2 NULL,
    [revokeReason] NVARCHAR(500) NULL,
    CONSTRAINT [AdminGrant_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [AdminGrant_reason_check] CHECK (LEN([reason]) >= 10),
    CONSTRAINT [AdminGrant_revoke_check] CHECK (([revokedAt] IS NULL AND [revokeReason] IS NULL) OR ([revokedAt] IS NOT NULL AND [revokedAt] >= [grantedAt] AND LEN([revokeReason]) >= 10))
);
CREATE TABLE [dbo].[AdminAuditLog] (
    [id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [AdminAuditLog_id_df] DEFAULT (newid()),
    [actorId] UNIQUEIDENTIFIER NOT NULL,
    [action] NVARCHAR(40) NOT NULL,
    [targetType] NVARCHAR(24) NOT NULL,
    [targetId] NVARCHAR(64) NULL,
    [reason] NVARCHAR(1000) NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [AdminAuditLog_createdAt_df] DEFAULT (sysutcdatetime()),
    CONSTRAINT [AdminAuditLog_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [AdminAuditLog_action_check] CHECK (LEN([action]) >= 3 AND [action] COLLATE Latin1_General_100_BIN2 NOT LIKE '%[^A-Z_]%'),
    CONSTRAINT [AdminAuditLog_targetType_check] CHECK (LEN([targetType]) >= 3 AND [targetType] COLLATE Latin1_General_100_BIN2 NOT LIKE '%[^A-Z_]%')
);
CREATE NONCLUSTERED INDEX [AdminGrant_userId_idx] ON [dbo].[AdminGrant] ([userId]);
-- One active grant per user; revoked rows stay as history.
CREATE UNIQUE NONCLUSTERED INDEX [AdminGrant_active_userId_key] ON [dbo].[AdminGrant] ([userId]) WHERE [revokedAt] IS NULL;
CREATE NONCLUSTERED INDEX [AdminAuditLog_createdAt_idx] ON [dbo].[AdminAuditLog] ([createdAt]);
CREATE NONCLUSTERED INDEX [AdminAuditLog_actorId_createdAt_idx] ON [dbo].[AdminAuditLog] ([actorId], [createdAt]);
CREATE NONCLUSTERED INDEX [AdminAuditLog_targetType_targetId_idx] ON [dbo].[AdminAuditLog] ([targetType], [targetId]);
ALTER TABLE [dbo].[AdminGrant] ADD CONSTRAINT [AdminGrant_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE [dbo].[AdminAuditLog] ADD CONSTRAINT [AdminAuditLog_actorId_fkey] FOREIGN KEY ([actorId]) REFERENCES [dbo].[User] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
-- Separate compilation batches inside the same transaction; never GO.
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[AdminGrant_NoDelete] ON [dbo].[AdminGrant] INSTEAD OF DELETE AS BEGIN SET NOCOUNT ON; THROW 50610, ''AdminGrant history cannot be deleted; revoke instead.'', 1; END';
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[AdminGrant_RevokeOnly] ON [dbo].[AdminGrant] AFTER UPDATE AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM inserted i JOIN deleted d ON d.[id]=i.[id] WHERE i.[userId]<>d.[userId] OR i.[grantedAt]<>d.[grantedAt] OR i.[reason] COLLATE Latin1_General_100_BIN2 <> d.[reason] COLLATE Latin1_General_100_BIN2 OR (d.[revokedAt] IS NOT NULL AND (i.[revokedAt] IS NULL OR i.[revokedAt]<>d.[revokedAt] OR ISNULL(i.[revokeReason],N'''') COLLATE Latin1_General_100_BIN2 <> ISNULL(d.[revokeReason],N'''') COLLATE Latin1_General_100_BIN2))) THROW 50611, ''AdminGrant only accepts a single revocation.'', 1; END';
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[AdminAuditLog_AppendOnly] ON [dbo].[AdminAuditLog] INSTEAD OF UPDATE, DELETE AS BEGIN SET NOCOUNT ON; THROW 50612, ''AdminAuditLog is append-only.'', 1; END';
COMMIT TRANSACTION;
END TRY
BEGIN CATCH
IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
THROW;
END CATCH;

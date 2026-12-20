-- Phase 3.4: the provider's private finance ledger.
-- Additive only: two new tables (current state + immutable revisions),
-- indexes, foreign keys, CHECK constraints and protection triggers.
-- Money is an integer number of centavos; dates are calendar DATEs.
-- Physical deletion is refused by the database unless the owner's account
-- was deleted or the entry has been in the trash for more than 30 days.
-- Prepared only. Do not execute without separate environment approval.
SET XACT_ABORT ON;
BEGIN TRY
BEGIN TRANSACTION;
IF DB_NAME() <> N'OminiDB' THROW 51000, 'Expected OminiDB.', 1;
IF COALESCE(CONVERT(INT,CONNECTIONPROPERTY('local_tcp_port')),0) <> 15433 THROW 51001, 'Only isolated test port 15433.', 1;
IF OBJECT_ID(N'[dbo].[ServiceRequest]', N'U') IS NULL OR COL_LENGTH('dbo.User', 'deletedAt') IS NULL THROW 51002, 'Apply the account deletion migration first.', 1;
IF OBJECT_ID(N'[dbo].[FinanceEntry]', N'U') IS NOT NULL OR OBJECT_ID(N'[dbo].[FinanceEntryRevision]', N'U') IS NOT NULL OR OBJECT_ID(N'[dbo].[FinanceEntry_RequestOwner]', N'TR') IS NOT NULL OR OBJECT_ID(N'[dbo].[FinanceEntry_Immutable]', N'TR') IS NOT NULL OR OBJECT_ID(N'[dbo].[FinanceEntry_PurgeGuard]', N'TR') IS NOT NULL OR OBJECT_ID(N'[dbo].[FinanceRevision_Consistent]', N'TR') IS NOT NULL OR OBJECT_ID(N'[dbo].[FinanceRevision_AppendOnly]', N'TR') IS NOT NULL OR OBJECT_ID(N'[dbo].[FinanceRevision_PurgeGuard]', N'TR') IS NOT NULL THROW 51003, 'Finance objects exist; inspect migration history.', 1;
CREATE TABLE [dbo].[FinanceEntry] (
    [id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [FinanceEntry_id_df] DEFAULT (newid()),
    [userId] UNIQUEIDENTIFIER NOT NULL,
    [kind] NVARCHAR(16) NOT NULL,
    [amountCents] INT NOT NULL,
    [occurredOn] DATE NOT NULL,
    [description] NVARCHAR(120) NOT NULL,
    [category] NVARCHAR(32) NOT NULL,
    [paymentMethod] NVARCHAR(16) NULL,
    [clientName] NVARCHAR(80) NULL,
    [status] NVARCHAR(16) NOT NULL,
    [dueOn] DATE NULL,
    [receivedOn] DATE NULL,
    [requestId] UNIQUEIDENTIFIER NULL,
    [deletedAt] DATETIME2 NULL,
    [version] INT NOT NULL CONSTRAINT [FinanceEntry_version_df] DEFAULT (1),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [FinanceEntry_createdAt_df] DEFAULT (sysutcdatetime()),
    [updatedAt] DATETIME2 NOT NULL CONSTRAINT [FinanceEntry_updatedAt_df] DEFAULT (sysutcdatetime()),
    CONSTRAINT [FinanceEntry_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [FinanceEntry_kind_check] CHECK ([kind] COLLATE Latin1_General_100_BIN2 IN (N'INCOME', N'EXPENSE')),
    CONSTRAINT [FinanceEntry_amount_check] CHECK ([amountCents] BETWEEN 1 AND 99999999),
    CONSTRAINT [FinanceEntry_dates_check] CHECK ([occurredOn] BETWEEN '2000-01-01' AND '2099-12-31' AND ([dueOn] IS NULL OR [dueOn] BETWEEN '2000-01-01' AND '2099-12-31') AND ([receivedOn] IS NULL OR [receivedOn] BETWEEN '2000-01-01' AND '2099-12-31')),
    CONSTRAINT [FinanceEntry_description_check] CHECK (LEN([description]) >= 1 AND CHARINDEX(NCHAR(10), [description]) = 0 AND CHARINDEX(NCHAR(13), [description]) = 0),
    CONSTRAINT [FinanceEntry_category_check] CHECK (([kind] = N'INCOME' AND [category] COLLATE Latin1_General_100_BIN2 IN (N'SERVICE', N'OTHER_INCOME')) OR ([kind] = N'EXPENSE' AND [category] COLLATE Latin1_General_100_BIN2 IN (N'MATERIAL', N'TRANSPORT', N'TOOLS', N'FOOD', N'TAXES', N'OTHER_EXPENSE'))),
    CONSTRAINT [FinanceEntry_payment_check] CHECK ([paymentMethod] IS NULL OR [paymentMethod] COLLATE Latin1_General_100_BIN2 IN (N'PIX', N'CASH', N'CARD', N'TRANSFER', N'OTHER')),
    CONSTRAINT [FinanceEntry_client_check] CHECK ([clientName] IS NULL OR (LEN([clientName]) >= 1 AND CHARINDEX(NCHAR(10), [clientName]) = 0 AND CHARINDEX(NCHAR(13), [clientName]) = 0)),
    CONSTRAINT [FinanceEntry_status_check] CHECK (([kind] = N'EXPENSE' AND [status] COLLATE Latin1_General_100_BIN2 = N'PAID' AND [dueOn] IS NULL AND [receivedOn] IS NULL AND [clientName] IS NULL AND [requestId] IS NULL) OR ([kind] = N'INCOME' AND (([status] COLLATE Latin1_General_100_BIN2 = N'RECEIVED' AND [receivedOn] IS NOT NULL) OR ([status] COLLATE Latin1_General_100_BIN2 = N'PENDING' AND [dueOn] IS NOT NULL AND [receivedOn] IS NULL)))),
    CONSTRAINT [FinanceEntry_version_check] CHECK ([version] >= 1),
    CONSTRAINT [FinanceEntry_deleted_check] CHECK ([deletedAt] IS NULL OR [deletedAt] >= [createdAt])
);
CREATE TABLE [dbo].[FinanceEntryRevision] (
    [id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [FinanceEntryRevision_id_df] DEFAULT (newid()),
    [entryId] UNIQUEIDENTIFIER NOT NULL,
    [userId] UNIQUEIDENTIFIER NOT NULL,
    [action] NVARCHAR(16) NOT NULL,
    [version] INT NOT NULL,
    [amountCents] INT NOT NULL,
    [occurredOn] DATE NOT NULL,
    [description] NVARCHAR(120) NOT NULL,
    [category] NVARCHAR(32) NOT NULL,
    [paymentMethod] NVARCHAR(16) NULL,
    [clientName] NVARCHAR(80) NULL,
    [status] NVARCHAR(16) NOT NULL,
    [dueOn] DATE NULL,
    [receivedOn] DATE NULL,
    [idempotencyKey] UNIQUEIDENTIFIER NOT NULL,
    [payloadHash] CHAR(64) NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [FinanceEntryRevision_createdAt_df] DEFAULT (sysutcdatetime()),
    CONSTRAINT [FinanceEntryRevision_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [FinanceEntryRevision_userId_idempotencyKey_key] UNIQUE NONCLUSTERED ([userId], [idempotencyKey]),
    CONSTRAINT [FinanceEntryRevision_entryId_version_key] UNIQUE NONCLUSTERED ([entryId], [version]),
    CONSTRAINT [FinanceEntryRevision_action_check] CHECK ([action] COLLATE Latin1_General_100_BIN2 IN (N'CREATE', N'UPDATE', N'RECEIVE', N'DELETE', N'RESTORE')),
    CONSTRAINT [FinanceEntryRevision_version_check] CHECK ([version] >= 1 AND ([action] <> N'CREATE' OR [version] = 1)),
    CONSTRAINT [FinanceEntryRevision_amount_check] CHECK ([amountCents] BETWEEN 1 AND 99999999),
    CONSTRAINT [FinanceEntryRevision_hash_check] CHECK (LEN([payloadHash]) = 64)
);
CREATE NONCLUSTERED INDEX [FinanceEntry_userId_occurredOn_idx] ON [dbo].[FinanceEntry] ([userId], [occurredOn]);
CREATE NONCLUSTERED INDEX [FinanceEntry_userId_receivedOn_idx] ON [dbo].[FinanceEntry] ([userId], [receivedOn]);
CREATE NONCLUSTERED INDEX [FinanceEntry_userId_status_dueOn_idx] ON [dbo].[FinanceEntry] ([userId], [status], [dueOn]);
CREATE NONCLUSTERED INDEX [FinanceEntry_userId_deletedAt_idx] ON [dbo].[FinanceEntry] ([userId], [deletedAt]);
-- At most one active income per completed request; trashed ones do not block a new one.
CREATE UNIQUE NONCLUSTERED INDEX [FinanceEntry_active_request_key] ON [dbo].[FinanceEntry] ([requestId]) WHERE [requestId] IS NOT NULL AND [deletedAt] IS NULL;
ALTER TABLE [dbo].[FinanceEntry] ADD CONSTRAINT [FinanceEntry_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE [dbo].[FinanceEntry] ADD CONSTRAINT [FinanceEntry_requestId_fkey] FOREIGN KEY ([requestId]) REFERENCES [dbo].[ServiceRequest] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE [dbo].[FinanceEntryRevision] ADD CONSTRAINT [FinanceEntryRevision_entryId_fkey] FOREIGN KEY ([entryId]) REFERENCES [dbo].[FinanceEntry] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE [dbo].[FinanceEntryRevision] ADD CONSTRAINT [FinanceEntryRevision_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
-- Separate compilation batches inside the same transaction; never GO.
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[FinanceEntry_RequestOwner] ON [dbo].[FinanceEntry] AFTER INSERT AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM inserted i LEFT JOIN [dbo].[ServiceRequest] r ON r.[id]=i.[requestId] WHERE i.[requestId] IS NOT NULL AND (r.[id] IS NULL OR r.[providerUserId]<>i.[userId] OR r.[status] COLLATE Latin1_General_100_BIN2 <> N''COMPLETED'')) THROW 51020, ''A linked request must be a completed request of the same provider.'', 1; END';
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[FinanceEntry_Immutable] ON [dbo].[FinanceEntry] AFTER UPDATE AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM inserted i JOIN deleted d ON d.[id]=i.[id] WHERE i.[userId]<>d.[userId] OR i.[kind] COLLATE Latin1_General_100_BIN2 <> d.[kind] COLLATE Latin1_General_100_BIN2 OR ISNULL(CONVERT(NVARCHAR(36),i.[requestId]),N'''')<>ISNULL(CONVERT(NVARCHAR(36),d.[requestId]),N'''') OR i.[createdAt]<>d.[createdAt] OR i.[version]<>d.[version]+1) THROW 51021, ''Owner, kind, request and creation date never change; version moves by one.'', 1; END';
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[FinanceEntry_PurgeGuard] ON [dbo].[FinanceEntry] AFTER DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM deleted d JOIN [dbo].[User] u ON u.[id]=d.[userId] WHERE u.[deletedAt] IS NULL AND (d.[deletedAt] IS NULL OR d.[deletedAt] > DATEADD(DAY,-30,SYSUTCDATETIME()))) THROW 51022, ''Finance entries are only purged for deleted accounts or after 30 days in the trash.'', 1; END';
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[FinanceRevision_Consistent] ON [dbo].[FinanceEntryRevision] AFTER INSERT AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM inserted r LEFT JOIN [dbo].[FinanceEntry] e ON e.[id]=r.[entryId] WHERE e.[id] IS NULL OR e.[userId]<>r.[userId] OR e.[version]<>r.[version]) THROW 51023, ''A revision must match its entry owner and current version.'', 1; END';
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[FinanceRevision_AppendOnly] ON [dbo].[FinanceEntryRevision] INSTEAD OF UPDATE AS BEGIN SET NOCOUNT ON; THROW 51024, ''Finance revisions are append-only.'', 1; END';
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[FinanceRevision_PurgeGuard] ON [dbo].[FinanceEntryRevision] AFTER DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM deleted r JOIN [dbo].[User] u ON u.[id]=r.[userId] WHERE u.[deletedAt] IS NULL AND NOT EXISTS (SELECT 1 FROM [dbo].[FinanceEntry] e WHERE e.[id]=r.[entryId] AND e.[deletedAt] IS NOT NULL AND e.[deletedAt] <= DATEADD(DAY,-30,SYSUTCDATETIME()))) THROW 51025, ''Finance revisions are only purged with their account or their expired trashed entry.'', 1; END';
COMMIT TRANSACTION;
END TRY
BEGIN CATCH
IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
THROW;
END CATCH;

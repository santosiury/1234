-- Prepared only. No historical data is rewritten or marked verified.
SET XACT_ABORT ON;
BEGIN TRY
BEGIN TRANSACTION;
IF DB_NAME() <> N'OminiDB' THROW 50400, 'Expected OminiDB.', 1;
IF COALESCE(CONVERT(INT,CONNECTIONPROPERTY('local_tcp_port')),0) <> 15433 THROW 50401, 'Only isolated test port 15433.', 1;
IF OBJECT_ID(N'[dbo].[User]', N'U') IS NULL OR OBJECT_ID(N'[dbo].[AuthCredential]', N'U') IS NULL THROW 50402, 'Authentication base is required.', 1;
IF OBJECT_ID(N'[dbo].[IdentityChallenge]', N'U') IS NOT NULL OR OBJECT_ID(N'[dbo].[ContactVerification]', N'U') IS NOT NULL OR OBJECT_ID(N'[dbo].[User_InvalidateIdentity]', N'TR') IS NOT NULL OR OBJECT_ID(N'[dbo].[RecoveryOutbox]', N'U') IS NOT NULL THROW 50403, 'Identity objects exist; inspect migration history.', 1;
CREATE TABLE [dbo].[IdentityChallenge] (
    [id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [IdentityChallenge_id_df] DEFAULT (newid()),
    [userId] UNIQUEIDENTIFIER NOT NULL,
    [purpose] NVARCHAR(24) NOT NULL,
    [recipientHash] CHAR(64) NOT NULL,
    [secretHash] CHAR(64) NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [IdentityChallenge_createdAt_df] DEFAULT (sysutcdatetime()),
    [expiresAt] DATETIME2 NOT NULL,
    [consumedAt] DATETIME2 NULL,
    [attempts] INT NOT NULL CONSTRAINT [IdentityChallenge_attempts_df] DEFAULT (0),
    [deliveryState] NVARCHAR(8) NOT NULL CONSTRAINT [IdentityChallenge_deliveryState_df] DEFAULT (N'PENDING'),
    CONSTRAINT [IdentityChallenge_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [IdentityChallenge_purpose_check] CHECK ([purpose] IN (N'PASSWORD_RESET',N'EMAIL_VERIFY',N'PHONE_VERIFY')),
    CONSTRAINT [IdentityChallenge_attempts_check] CHECK ([attempts] BETWEEN 0 AND 5),
    CONSTRAINT [IdentityChallenge_delivery_check] CHECK ([deliveryState] IN (N'PENDING',N'SENT',N'FAILED')),
    CONSTRAINT [IdentityChallenge_dates_check] CHECK ([expiresAt]>[createdAt] AND ([consumedAt] IS NULL OR [consumedAt]>=[createdAt])),
    CONSTRAINT [IdentityChallenge_hashes_check] CHECK ([recipientHash] COLLATE Latin1_General_100_BIN2 NOT LIKE '%[^0-9a-f]%' AND [secretHash] COLLATE Latin1_General_100_BIN2 NOT LIKE '%[^0-9a-f]%')
);
CREATE TABLE [dbo].[ContactVerification] (
    [userId] UNIQUEIDENTIFIER NOT NULL,
    [purpose] NVARCHAR(24) NOT NULL,
    [recipientHash] CHAR(64) NOT NULL,
    [verifiedAt] DATETIME2 NOT NULL,
    [invalidatedAt] DATETIME2 NULL,
    CONSTRAINT [ContactVerification_pkey] PRIMARY KEY CLUSTERED ([userId], [purpose]),
    CONSTRAINT [ContactVerification_purpose_check] CHECK ([purpose] IN (N'EMAIL_VERIFY',N'PHONE_VERIFY')),
    CONSTRAINT [ContactVerification_dates_check] CHECK ([invalidatedAt] IS NULL OR [invalidatedAt]>=[verifiedAt]),
    CONSTRAINT [ContactVerification_hash_check] CHECK ([recipientHash] COLLATE Latin1_General_100_BIN2 NOT LIKE '%[^0-9a-f]%')
);
CREATE NONCLUSTERED INDEX [IdentityChallenge_userId_purpose_createdAt_idx] ON [dbo].[IdentityChallenge] ([userId], [purpose], [createdAt]);
CREATE NONCLUSTERED INDEX [IdentityChallenge_recipientHash_purpose_createdAt_idx] ON [dbo].[IdentityChallenge] ([recipientHash], [purpose], [createdAt]);
CREATE NONCLUSTERED INDEX [IdentityChallenge_purpose_secretHash_idx] ON [dbo].[IdentityChallenge] ([purpose], [secretHash]);
CREATE NONCLUSTERED INDEX [IdentityChallenge_expiresAt_idx] ON [dbo].[IdentityChallenge] ([expiresAt]);
ALTER TABLE [dbo].[IdentityChallenge] ADD CONSTRAINT [IdentityChallenge_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE [dbo].[ContactVerification] ADD CONSTRAINT [ContactVerification_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
CREATE TABLE [dbo].[RecoveryOutbox] (
    [id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [RecoveryOutbox_id_df] DEFAULT (newid()),
    [payload] NVARCHAR(1536) NULL,
    [recipientHash] CHAR(64) NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [RecoveryOutbox_createdAt_df] DEFAULT (sysutcdatetime()),
    [expiresAt] DATETIME2 NOT NULL,
    [availableAt] DATETIME2 NOT NULL CONSTRAINT [RecoveryOutbox_availableAt_df] DEFAULT (sysutcdatetime()),
    [leaseUntil] DATETIME2 NULL,
    [leaseToken] UNIQUEIDENTIFIER NULL,
    [attempts] INT NOT NULL CONSTRAINT [RecoveryOutbox_attempts_df] DEFAULT (0),
    [completedAt] DATETIME2 NULL,
    [failedAt] DATETIME2 NULL,
    CONSTRAINT [RecoveryOutbox_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [RecoveryOutbox_attempts_check] CHECK ([attempts] BETWEEN 0 AND 5),
    CONSTRAINT [RecoveryOutbox_dates_check] CHECK ([expiresAt]>[createdAt] AND [availableAt]>=[createdAt] AND ([completedAt] IS NULL OR [completedAt]>=[createdAt]) AND ([failedAt] IS NULL OR [failedAt]>=[createdAt])),
    CONSTRAINT [RecoveryOutbox_lease_check] CHECK (([leaseToken] IS NULL AND [leaseUntil] IS NULL) OR ([leaseToken] IS NOT NULL AND [leaseUntil] IS NOT NULL)),
    CONSTRAINT [RecoveryOutbox_terminal_check] CHECK (([completedAt] IS NULL OR [failedAt] IS NULL) AND (([completedAt] IS NULL AND [failedAt] IS NULL AND [payload] IS NOT NULL) OR (([completedAt] IS NOT NULL OR [failedAt] IS NOT NULL) AND [payload] IS NULL AND [leaseToken] IS NULL))),
    CONSTRAINT [RecoveryOutbox_hash_check] CHECK ([recipientHash] COLLATE Latin1_General_100_BIN2 NOT LIKE '%[^0-9a-f]%')
);
CREATE NONCLUSTERED INDEX [RecoveryOutbox_completedAt_failedAt_availableAt_idx] ON [dbo].[RecoveryOutbox] ([completedAt], [failedAt], [availableAt]);
CREATE NONCLUSTERED INDEX [RecoveryOutbox_recipientHash_completedAt_failedAt_idx] ON [dbo].[RecoveryOutbox] ([recipientHash], [completedAt], [failedAt]);
-- Separate compilation batch inside the same transaction; never GO.
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[User_InvalidateIdentity] ON [dbo].[User] AFTER UPDATE AS BEGIN SET NOCOUNT ON; IF NOT (UPDATE([email]) OR UPDATE([phone]) OR UPDATE([isActive])) RETURN; DECLARE @now DATETIME2=SYSUTCDATETIME(); UPDATE v SET [invalidatedAt]=@now FROM [dbo].[ContactVerification] v JOIN inserted i ON i.[id]=v.[userId] JOIN deleted d ON d.[id]=i.[id] WHERE v.[invalidatedAt] IS NULL AND ((v.[purpose]=N''PHONE_VERIFY'' AND ISNULL(i.[phone],N'''') COLLATE Latin1_General_100_BIN2 <> ISNULL(d.[phone],N'''') COLLATE Latin1_General_100_BIN2) OR (v.[purpose]=N''EMAIL_VERIFY'' AND LOWER(LTRIM(RTRIM(i.[email]))) COLLATE Latin1_General_100_BIN2 <> LOWER(LTRIM(RTRIM(d.[email]))) COLLATE Latin1_General_100_BIN2)); UPDATE c SET [consumedAt]=@now FROM [dbo].[IdentityChallenge] c JOIN inserted i ON i.[id]=c.[userId] JOIN deleted d ON d.[id]=i.[id] WHERE c.[consumedAt] IS NULL AND (i.[isActive]=0 OR (c.[purpose]=N''PHONE_VERIFY'' AND ISNULL(i.[phone],N'''') COLLATE Latin1_General_100_BIN2 <> ISNULL(d.[phone],N'''') COLLATE Latin1_General_100_BIN2) OR (c.[purpose] IN (N''PASSWORD_RESET'',N''EMAIL_VERIFY'') AND LOWER(LTRIM(RTRIM(i.[email]))) COLLATE Latin1_General_100_BIN2 <> LOWER(LTRIM(RTRIM(d.[email]))) COLLATE Latin1_General_100_BIN2)); END';
COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;

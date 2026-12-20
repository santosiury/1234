-- Phase 3.4 (round 6): receipts the provider gives the client for a received
-- income (Codigo Civil, art. 320), and who issues them ("Dados do recibo").
-- Additive only: two new tables owned by the provider. A receipt keeps a copy
-- of what it says, has a number that is sequential per provider and never
-- reused, and a code to check it. It never changes; it can only be canceled,
-- once. At most one active receipt per income, and while it is active the
-- income keeps what the receipt says (new trigger FinanceEntry_ReceiptLock).
-- Receipts are deleted only with the account, or once canceled with an
-- income purged from the trash. No existing row, column or trigger changes.
-- Statements that use the new tables run through sp_executesql so the whole
-- file compiles as one batch. Never GO.
-- Prepared only. Do not execute without separate environment approval.
SET XACT_ABORT ON;
BEGIN TRY
BEGIN TRANSACTION;
IF DB_NAME() <> N'OminiDB' THROW 51000, 'Expected OminiDB.', 1;
IF COALESCE(CONVERT(INT,CONNECTIONPROPERTY('local_tcp_port')),0) <> 15433 THROW 51001, 'Only isolated test port 15433.', 1;
IF OBJECT_ID(N'[dbo].[FinanceClient]', N'U') IS NULL OR COL_LENGTH('dbo.FinanceEntry', 'clientId') IS NULL THROW 51013, 'Apply the finance clients migration first.', 1;
IF OBJECT_ID(N'[dbo].[FinanceIssuer]', N'U') IS NOT NULL OR OBJECT_ID(N'[dbo].[FinanceReceipt]', N'U') IS NOT NULL OR OBJECT_ID(N'[dbo].[FinanceEntry_ReceiptLock]', N'TR') IS NOT NULL OR OBJECT_ID(N'[dbo].[FinanceReceipt_Consistent]', N'TR') IS NOT NULL OR OBJECT_ID(N'[dbo].[FinanceReceipt_Immutable]', N'TR') IS NOT NULL OR OBJECT_ID(N'[dbo].[FinanceReceipt_PurgeGuard]', N'TR') IS NOT NULL OR OBJECT_ID(N'[dbo].[FinanceIssuer_Immutable]', N'TR') IS NOT NULL OR OBJECT_ID(N'[dbo].[FinanceIssuer_PurgeGuard]', N'TR') IS NOT NULL THROW 51014, 'Finance receipt objects exist; inspect migration history.', 1;
CREATE TABLE [dbo].[FinanceIssuer] (
    [userId] UNIQUEIDENTIFIER NOT NULL,
    [name] NVARCHAR(120) NOT NULL,
    [document] VARCHAR(14) NULL,
    [city] NVARCHAR(100) NOT NULL,
    [state] CHAR(2) NOT NULL,
    [version] INT NOT NULL CONSTRAINT [FinanceIssuer_version_df] DEFAULT (1),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [FinanceIssuer_createdAt_df] DEFAULT (sysutcdatetime()),
    [updatedAt] DATETIME2 NOT NULL CONSTRAINT [FinanceIssuer_updatedAt_df] DEFAULT (sysutcdatetime()),
    CONSTRAINT [FinanceIssuer_pkey] PRIMARY KEY CLUSTERED ([userId]),
    CONSTRAINT [FinanceIssuer_name_check] CHECK (LEN([name]) >= 1 AND CHARINDEX(NCHAR(10), [name]) = 0 AND CHARINDEX(NCHAR(13), [name]) = 0),
    CONSTRAINT [FinanceIssuer_document_check] CHECK ([document] IS NULL OR (DATALENGTH([document]) = 11 AND [document] COLLATE Latin1_General_100_BIN2 NOT LIKE '%[^0-9]%') OR (DATALENGTH([document]) = 14 AND [document] COLLATE Latin1_General_100_BIN2 NOT LIKE '%[^0-9A-Z]%' AND RIGHT([document], 2) COLLATE Latin1_General_100_BIN2 NOT LIKE '%[^0-9]%')),
    CONSTRAINT [FinanceIssuer_city_check] CHECK (LEN([city]) >= 1 AND CHARINDEX(NCHAR(10), [city]) = 0 AND CHARINDEX(NCHAR(13), [city]) = 0),
    CONSTRAINT [FinanceIssuer_state_check] CHECK ([state] COLLATE Latin1_General_100_BIN2 LIKE '[A-Z][A-Z]'),
    CONSTRAINT [FinanceIssuer_version_check] CHECK ([version] >= 1)
);
ALTER TABLE [dbo].[FinanceIssuer] ADD CONSTRAINT [FinanceIssuer_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
CREATE TABLE [dbo].[FinanceReceipt] (
    [id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [FinanceReceipt_id_df] DEFAULT (newid()),
    [userId] UNIQUEIDENTIFIER NOT NULL,
    [entryId] UNIQUEIDENTIFIER NOT NULL,
    [number] INT NOT NULL,
    [code] CHAR(10) NOT NULL,
    [amountCents] INT NOT NULL,
    [paidOn] DATE NOT NULL,
    [description] NVARCHAR(120) NOT NULL,
    [payerName] NVARCHAR(80) NOT NULL,
    [payerDocument] VARCHAR(14) NULL,
    [paymentMethod] NVARCHAR(16) NULL,
    [issuerName] NVARCHAR(120) NOT NULL,
    [issuerDocument] VARCHAR(14) NULL,
    [city] NVARCHAR(100) NOT NULL,
    [state] CHAR(2) NOT NULL,
    [issuedAt] DATETIME2 NOT NULL CONSTRAINT [FinanceReceipt_issuedAt_df] DEFAULT (sysutcdatetime()),
    [canceledAt] DATETIME2 NULL,
    [cancelReason] NVARCHAR(120) NULL,
    [idempotencyKey] UNIQUEIDENTIFIER NOT NULL,
    [payloadHash] CHAR(64) NOT NULL,
    CONSTRAINT [FinanceReceipt_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [FinanceReceipt_code_key] UNIQUE NONCLUSTERED ([code]),
    CONSTRAINT [FinanceReceipt_userId_number_key] UNIQUE NONCLUSTERED ([userId], [number]),
    CONSTRAINT [FinanceReceipt_userId_idempotencyKey_key] UNIQUE NONCLUSTERED ([userId], [idempotencyKey]),
    CONSTRAINT [FinanceReceipt_number_check] CHECK ([number] >= 1),
    CONSTRAINT [FinanceReceipt_code_check] CHECK (DATALENGTH([code]) = 10 AND [code] COLLATE Latin1_General_100_BIN2 NOT LIKE '%[^0-9A-Z]%'),
    CONSTRAINT [FinanceReceipt_amount_check] CHECK ([amountCents] > 0),
    CONSTRAINT [FinanceReceipt_description_check] CHECK (LEN([description]) >= 1 AND CHARINDEX(NCHAR(10), [description]) = 0 AND CHARINDEX(NCHAR(13), [description]) = 0),
    CONSTRAINT [FinanceReceipt_payerName_check] CHECK (LEN([payerName]) >= 1 AND CHARINDEX(NCHAR(10), [payerName]) = 0 AND CHARINDEX(NCHAR(13), [payerName]) = 0),
    CONSTRAINT [FinanceReceipt_payerDocument_check] CHECK ([payerDocument] IS NULL OR (DATALENGTH([payerDocument]) = 11 AND [payerDocument] COLLATE Latin1_General_100_BIN2 NOT LIKE '%[^0-9]%') OR (DATALENGTH([payerDocument]) = 14 AND [payerDocument] COLLATE Latin1_General_100_BIN2 NOT LIKE '%[^0-9A-Z]%' AND RIGHT([payerDocument], 2) COLLATE Latin1_General_100_BIN2 NOT LIKE '%[^0-9]%')),
    CONSTRAINT [FinanceReceipt_paymentMethod_check] CHECK ([paymentMethod] IS NULL OR [paymentMethod] COLLATE Latin1_General_100_BIN2 IN (N'PIX', N'CASH', N'CARD', N'TRANSFER', N'OTHER')),
    CONSTRAINT [FinanceReceipt_issuerName_check] CHECK (LEN([issuerName]) >= 1 AND CHARINDEX(NCHAR(10), [issuerName]) = 0 AND CHARINDEX(NCHAR(13), [issuerName]) = 0),
    CONSTRAINT [FinanceReceipt_issuerDocument_check] CHECK ([issuerDocument] IS NULL OR (DATALENGTH([issuerDocument]) = 11 AND [issuerDocument] COLLATE Latin1_General_100_BIN2 NOT LIKE '%[^0-9]%') OR (DATALENGTH([issuerDocument]) = 14 AND [issuerDocument] COLLATE Latin1_General_100_BIN2 NOT LIKE '%[^0-9A-Z]%' AND RIGHT([issuerDocument], 2) COLLATE Latin1_General_100_BIN2 NOT LIKE '%[^0-9]%')),
    CONSTRAINT [FinanceReceipt_city_check] CHECK (LEN([city]) >= 1 AND CHARINDEX(NCHAR(10), [city]) = 0 AND CHARINDEX(NCHAR(13), [city]) = 0),
    CONSTRAINT [FinanceReceipt_state_check] CHECK ([state] COLLATE Latin1_General_100_BIN2 LIKE '[A-Z][A-Z]'),
    CONSTRAINT [FinanceReceipt_cancel_check] CHECK (([canceledAt] IS NULL AND [cancelReason] IS NULL) OR ([canceledAt] IS NOT NULL AND [canceledAt] >= [issuedAt] AND ([cancelReason] IS NULL OR (LEN([cancelReason]) >= 1 AND CHARINDEX(NCHAR(10), [cancelReason]) = 0 AND CHARINDEX(NCHAR(13), [cancelReason]) = 0)))),
    CONSTRAINT [FinanceReceipt_hash_check] CHECK (LEN([payloadHash]) = 64)
);
CREATE NONCLUSTERED INDEX [FinanceReceipt_entryId_idx] ON [dbo].[FinanceReceipt] ([entryId]);
CREATE UNIQUE NONCLUSTERED INDEX [FinanceReceipt_active_entry_key] ON [dbo].[FinanceReceipt] ([entryId]) WHERE [canceledAt] IS NULL;
ALTER TABLE [dbo].[FinanceReceipt] ADD CONSTRAINT [FinanceReceipt_userId_fkey] FOREIGN KEY ([userId]) REFERENCES [dbo].[User] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
ALTER TABLE [dbo].[FinanceReceipt] ADD CONSTRAINT [FinanceReceipt_entryId_fkey] FOREIGN KEY ([entryId]) REFERENCES [dbo].[FinanceEntry] ([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[FinanceReceipt_Consistent] ON [dbo].[FinanceReceipt] AFTER INSERT AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM inserted r LEFT JOIN [dbo].[FinanceEntry] e ON e.[id]=r.[entryId] WHERE e.[id] IS NULL OR e.[userId]<>r.[userId] OR e.[kind]<>N''INCOME'' OR e.[status]<>N''RECEIVED'' OR e.[deletedAt] IS NOT NULL OR e.[amountCents]<>r.[amountCents] OR e.[receivedOn] IS NULL OR e.[receivedOn]<>r.[paidOn] OR r.[canceledAt] IS NOT NULL) THROW 51031, ''A receipt is issued only for a received income of the same provider, with its amount and date.'', 1; END';
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[FinanceReceipt_Immutable] ON [dbo].[FinanceReceipt] AFTER UPDATE AS BEGIN SET NOCOUNT ON; IF UPDATE([id]) OR UPDATE([userId]) OR UPDATE([entryId]) OR UPDATE([number]) OR UPDATE([code]) OR UPDATE([amountCents]) OR UPDATE([paidOn]) OR UPDATE([description]) OR UPDATE([payerName]) OR UPDATE([payerDocument]) OR UPDATE([paymentMethod]) OR UPDATE([issuerName]) OR UPDATE([issuerDocument]) OR UPDATE([city]) OR UPDATE([state]) OR UPDATE([issuedAt]) OR UPDATE([idempotencyKey]) OR UPDATE([payloadHash]) OR EXISTS (SELECT 1 FROM inserted i JOIN deleted d ON d.[id]=i.[id] WHERE d.[canceledAt] IS NOT NULL OR i.[canceledAt] IS NULL) THROW 51032, ''A receipt never changes; it is only canceled, once.'', 1; END';
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[FinanceReceipt_PurgeGuard] ON [dbo].[FinanceReceipt] AFTER DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM deleted r JOIN [dbo].[User] u ON u.[id]=r.[userId] WHERE u.[deletedAt] IS NULL AND (r.[canceledAt] IS NULL OR NOT EXISTS (SELECT 1 FROM [dbo].[FinanceEntry] e WHERE e.[id]=r.[entryId] AND e.[deletedAt] IS NOT NULL AND e.[deletedAt] <= DATEADD(DAY,-30,SYSUTCDATETIME())))) THROW 51033, ''Receipts are only purged with their account, or canceled with an income purged from the trash.'', 1; END';
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[FinanceEntry_ReceiptLock] ON [dbo].[FinanceEntry] AFTER UPDATE AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM inserted i JOIN deleted d ON d.[id]=i.[id] JOIN [dbo].[FinanceReceipt] r ON r.[entryId]=i.[id] AND r.[canceledAt] IS NULL WHERE i.[deletedAt] IS NOT NULL OR NOT EXISTS (SELECT i.[amountCents], i.[status], i.[receivedOn], i.[description], i.[paymentMethod], i.[clientName], i.[clientId] INTERSECT SELECT d.[amountCents], d.[status], d.[receivedOn], d.[description], d.[paymentMethod], d.[clientName], d.[clientId])) THROW 51034, ''An income with an active receipt keeps what the receipt says; cancel the receipt first.'', 1; END';
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[FinanceIssuer_Immutable] ON [dbo].[FinanceIssuer] AFTER UPDATE AS BEGIN SET NOCOUNT ON; IF UPDATE([userId]) OR EXISTS (SELECT 1 FROM inserted i JOIN deleted d ON d.[userId]=i.[userId] WHERE i.[createdAt]<>d.[createdAt] OR i.[version]<>d.[version]+1) THROW 51035, ''Owner and creation date of the receipt data never change; version moves by one.'', 1; END';
EXEC sys.sp_executesql N'CREATE TRIGGER [dbo].[FinanceIssuer_PurgeGuard] ON [dbo].[FinanceIssuer] AFTER DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS (SELECT 1 FROM deleted s JOIN [dbo].[User] u ON u.[id]=s.[userId] WHERE u.[deletedAt] IS NULL) THROW 51036, ''Receipt data is only purged with its account.'', 1; END';
IF EXISTS (SELECT 1 FROM sys.triggers WHERE [name] IN (N'FinanceEntry_RequestOwner', N'FinanceEntry_JobOwner', N'FinanceEntry_ClientOwner', N'FinanceEntry_ReceiptLock', N'FinanceEntry_Immutable', N'FinanceEntry_PurgeGuard', N'FinanceRevision_Consistent', N'FinanceRevision_AppendOnly', N'FinanceRevision_PurgeGuard', N'FinanceJob_PurgeGuard', N'FinanceClient_Immutable', N'FinanceClient_PurgeGuard', N'FinanceReceipt_Consistent', N'FinanceReceipt_Immutable', N'FinanceReceipt_PurgeGuard', N'FinanceIssuer_Immutable', N'FinanceIssuer_PurgeGuard') AND [is_disabled] = 1) THROW 51006, 'Every finance trigger must stay enabled.', 1;
COMMIT TRANSACTION;
END TRY
BEGIN CATCH
IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
THROW;
END CATCH;

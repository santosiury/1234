-- PREPARED ONLY: owner script, executed manually after authorization on OMINI_TEST (port 15433).
-- Grants OR revokes the administrator role for ONE existing, active account.
-- Fill the three variables below; never commit real e-mails or reasons to the repository.
-- Grants are never deleted: revocation keeps the row (enforced by triggers).
SET XACT_ABORT ON;
DECLARE @email NVARCHAR(254) = N'<e-mail da conta>';
DECLARE @action NVARCHAR(6) = N'GRANT'; -- GRANT or REVOKE
DECLARE @reason NVARCHAR(500) = N'<motivo com pelo menos 10 caracteres>';
BEGIN TRY
BEGIN TRANSACTION;
IF DB_NAME() <> N'OminiDB' THROW 50630, 'Expected OminiDB.', 1;
IF COALESCE(CONVERT(INT,CONNECTIONPROPERTY('local_tcp_port')),0) <> 15433 THROW 50631, 'Only isolated test port 15433.', 1;
IF @email LIKE N'<%' OR @reason LIKE N'<%' OR LEN(@reason) < 10 THROW 50632, 'Fill e-mail and reason first.', 1;
IF @action NOT IN (N'GRANT', N'REVOKE') THROW 50633, 'Action must be GRANT or REVOKE.', 1;
DECLARE @userId UNIQUEIDENTIFIER = (
  SELECT [id] FROM [dbo].[User]
  WHERE LOWER(LTRIM(RTRIM([email]))) = LOWER(LTRIM(RTRIM(@email))) AND [isActive] = 1
);
IF @userId IS NULL THROW 50634, 'No active account with this e-mail.', 1;
IF @action = N'GRANT'
BEGIN
  IF EXISTS (SELECT 1 FROM [dbo].[AdminGrant] WHERE [userId] = @userId AND [revokedAt] IS NULL) THROW 50635, 'Account is already an administrator.', 1;
  INSERT INTO [dbo].[AdminGrant] ([userId], [reason]) VALUES (@userId, @reason);
END
ELSE
BEGIN
  IF NOT EXISTS (SELECT 1 FROM [dbo].[AdminGrant] WHERE [userId] = @userId AND [revokedAt] IS NULL) THROW 50636, 'Account has no active grant.', 1;
  UPDATE [dbo].[AdminGrant] SET [revokedAt] = SYSUTCDATETIME(), [revokeReason] = @reason WHERE [userId] = @userId AND [revokedAt] IS NULL;
END
SELECT @action AS [done], COUNT(*) AS [activeAdministrators] FROM [dbo].[AdminGrant] WHERE [revokedAt] IS NULL;
COMMIT TRANSACTION;
END TRY
BEGIN CATCH
IF @@TRANCOUNT>0 ROLLBACK TRANSACTION;
THROW;
END CATCH;
